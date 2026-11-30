import crypto from "node:crypto";
import { getDbPool, sql } from "@/database/connection/pool";
import { AppDatabaseError, withTransaction } from "@/database/connection/tx";
import {
  applyBasisPoints,
  computeAdvanceAndBalance,
  computeExclusiveGst,
  computeInclusiveGst,
  computeLineGrossPaise,
  paiseToDecimalString,
  paiseToRazorpayInt,
  paiseToSqlNumber,
  parseInrToPaise,
  percentToBasisPoints,
} from "@/shared/utils/money";
import {
  createRazorpayOrder,
  isRazorpayConfigured,
  verifyRazorpayPaymentSignature,
} from "@/backend/integrations/razorpay";
import { constantTimeEqualHex, sha256Hex } from "@/backend/auth/crypto";
import { queueNotification } from "@/backend/integrations/notifications";

function generateCode(prefix: string): string {
  return `${prefix}-${new Date().getUTCFullYear()}-${crypto.randomInt(100000, 999999)}`;
}

const NON_PAYABLE_ORDER_STATUSES = new Set([
  "CANCELLED",
  "REFUNDED",
  "REFUND_PENDING",
  "CANCELLATION_REQUESTED",
  "COMPLETED",
  "PICKED_UP",
  "ON_HOLD",
]);

/**
 * Best-effort sweep of expired 30-minute checkout stock reservations (AUD-002).
 * Safely swallows missing-SP errors only during isolated unit/pre-migration execution.
 */
export async function expireStaleReservationsBestEffort(): Promise<void> {
  try {
    const pool = await getDbPool();
    await pool.request().input("BatchSize", sql.Int, 50).execute("dbo.sp_ExpireStaleReservations");
  } catch {
    // Non-fatal if SP is not yet deployed in an isolated unit/test environment
  }
}

export async function getOrCreateCustomerCartId(customerProfileId: number): Promise<number> {
  const pool = await getDbPool();
  const existing = await pool
    .request()
    .input("CustId", sql.BigInt, customerProfileId)
    .query<{ CartId: number }>("SELECT CartId FROM dbo.Carts WHERE CustomerProfileId = @CustId");
  if (existing.recordset[0]) return existing.recordset[0].CartId;

  try {
    const ins = await pool
      .request()
      .input("CustId", sql.BigInt, customerProfileId)
      .query<{ CartId: number }>(
        "INSERT INTO dbo.Carts (CustomerProfileId) OUTPUT INSERTED.CartId VALUES (@CustId)",
      );
    return ins.recordset[0]!.CartId;
  } catch {
    const retry = await pool
      .request()
      .input("CustId", sql.BigInt, customerProfileId)
      .query<{ CartId: number }>("SELECT CartId FROM dbo.Carts WHERE CustomerProfileId = @CustId");
    if (retry.recordset[0]) return retry.recordset[0].CartId;
    throw new AppDatabaseError("DB_ERROR", "Could not initialize customer cart.");
  }
}

export async function getCustomerCartSummary(
  customerProfileId: number,
  couponCode?: string | null,
) {
  await expireStaleReservationsBestEffort();
  const pool = await getDbPool();
  const cartId = await getOrCreateCustomerCartId(customerProfileId);

  const itemsRes = await pool.request().input("CartId", sql.BigInt, cartId).query<{
    CartItemId: number;
    ProductVariantId: number;
    Quantity: number;
    CustomizationNote: string | null;
    ProductId: number;
    Slug: string;
    ProductType: string;
    NameEn: string;
    NameHi: string;
    TaxRatePercent: number;
    Sku: string;
    SizeCode: string | null;
    ColorNameEn: string;
    ColorNameHi: string | null;
    Unit: string;
    SellingPrice: number;
    DiscountPrice: number | null;
    AvailableQuantity: number | null;
    ThumbUrl: string | null;
  }>(`
      SELECT
        ci.CartItemId, ci.ProductVariantId, ci.Quantity, ci.CustomizationNote,
        p.ProductId, p.Slug, p.ProductType, p.NameEn, p.NameHi, p.TaxRatePercent,
        pv.Sku, pv.SizeCode, pv.ColorNameEn, pv.ColorNameHi, pv.Unit, pv.SellingPrice, pv.DiscountPrice,
        COALESCE(iv.AvailableQuantity, 0) AS AvailableQuantity,
        img.ThumbnailUrl AS ThumbUrl
      FROM dbo.CartItems ci
      INNER JOIN dbo.ProductVariants pv ON pv.ProductVariantId = ci.ProductVariantId
      INNER JOIN dbo.Products p ON p.ProductId = pv.ProductId
      LEFT JOIN dbo.InventoryVariants iv ON iv.ProductVariantId = pv.ProductVariantId
      OUTER APPLY (
        SELECT TOP 1 ThumbnailUrl FROM dbo.ProductImages pi WHERE pi.ProductId = p.ProductId ORDER BY pi.IsPrimary DESC, pi.DisplayOrder ASC
      ) img
      WHERE ci.CartId = @CartId AND pv.IsActive = 1 AND p.Status = 'PUBLISHED'
      ORDER BY ci.CartItemId ASC
    `);

  const settingsRes = await pool.request().query<{
    ReadyMadeAdvancePercent: number;
    FabricAdvancePercent: number;
    GstMode: "INCLUSIVE" | "EXCLUSIVE";
  }>("SELECT TOP 1 ReadyMadeAdvancePercent, FabricAdvancePercent, GstMode FROM dbo.BusinessSettings WHERE SettingId = 1");
  const settings = settingsRes.recordset[0] ?? {
    ReadyMadeAdvancePercent: 25,
    FabricAdvancePercent: 25,
    GstMode: "INCLUSIVE",
  };

  let netSubtotalPaise = 0n;
  let grossSubtotalPaise = 0n;
  let taxPaise = 0n;
  let hasFabric = false;

  const items = itemsRes.recordset.map((row) => {
    if (row.ProductType === "FABRIC_MATERIAL") hasFabric = true;
    const effectiveUnit = row.DiscountPrice ?? row.SellingPrice;
    const unitPaise = parseInrToPaise(effectiveUnit);
    const lineRawPaise = computeLineGrossPaise(unitPaise, row.Quantity);
    const gst =
      settings.GstMode === "INCLUSIVE"
        ? computeInclusiveGst(lineRawPaise, row.TaxRatePercent)
        : computeExclusiveGst(lineRawPaise, row.TaxRatePercent);

    netSubtotalPaise += gst.taxableValuePaise;
    grossSubtotalPaise += gst.totalPaise;
    taxPaise += gst.taxPaise;

    return {
      cartItemId: row.CartItemId,
      productVariantId: row.ProductVariantId,
      productId: row.ProductId,
      slug: row.Slug,
      productType: row.ProductType,
      nameEn: row.NameEn,
      nameHi: row.NameHi,
      sku: row.Sku,
      sizeCode: row.SizeCode,
      colorNameEn: row.ColorNameEn,
      colorNameHi: row.ColorNameHi,
      unit: row.Unit,
      quantity: Number(row.Quantity),
      unitPrice: paiseToDecimalString(unitPaise),
      lineTotal: paiseToDecimalString(gst.totalPaise),
      taxRatePercent: Number(row.TaxRatePercent),
      availableQuantity: Number(row.AvailableQuantity ?? 0),
      customizationNote: row.CustomizationNote,
      thumbUrl: row.ThumbUrl ?? `/images/catalog/${row.Slug}-thumb.webp`,
    };
  });

  let discountPaise = 0n;
  let appliedCoupon: { couponId: number; code: string } | null = null;

  if (couponCode && couponCode.trim().length > 0 && grossSubtotalPaise > 0n) {
    const cRes = await pool
      .request()
      .input("Code", sql.VarChar(40), couponCode.trim().toUpperCase())
      .input("CustId", sql.BigInt, customerProfileId).query<{
      CouponId: number;
      Code: string;
      DiscountType: "PERCENT" | "FLAT";
      DiscountValue: number;
      MinOrderAmount: number;
      MaxDiscountAmount: number | null;
      MaxTotalUses: number | null;
      UsedCount: number;
    }>(`
        SELECT TOP 1 c.CouponId, c.Code, c.DiscountType, c.DiscountValue, c.MinOrderAmount, c.MaxDiscountAmount, c.MaxTotalUses, c.UsedCount
        FROM dbo.Coupons c
        WHERE c.Code = @Code
          AND c.IsActive = 1
          AND c.StartsAtUtc <= SYSUTCDATETIME()
          AND c.ExpiresAtUtc >= SYSUTCDATETIME()
          AND NOT EXISTS (
            SELECT 1 FROM dbo.CouponUsage cu WHERE cu.CouponId = c.CouponId AND cu.CustomerProfileId = @CustId
          )
      `);
    const coupon = cRes.recordset[0];
    if (
      coupon &&
      (coupon.MaxTotalUses === null || coupon.UsedCount < coupon.MaxTotalUses) &&
      grossSubtotalPaise >= parseInrToPaise(coupon.MinOrderAmount)
    ) {
      if (coupon.DiscountType === "FLAT") {
        discountPaise = parseInrToPaise(coupon.DiscountValue);
      } else {
        const cappedPct = Math.min(100, Number(coupon.DiscountValue));
        discountPaise = applyBasisPoints(grossSubtotalPaise, percentToBasisPoints(cappedPct));
        if (coupon.MaxDiscountAmount !== null) {
          const cap = parseInrToPaise(coupon.MaxDiscountAmount);
          if (discountPaise > cap) discountPaise = cap;
        }
      }
      if (discountPaise > grossSubtotalPaise) discountPaise = grossSubtotalPaise;
      appliedCoupon = { couponId: coupon.CouponId, code: coupon.Code };
    }
  }

  const totalPaise = grossSubtotalPaise - discountPaise;
  // Proportionally adjust tax after coupon discount so tax never exceeds post-discount payable tax
  const effectiveTaxPaise =
    grossSubtotalPaise > 0n && discountPaise > 0n
      ? (taxPaise * totalPaise + grossSubtotalPaise / 2n) / grossSubtotalPaise
      : taxPaise;
  const advancePercent = hasFabric
    ? settings.FabricAdvancePercent
    : settings.ReadyMadeAdvancePercent;
  const { advancePaise, remainingPaise } = computeAdvanceAndBalance(totalPaise, advancePercent);

  return {
    cartId,
    items,
    gstMode: settings.GstMode,
    advancePercent,
    subtotal: paiseToDecimalString(grossSubtotalPaise),
    netSubtotal: paiseToDecimalString(netSubtotalPaise),
    discount: paiseToDecimalString(discountPaise),
    taxIncludedOrAdded: paiseToDecimalString(effectiveTaxPaise),
    total: paiseToDecimalString(totalPaise),
    advanceAmount: paiseToDecimalString(advancePaise),
    remainingAtPickup: paiseToDecimalString(remainingPaise),
    appliedCoupon,
  };
}

export async function upsertCartItem(params: {
  customerProfileId: number;
  productVariantId: number;
  quantity: number;
  customizationNote?: string | null;
}) {
  await expireStaleReservationsBestEffort();
  const pool = await getDbPool();
  const varRes = await pool.request().input("VarId", sql.BigInt, params.productVariantId).query<{
    ProductVariantId: number;
    Unit: string;
    MinOrderQuantity: number;
    StepQuantity: number;
    AvailableQuantity: number | null;
  }>(`
      SELECT pv.ProductVariantId, pv.Unit, pv.MinOrderQuantity, pv.StepQuantity, COALESCE(iv.AvailableQuantity, 0) AS AvailableQuantity
      FROM dbo.ProductVariants pv
      INNER JOIN dbo.Products p ON p.ProductId = pv.ProductId
      LEFT JOIN dbo.InventoryVariants iv ON iv.ProductVariantId = pv.ProductVariantId
      WHERE pv.ProductVariantId = @VarId AND pv.IsActive = 1 AND p.Status = 'PUBLISHED'
    `);
  const variant = varRes.recordset[0];
  if (!variant) {
    return {
      ok: false as const,
      code: "VARIANT_NOT_FOUND",
      message: "Product option is unavailable.",
    };
  }
  if (variant.Unit === "PIECE" && !Number.isInteger(params.quantity)) {
    return {
      ok: false as const,
      code: "INVALID_QUANTITY",
      message: "Whole quantity required for ready-made pieces.",
    };
  }
  if (params.quantity < Number(variant.MinOrderQuantity)) {
    return {
      ok: false as const,
      code: "MIN_QUANTITY",
      message: `Minimum order quantity is ${variant.MinOrderQuantity} ${variant.Unit}.`,
    };
  }
  const stepMilli = Math.round(Number(variant.StepQuantity || 1) * 1000);
  const qtyMilli = Math.round(params.quantity * 1000);
  const minMilli = Math.round(Number(variant.MinOrderQuantity) * 1000);
  if (stepMilli > 0 && (qtyMilli - minMilli) % stepMilli !== 0) {
    return {
      ok: false as const,
      code: "INVALID_STEP_QUANTITY",
      message: `Quantity must be in increments of ${variant.StepQuantity} ${variant.Unit}.`,
    };
  }
  if (params.quantity > Number(variant.AvailableQuantity ?? 0)) {
    return {
      ok: false as const,
      code: "INSUFFICIENT_STOCK",
      message: `Only ${variant.AvailableQuantity ?? 0} ${variant.Unit} currently available.`,
    };
  }

  const cartId = await getOrCreateCustomerCartId(params.customerProfileId);
  await pool
    .request()
    .input("CartId", sql.BigInt, cartId)
    .input("VarId", sql.BigInt, params.productVariantId)
    .input("Qty", sql.Decimal(12, 3), params.quantity)
    .input("Note", sql.NVarChar(500), params.customizationNote ?? null).query(`
      MERGE dbo.CartItems AS target
      USING (SELECT @CartId AS CartId, @VarId AS ProductVariantId) AS src
      ON target.CartId = src.CartId AND target.ProductVariantId = src.ProductVariantId
      WHEN MATCHED THEN
        UPDATE SET Quantity = @Qty, CustomizationNote = @Note
      WHEN NOT MATCHED THEN
        INSERT (CartId, ProductVariantId, Quantity, CustomizationNote)
        VALUES (@CartId, @VarId, @Qty, @Note);
      UPDATE dbo.Carts SET UpdatedAtUtc = SYSUTCDATETIME() WHERE CartId = @CartId;
    `);

  return { ok: true as const };
}

export async function removeCartItem(customerProfileId: number, productVariantId: number) {
  const pool = await getDbPool();
  await pool
    .request()
    .input("CustId", sql.BigInt, customerProfileId)
    .input("VarId", sql.BigInt, productVariantId).query(`
      DELETE ci FROM dbo.CartItems ci
      INNER JOIN dbo.Carts c ON c.CartId = ci.CartId
      WHERE c.CustomerProfileId = @CustId AND ci.ProductVariantId = @VarId
    `);
}

export async function checkoutCartAtomic(params: {
  customerProfileId: number;
  customerUserId: number;
  couponCode?: string | null;
  measurementProfileId?: number | null;
  idempotencyKey: string;
  paymentOption: "ADVANCE" | "FULL_PAYMENT";
}) {
  await expireStaleReservationsBestEffort();
  // Scope checkout idempotency key per customer to prevent cross-user collision on UNIQUE index
  const scopedCheckoutKey = `c${params.customerProfileId}:${params.idempotencyKey}`.slice(0, 100);

  return withTransaction(async (tx) => {
    // Check idempotent replay first (supports both scoped and legacy key format)
    const existingPay = await new sql.Request(tx)
      .input("ScopedKey", sql.VarChar(100), scopedCheckoutKey)
      .input("RawKey", sql.VarChar(100), params.idempotencyKey)
      .input("CustId", sql.BigInt, params.customerProfileId).query<{
      OrderId: number;
      OrderNumber: string;
      PaymentId: number;
      ExpectedAmount: number;
    }>(`
        SELECT p.OrderId, o.OrderNumber, p.PaymentId, p.ExpectedAmount
        FROM dbo.Payments p
        INNER JOIN dbo.Orders o ON o.OrderId = p.OrderId
        WHERE o.CustomerProfileId = @CustId
          AND (p.IdempotencyKey = @ScopedKey OR p.IdempotencyKey = @RawKey)
      `);
    if (existingPay.recordset[0]) {
      const e = existingPay.recordset[0];
      return {
        orderId: e.OrderId,
        orderNumber: e.OrderNumber,
        paymentId: e.PaymentId,
        expectedPayNow: Number(e.ExpectedAmount).toFixed(2),
      };
    }

    if (params.measurementProfileId) {
      const measCheck = await new sql.Request(tx)
        .input("MeasId", sql.BigInt, params.measurementProfileId)
        .input("CustId", sql.BigInt, params.customerProfileId)
        .query<{ MeasurementProfileId: number }>(
          "SELECT MeasurementProfileId FROM dbo.MeasurementProfiles WHERE MeasurementProfileId = @MeasId AND CustomerProfileId = @CustId AND IsArchived = 0",
        );
      if (!measCheck.recordset[0]) {
        throw new AppDatabaseError("CONFLICT", "MEASUREMENT_FORBIDDEN");
      }
    }

    const cartRes = await new sql.Request(tx).input("CustId", sql.BigInt, params.customerProfileId)
      .query<{
      CartId: number;
      ProductVariantId: number;
      Quantity: number;
      CustomizationNote: string | null;
      ProductType: string;
      NameEn: string;
      NameHi: string;
      Sku: string;
      Unit: string;
      SellingPrice: number;
      DiscountPrice: number | null;
      TaxRatePercent: number;
      InventoryVariantId: number | null;
    }>(`
        SELECT
          c.CartId, ci.ProductVariantId, ci.Quantity, ci.CustomizationNote,
          p.ProductType, p.NameEn, p.NameHi, pv.Sku, pv.Unit, pv.SellingPrice, pv.DiscountPrice, p.TaxRatePercent,
          iv.InventoryVariantId
        FROM dbo.Carts c WITH (UPDLOCK, HOLDLOCK)
        INNER JOIN dbo.CartItems ci WITH (UPDLOCK, HOLDLOCK) ON ci.CartId = c.CartId
        INNER JOIN dbo.ProductVariants pv ON pv.ProductVariantId = ci.ProductVariantId
        INNER JOIN dbo.Products p ON p.ProductId = pv.ProductId
        LEFT JOIN dbo.InventoryVariants iv ON iv.ProductVariantId = pv.ProductVariantId
        WHERE c.CustomerProfileId = @CustId AND pv.IsActive = 1 AND p.Status = 'PUBLISHED'
        ORDER BY COALESCE(iv.InventoryVariantId, pv.ProductVariantId) ASC
      `);

    const rows = cartRes.recordset;
    if (rows.length === 0) {
      throw new AppDatabaseError("EMPTY_CART", "EMPTY_CART");
    }

    const settingsRes = await new sql.Request(tx).query<{
      ReadyMadeAdvancePercent: number;
      FabricAdvancePercent: number;
      GstMode: "INCLUSIVE" | "EXCLUSIVE";
    }>(
      "SELECT TOP 1 ReadyMadeAdvancePercent, FabricAdvancePercent, GstMode FROM dbo.BusinessSettings WHERE SettingId = 1",
    );
    const settings = settingsRes.recordset[0]!;

    let netSubtotalPaise = 0n;
    let grossSubtotalPaise = 0n;
    let taxPaise = 0n;
    let hasFabric = false;

    const preparedItems = rows.map((r) => {
      if (r.ProductType === "FABRIC_MATERIAL") hasFabric = true;
      const unitPaise = parseInrToPaise(r.DiscountPrice ?? r.SellingPrice);
      const lineRaw = computeLineGrossPaise(unitPaise, r.Quantity);
      const gst =
        settings.GstMode === "INCLUSIVE"
          ? computeInclusiveGst(lineRaw, r.TaxRatePercent)
          : computeExclusiveGst(lineRaw, r.TaxRatePercent);
      netSubtotalPaise += gst.taxableValuePaise;
      grossSubtotalPaise += gst.totalPaise;
      taxPaise += gst.taxPaise;
      return {
        ...r,
        unitPaise,
        lineTaxPaise: gst.taxPaise,
        lineTotalPaise: gst.totalPaise,
      };
    });

    let discountPaise = 0n;
    let couponId: number | null = null;
    if (params.couponCode?.trim()) {
      const cRes = await new sql.Request(tx)
        .input("Code", sql.VarChar(40), params.couponCode.trim().toUpperCase())
        .input("CustId", sql.BigInt, params.customerProfileId).query<{
        CouponId: number;
        DiscountType: "PERCENT" | "FLAT";
        DiscountValue: number;
        MinOrderAmount: number;
        MaxDiscountAmount: number | null;
        MaxTotalUses: number | null;
        UsedCount: number;
      }>(`
          SELECT TOP 1 c.CouponId, c.DiscountType, c.DiscountValue, c.MinOrderAmount, c.MaxDiscountAmount, c.MaxTotalUses, c.UsedCount
          FROM dbo.Coupons c WITH (UPDLOCK, HOLDLOCK)
          WHERE c.Code = @Code
            AND c.IsActive = 1
            AND c.StartsAtUtc <= SYSUTCDATETIME()
            AND c.ExpiresAtUtc >= SYSUTCDATETIME()
            AND NOT EXISTS (
              SELECT 1 FROM dbo.CouponUsage cu WHERE cu.CouponId = c.CouponId AND cu.CustomerProfileId = @CustId
            )
        `);
      const coupon = cRes.recordset[0];
      if (
        !coupon ||
        (coupon.MaxTotalUses !== null && coupon.UsedCount >= coupon.MaxTotalUses) ||
        grossSubtotalPaise < parseInrToPaise(coupon.MinOrderAmount)
      ) {
        throw new AppDatabaseError("CONFLICT", "INVALID_COUPON");
      }

      if (coupon.DiscountType === "FLAT") {
        discountPaise = parseInrToPaise(coupon.DiscountValue);
      } else {
        const cappedPct = Math.min(100, Number(coupon.DiscountValue));
        discountPaise = applyBasisPoints(grossSubtotalPaise, percentToBasisPoints(cappedPct));
      }
      if (coupon.MaxDiscountAmount !== null) {
        const cap = parseInrToPaise(coupon.MaxDiscountAmount);
        if (discountPaise > cap) discountPaise = cap;
      }
      if (discountPaise > grossSubtotalPaise) discountPaise = grossSubtotalPaise;
      couponId = coupon.CouponId;
    }

    const totalPaise = grossSubtotalPaise - discountPaise;
    const effectiveTaxPaise =
      grossSubtotalPaise > 0n && discountPaise > 0n
        ? (taxPaise * totalPaise + grossSubtotalPaise / 2n) / grossSubtotalPaise
        : taxPaise;
    // Persist SubtotalAmount as taxable value + DiscountAmount proportional so Subtotal - Discount + Tax == Total
    const netDiscountPaise =
      grossSubtotalPaise > 0n && discountPaise > 0n
        ? totalPaise - effectiveTaxPaise >= 0n
          ? netSubtotalPaise - (totalPaise - effectiveTaxPaise)
          : discountPaise
        : 0n;
    const finalDiscountPaise = netDiscountPaise >= 0n ? netDiscountPaise : 0n;
    const basePolicyPct = hasFabric
      ? settings.FabricAdvancePercent
      : settings.ReadyMadeAdvancePercent;
    const appliedPct = params.paymentOption === "FULL_PAYMENT" ? 100 : basePolicyPct;
    const { advancePaise } = computeAdvanceAndBalance(totalPaise, appliedPct);

    const orderNumber = generateCode("ORD");
    const orderChannel = hasFabric ? "FABRIC_CART" : "READY_MADE_CART";
    const expectedReady = new Date(Date.now() + 5 * 86400 * 1000);

    const insOrd = await new sql.Request(tx)
      .input("OrderNumber", sql.VarChar(30), orderNumber)
      .input("CustId", sql.BigInt, params.customerProfileId)
      .input("Channel", sql.VarChar(25), orderChannel)
      .input("Sub", sql.Decimal(12, 2), paiseToSqlNumber(netSubtotalPaise))
      .input("Disc", sql.Decimal(12, 2), paiseToSqlNumber(finalDiscountPaise))
      .input("Tax", sql.Decimal(12, 2), paiseToSqlNumber(effectiveTaxPaise))
      .input("Total", sql.Decimal(12, 2), paiseToSqlNumber(totalPaise))
      .input("AdvPct", sql.Decimal(5, 2), appliedPct)
      .input("ReqAdv", sql.Decimal(12, 2), paiseToSqlNumber(advancePaise))
      .input("CouponId", sql.Int, couponId)
      .input("ReadyDate", sql.Date, expectedReady).query<{ OrderId: number }>(`
        INSERT INTO dbo.Orders (
          OrderNumber, CustomerProfileId, OrderChannel, FulfillmentMethod, Status,
          SubtotalAmount, DiscountAmount, TaxAmount, TotalAmount, AdvancePolicyPercent, RequiredAdvanceAmount, CouponId, ExpectedReadyDate
        )
        OUTPUT INSERTED.OrderId
        VALUES (
          @OrderNumber, @CustId, @Channel, 'IN_STORE_PICKUP', 'AWAITING_ADVANCE',
          @Sub, @Disc, @Tax, @Total, @AdvPct, @ReqAdv, @CouponId, @ReadyDate
        )
      `);
    const orderId = insOrd.recordset[0]!.OrderId;

    const reserveExpiry = new Date(Date.now() + 30 * 60 * 1000);

    for (const item of preparedItems) {
      const insItem = await new sql.Request(tx)
        .input("OrderId", sql.BigInt, orderId)
        .input("VarId", sql.BigInt, item.ProductVariantId)
        .input("MeasId", sql.BigInt, params.measurementProfileId ?? null)
        .input("TitleEn", sql.NVarChar(200), item.NameEn)
        .input("TitleHi", sql.NVarChar(200), item.NameHi)
        .input("Sku", sql.VarChar(60), item.Sku)
        .input("Qty", sql.Decimal(12, 3), item.Quantity)
        .input("Unit", sql.NVarChar(20), item.Unit)
        .input("UnitPrice", sql.Decimal(12, 2), paiseToSqlNumber(item.unitPaise))
        .input("TaxRate", sql.Decimal(5, 2), item.TaxRatePercent)
        .input("TaxAmt", sql.Decimal(12, 2), paiseToSqlNumber(item.lineTaxPaise))
        .input("LineTotal", sql.Decimal(12, 2), paiseToSqlNumber(item.lineTotalPaise))
        .input("Note", sql.NVarChar(1000), item.CustomizationNote ?? null).query<{
        OrderItemId: number;
      }>(`
          INSERT INTO dbo.OrderItems (
            OrderId, ItemSourceType, ProductVariantId, MeasurementProfileId, TitleEn, TitleHi,
            SkuSnapshot, Quantity, Unit, UnitPrice, TaxRatePercent, TaxAmount, LineTotal, CustomizationNotes
          )
          OUTPUT INSERTED.OrderItemId
          VALUES (
            @OrderId, 'PRODUCT_VARIANT', @VarId, @MeasId, @TitleEn, @TitleHi,
            @Sku, @Qty, @Unit, @UnitPrice, @TaxRate, @TaxAmt, @LineTotal, @Note
          )
        `);

      if (item.InventoryVariantId) {
        await new sql.Request(tx)
          .input("OrderId", sql.BigInt, orderId)
          .input("OrderItemId", sql.BigInt, insItem.recordset[0]!.OrderItemId)
          .input("InventoryVariantId", sql.BigInt, item.InventoryVariantId)
          .input("Quantity", sql.Decimal(12, 3), item.Quantity)
          .input("PerformedByUserId", sql.BigInt, params.customerUserId)
          .input("ExpiresAtUtc", sql.DateTime2(3), reserveExpiry)
          .execute("dbo.sp_ReserveInventoryForOrder");
      }
    }

    if (couponId) {
      await new sql.Request(tx)
        .input("CouponId", sql.Int, couponId)
        .input("CustId", sql.BigInt, params.customerProfileId)
        .input("OrderId", sql.BigInt, orderId)
        .input("Disc", sql.Decimal(12, 2), paiseToSqlNumber(discountPaise)).query(`
          UPDATE dbo.Coupons SET UsedCount = UsedCount + 1 WHERE CouponId = @CouponId;
          INSERT INTO dbo.CouponUsage (CouponId, CustomerProfileId, OrderId, DiscountApplied)
          VALUES (@CouponId, @CustId, @OrderId, @Disc);
        `);
    }

    await new sql.Request(tx)
      .input("OrderId", sql.BigInt, orderId)
      .input("UserId", sql.BigInt, params.customerUserId).query(`
        INSERT INTO dbo.OrderStatusHistory (OrderId, FromStatus, ToStatus, ChangedByUserId, Remarks)
        VALUES (@OrderId, NULL, 'AWAITING_ADVANCE', @UserId, N'Order created for in-store pickup; inventory reserved')
      `);

    const purpose = params.paymentOption === "FULL_PAYMENT" ? "FULL_PAYMENT" : "ADVANCE";
    const insPay = await new sql.Request(tx)
      .input("OrderId", sql.BigInt, orderId)
      .input("Purpose", sql.VarChar(25), purpose)
      .input("ExpAmt", sql.Decimal(12, 2), paiseToSqlNumber(advancePaise))
      .input("Key", sql.VarChar(100), scopedCheckoutKey).query<{ PaymentId: number }>(`
        INSERT INTO dbo.Payments (OrderId, PaymentPurpose, Gateway, Currency, ExpectedAmount, Status, IdempotencyKey)
        OUTPUT INSERTED.PaymentId
        VALUES (@OrderId, @Purpose, 'RAZORPAY', 'INR', @ExpAmt, 'CREATED', @Key)
      `);

    await new sql.Request(tx)
      .input("CartId", sql.BigInt, rows[0]!.CartId)
      .query("DELETE FROM dbo.CartItems WHERE CartId = @CartId");

    return {
      orderId,
      orderNumber,
      paymentId: insPay.recordset[0]!.PaymentId,
      expectedPayNow: paiseToDecimalString(advancePaise),
    };
  }, "SERIALIZABLE");
}

export async function createPaymentOrderForCustomer(params: {
  customerProfileId: number;
  orderId: number;
  purpose: "ADVANCE" | "REMAINING_BALANCE" | "FULL_PAYMENT";
  idempotencyKey: string;
}) {
  if (!isRazorpayConfigured()) {
    return {
      ok: false as const,
      code: "GATEWAY_UNCONFIGURED",
      message: "Razorpay merchant keys are not configured yet in environment variables.",
    };
  }

  const scopedKey = `p${params.customerProfileId}:${params.orderId}:${params.idempotencyKey}`.slice(
    0,
    100,
  );

  // Step 1: Lock order & prepare or reuse a single pending Payment record without holding SQL locks over HTTP
  const prep = await withTransaction(async (tx) => {
    const ordRes = await new sql.Request(tx)
      .input("OrderId", sql.BigInt, params.orderId)
      .input("CustId", sql.BigInt, params.customerProfileId).query<{
      OrderId: number;
      OrderNumber: string;
      TotalAmount: number;
      RequiredAdvanceAmount: number;
      PaidAmount: number;
      RemainingBalance: number;
      Status: string;
    }>(`
        SELECT TOP 1 OrderId, OrderNumber, TotalAmount, RequiredAdvanceAmount, PaidAmount, RemainingBalance, Status
        FROM dbo.Orders WITH (UPDLOCK, HOLDLOCK)
        WHERE OrderId = @OrderId AND CustomerProfileId = @CustId
      `);

    const ord = ordRes.recordset[0];
    if (!ord) return { ok: false as const, code: "NOT_FOUND", message: "Order not found." };
    if (NON_PAYABLE_ORDER_STATUSES.has(ord.Status)) {
      return {
        ok: false as const,
        code: "INVALID_ORDER_STATE",
        message: `Order in status ${ord.Status} cannot accept online payment.`,
      };
    }

    const totalPaise = parseInrToPaise(ord.TotalAmount);
    const paidPaise = parseInrToPaise(ord.PaidAmount);
    const remainingPaise = totalPaise - paidPaise;
    let expectedPaise = 0n;
    if (params.purpose === "ADVANCE") {
      expectedPaise = parseInrToPaise(ord.RequiredAdvanceAmount) - paidPaise;
    } else {
      expectedPaise = remainingPaise;
    }

    if (expectedPaise <= 0n || remainingPaise <= 0n) {
      return {
        ok: false as const,
        code: "NOTHING_DUE",
        message: "No balance is currently due for this purpose.",
      };
    }
    if (expectedPaise > remainingPaise) {
      expectedPaise = remainingPaise;
    }

    // Check idempotent replay first
    const existing = await new sql.Request(tx)
      .input("ScopedKey", sql.VarChar(100), scopedKey)
      .input("RawKey", sql.VarChar(100), params.idempotencyKey)
      .input("OrderId", sql.BigInt, ord.OrderId).query<{
      PaymentId: number;
      PaymentPurpose: string;
      GatewayOrderId: string | null;
      ExpectedAmount: number;
      Status: string;
    }>(`
        SELECT TOP 1 p.PaymentId, p.PaymentPurpose, pt.GatewayOrderId, p.ExpectedAmount, p.Status
        FROM dbo.Payments p WITH (UPDLOCK, HOLDLOCK)
        LEFT JOIN dbo.PaymentTransactions pt ON pt.PaymentId = p.PaymentId
        WHERE p.OrderId = @OrderId AND (p.IdempotencyKey = @ScopedKey OR p.IdempotencyKey = @RawKey)
      `);

    const matched = existing.recordset[0];
    if (matched) {
      if (
        matched.PaymentPurpose !== params.purpose ||
        parseInrToPaise(matched.ExpectedAmount) !== expectedPaise
      ) {
        return {
          ok: false as const,
          code: "IDEMPOTENCY_CONFLICT",
          message: "Idempotency key already used for a different payment purpose or amount.",
        };
      }
      if (matched.GatewayOrderId) {
        return {
          ok: true as const,
          alreadyCreated: true as const,
          paymentId: matched.PaymentId,
          razorpayOrderId: matched.GatewayOrderId,
          amountPaise: paiseToRazorpayInt(parseInrToPaise(matched.ExpectedAmount)),
          orderNumber: ord.OrderNumber,
        };
      }
      return {
        ok: true as const,
        alreadyCreated: false as const,
        paymentId: matched.PaymentId,
        amountPaise: paiseToRazorpayInt(expectedPaise),
        orderNumber: ord.OrderNumber,
      };
    }

    // Reuse an unattached checkout CREATED payment row if present, or invalidate stale open CREATED rows for this order
    const openRes = await new sql.Request(tx)
      .input("OrderId", sql.BigInt, ord.OrderId)
      .query<{ PaymentId: number; GatewayOrderId: string | null }>(
        `SELECT TOP 1 p.PaymentId, pt.GatewayOrderId
         FROM dbo.Payments p WITH (UPDLOCK, HOLDLOCK)
         LEFT JOIN dbo.PaymentTransactions pt ON pt.PaymentId = p.PaymentId
         WHERE p.OrderId = @OrderId AND p.Status = 'CREATED' AND p.Gateway = 'RAZORPAY'
         ORDER BY p.PaymentId ASC`,
      );
    const openRow = openRes.recordset[0];
    if (openRow && !openRow.GatewayOrderId) {
      await new sql.Request(tx)
        .input("PayId", sql.BigInt, openRow.PaymentId)
        .input("Purpose", sql.VarChar(25), params.purpose)
        .input("Exp", sql.Decimal(12, 2), paiseToSqlNumber(expectedPaise))
        .query(
          "UPDATE dbo.Payments SET PaymentPurpose = @Purpose, ExpectedAmount = @Exp, UpdatedAtUtc = SYSUTCDATETIME() WHERE PaymentId = @PayId",
        );
      return {
        ok: true as const,
        alreadyCreated: false as const,
        paymentId: openRow.PaymentId,
        amountPaise: paiseToRazorpayInt(expectedPaise),
        orderNumber: ord.OrderNumber,
      };
    }

    // Supersede any stale uncaptured Razorpay intents so only one active CREATED Payment exists per order
    await new sql.Request(tx)
      .input("OrderId", sql.BigInt, ord.OrderId)
      .query(
        "UPDATE dbo.Payments SET Status = 'FAILED', UpdatedAtUtc = SYSUTCDATETIME() WHERE OrderId = @OrderId AND Status = 'CREATED' AND Gateway = 'RAZORPAY'",
      );

    const insPay = await new sql.Request(tx)
      .input("OrderId", sql.BigInt, ord.OrderId)
      .input("Purpose", sql.VarChar(25), params.purpose)
      .input("Exp", sql.Decimal(12, 2), paiseToSqlNumber(expectedPaise))
      .input("Key", sql.VarChar(100), scopedKey).query<{ PaymentId: number }>(`
        INSERT INTO dbo.Payments (OrderId, PaymentPurpose, Gateway, Currency, ExpectedAmount, Status, IdempotencyKey)
        OUTPUT INSERTED.PaymentId
        VALUES (@OrderId, @Purpose, 'RAZORPAY', 'INR', @Exp, 'CREATED', @Key)
      `);

    return {
      ok: true as const,
      alreadyCreated: false as const,
      paymentId: insPay.recordset[0]!.PaymentId,
      amountPaise: paiseToRazorpayInt(expectedPaise),
      orderNumber: ord.OrderNumber,
    };
  }, "SERIALIZABLE");

  if (!prep.ok) return prep;
  if (prep.alreadyCreated) {
    return {
      ok: true as const,
      paymentId: prep.paymentId,
      razorpayOrderId: prep.razorpayOrderId,
      amountPaise: prep.amountPaise,
      orderNumber: prep.orderNumber,
    };
  }

  // Step 2: Execute external Razorpay order creation OUTSIDE database transaction locks (AUD-028)
  const rzpOrder = await createRazorpayOrder({
    amountPaise: prep.amountPaise,
    receipt: `${prep.orderNumber}-${prep.paymentId}`,
    notes: { orderNumber: prep.orderNumber, purpose: params.purpose },
  });

  // Step 3: Bind GatewayOrderId atomically
  const attached = await withTransaction(async (tx) => {
    const existingTx = await new sql.Request(tx)
      .input("PaymentId", sql.BigInt, prep.paymentId)
      .query<{ GatewayOrderId: string }>(
        "SELECT TOP 1 GatewayOrderId FROM dbo.PaymentTransactions WITH (UPDLOCK, HOLDLOCK) WHERE PaymentId = @PaymentId AND GatewayOrderId IS NOT NULL",
      );
    if (existingTx.recordset[0]?.GatewayOrderId) {
      return existingTx.recordset[0].GatewayOrderId;
    }

    await new sql.Request(tx)
      .input("PaymentId", sql.BigInt, prep.paymentId)
      .input("GwOrderId", sql.VarChar(100), rzpOrder.id)
      .input("Amt", sql.Decimal(12, 2), paiseToSqlNumber(BigInt(prep.amountPaise))).query(`
        INSERT INTO dbo.PaymentTransactions (PaymentId, GatewayOrderId, Amount, Status)
        VALUES (@PaymentId, @GwOrderId, @Amt, 'CREATED')
      `);
    return rzpOrder.id;
  }, "SERIALIZABLE");

  return {
    ok: true as const,
    paymentId: prep.paymentId,
    razorpayOrderId: attached,
    amountPaise: prep.amountPaise,
    orderNumber: prep.orderNumber,
  };
}

export async function verifyAndCaptureRazorpayPayment(params: {
  paymentId: number;
  customerProfileId: number;
  actorUserId: number;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}) {
  const sigValid = verifyRazorpayPaymentSignature({
    razorpayOrderId: params.razorpayOrderId,
    razorpayPaymentId: params.razorpayPaymentId,
    razorpaySignature: params.razorpaySignature,
  });

  if (!sigValid) {
    return {
      ok: false as const,
      code: "INVALID_SIGNATURE",
      message: "Payment signature verification failed.",
    };
  }

  return withTransaction(async (tx) => {
    const payRes = await new sql.Request(tx)
      .input("PayId", sql.BigInt, params.paymentId)
      .input("CustId", sql.BigInt, params.customerProfileId).query<{
      PaymentId: number;
      OrderId: number;
      OrderNumber: string;
      OrderChannel: string;
      OrderStatus: string;
      OrderTotalAmount: number;
      OrderPaidAmount: number;
      ExpectedAmount: number;
      Status: string;
    }>(`
        SELECT p.PaymentId, p.OrderId, o.OrderNumber, o.OrderChannel, o.Status AS OrderStatus,
               o.TotalAmount AS OrderTotalAmount, o.PaidAmount AS OrderPaidAmount,
               p.ExpectedAmount, p.Status
        FROM dbo.Payments p WITH (UPDLOCK, HOLDLOCK)
        INNER JOIN dbo.Orders o WITH (UPDLOCK, HOLDLOCK) ON o.OrderId = p.OrderId
        WHERE p.PaymentId = @PayId AND o.CustomerProfileId = @CustId
      `);

    const p = payRes.recordset[0];
    if (!p) return { ok: false as const, code: "NOT_FOUND", message: "Payment record not found." };
    if (p.Status === "CAPTURED") {
      return {
        ok: true as const,
        alreadyCaptured: true,
        orderId: p.OrderId,
        orderNumber: p.OrderNumber,
      };
    }

    if (NON_PAYABLE_ORDER_STATUSES.has(p.OrderStatus)) {
      return {
        ok: false as const,
        code: "INVALID_ORDER_STATE",
        message: `Order in status ${p.OrderStatus} cannot capture new payments.`,
      };
    }

    const expectedPaise = parseInrToPaise(p.ExpectedAmount);
    const totalPaise = parseInrToPaise(p.OrderTotalAmount);
    const paidPaise = parseInrToPaise(p.OrderPaidAmount);
    if (paidPaise + expectedPaise > totalPaise) {
      return {
        ok: false as const,
        code: "OVERPAYMENT_BLOCKED",
        message: "Payment would exceed the order total amount.",
      };
    }

    const dupGateway = await new sql.Request(tx)
      .input("GwPayId", sql.VarChar(100), params.razorpayPaymentId)
      .query<{ PaymentTransactionId: number; PaymentId: number }>(
        "SELECT TOP 1 PaymentTransactionId, PaymentId FROM dbo.PaymentTransactions WHERE GatewayPaymentId = @GwPayId AND Status = 'CAPTURED'",
      );
    if (dupGateway.recordset[0]) {
      if (dupGateway.recordset[0].PaymentId !== p.PaymentId) {
        return {
          ok: false as const,
          code: "GATEWAY_PAYMENT_REUSED",
          message: "This gateway payment is already bound to another payment record.",
        };
      }
      return {
        ok: true as const,
        alreadyCaptured: true,
        orderId: p.OrderId,
        orderNumber: p.OrderNumber,
      };
    }

    const txMatch = await new sql.Request(tx)
      .input("PayId", sql.BigInt, p.PaymentId)
      .input("GwOrderId", sql.VarChar(100), params.razorpayOrderId)
      .query<{ PaymentTransactionId: number }>(
        "SELECT TOP 1 PaymentTransactionId FROM dbo.PaymentTransactions WITH (UPDLOCK, HOLDLOCK) WHERE PaymentId = @PayId AND GatewayOrderId = @GwOrderId",
      );
    if (!txMatch.recordset[0]) {
      return {
        ok: false as const,
        code: "ORDER_MISMATCH",
        message: "Razorpay order does not match this payment record.",
      };
    }

    await new sql.Request(tx)
      .input("PayId", sql.BigInt, p.PaymentId)
      .input("GwOrderId", sql.VarChar(100), params.razorpayOrderId)
      .input("GwPayId", sql.VarChar(100), params.razorpayPaymentId).query(`
        UPDATE dbo.PaymentTransactions
        SET GatewayPaymentId = @GwPayId, SignatureVerified = 1, Status = 'CAPTURED'
        WHERE PaymentId = @PayId AND GatewayOrderId = @GwOrderId;
      `);

    await new sql.Request(tx)
      .input("PayId", sql.BigInt, p.PaymentId)
      .input("Amt", sql.Decimal(12, 2), p.ExpectedAmount)
      .query(
        "UPDATE dbo.Payments SET PaidAmount = @Amt, Status = 'CAPTURED', UpdatedAtUtc = SYSUTCDATETIME() WHERE PaymentId = @PayId",
      );

    const nextStatus =
      p.OrderStatus === "AWAITING_ADVANCE" || p.OrderStatus === "PAYMENT_VERIFICATION"
        ? p.OrderChannel === "QUOTATION_CUSTOM"
          ? "DESIGN_REVIEW"
          : "MATERIAL_PREPARATION"
        : p.OrderStatus;

    await new sql.Request(tx)
      .input("OrderId", sql.BigInt, p.OrderId)
      .input("Amt", sql.Decimal(12, 2), p.ExpectedAmount)
      .input("NextStatus", sql.VarChar(35), nextStatus).query(`
        UPDATE dbo.Orders
        SET PaidAmount = PaidAmount + @Amt,
            Status = @NextStatus,
            UpdatedAtUtc = SYSUTCDATETIME()
        WHERE OrderId = @OrderId
      `);

    if (nextStatus !== p.OrderStatus) {
      await new sql.Request(tx)
        .input("OrderId", sql.BigInt, p.OrderId)
        .input("FromStatus", sql.VarChar(35), p.OrderStatus)
        .input("ToStatus", sql.VarChar(35), nextStatus)
        .input("UserId", sql.BigInt, params.actorUserId).query(`
          INSERT INTO dbo.OrderStatusHistory (OrderId, FromStatus, ToStatus, ChangedByUserId, Remarks)
          VALUES (@OrderId, @FromStatus, @ToStatus, @UserId, N'Payment verified via Razorpay HMAC signature')
        `);
    }

    return {
      ok: true as const,
      alreadyCaptured: false,
      orderId: p.OrderId,
      orderNumber: p.OrderNumber,
    };
  }, "SERIALIZABLE");
}

export async function listCustomerOrders(customerProfileId: number) {
  const pool = await getDbPool();
  const res = await pool.request().input("CustId", sql.BigInt, customerProfileId).query(`
      SELECT
        o.OrderId, o.OrderNumber, o.OrderChannel, o.Status, o.TotalAmount, o.RequiredAdvanceAmount,
        o.PaidAmount, o.RemainingBalance, o.ExpectedReadyDate, o.CreatedAtUtc,
        pr.PickupReference, pr.DigitalReceiptNumber, pr.PickedUpAtUtc
      FROM dbo.Orders o
      LEFT JOIN dbo.PickupRecords pr ON pr.OrderId = o.OrderId
      WHERE o.CustomerProfileId = @CustId
      ORDER BY o.CreatedAtUtc DESC
    `);
  return res.recordset;
}

export async function getCustomerOrderDetail(orderId: number, customerProfileId: number) {
  const pool = await getDbPool();
  const ordRes = await pool
    .request()
    .input("OrderId", sql.BigInt, orderId)
    .input("CustId", sql.BigInt, customerProfileId).query(`
      SELECT TOP 1
        OrderId, OrderNumber, OrderChannel, FulfillmentMethod, Status,
        SubtotalAmount, DiscountAmount, TaxAmount, TotalAmount,
        AdvancePolicyPercent, RequiredAdvanceAmount, PaidAmount, RemainingBalance,
        ExpectedReadyDate, CreatedAtUtc, UpdatedAtUtc
      FROM dbo.Orders
      WHERE OrderId = @OrderId AND CustomerProfileId = @CustId
    `);
  const order = ordRes.recordset[0];
  if (!order) return null;

  const itemsRes = await pool
    .request()
    .input("OrderId", sql.BigInt, orderId)
    .query("SELECT * FROM dbo.OrderItems WHERE OrderId = @OrderId ORDER BY OrderItemId ASC");
  const historyRes = await pool
    .request()
    .input("OrderId", sql.BigInt, orderId)
    .query(
      "SELECT FromStatus, ToStatus, Remarks, CreatedAtUtc FROM dbo.OrderStatusHistory WHERE OrderId = @OrderId ORDER BY CreatedAtUtc ASC",
    );
  const paymentsRes = await pool
    .request()
    .input("OrderId", sql.BigInt, orderId)
    .query(
      "SELECT PaymentId, PaymentPurpose, ExpectedAmount, PaidAmount, Status, CreatedAtUtc FROM dbo.Payments WHERE OrderId = @OrderId ORDER BY CreatedAtUtc ASC",
    );
  const pickupRes = await pool
    .request()
    .input("OrderId", sql.BigInt, orderId)
    .query(
      "SELECT PickupReference, ScheduledCollectionDate, AuthorizedPersonName, PickupInstructions, PickedUpAtUtc, DigitalReceiptNumber FROM dbo.PickupRecords WHERE OrderId = @OrderId",
    );

  return {
    order,
    items: itemsRes.recordset,
    history: historyRes.recordset,
    payments: paymentsRes.recordset,
    pickup: pickupRes.recordset[0] ?? null,
  };
}

export async function requestCustomerCancellation(params: {
  orderId: number;
  customerProfileId: number;
  actorUserId: number;
  reason: string;
  acknowledgedNonRefundableAdvance?: boolean;
}) {
  return withTransaction(async (tx) => {
    const res = await new sql.Request(tx)
      .input("OrderId", sql.BigInt, params.orderId)
      .input("CustId", sql.BigInt, params.customerProfileId)
      .query<{ Status: string; PaidAmount: number; CouponId: number | null }>(
        "SELECT Status, PaidAmount, CouponId FROM dbo.Orders WITH (UPDLOCK, HOLDLOCK) WHERE OrderId = @OrderId AND CustomerProfileId = @CustId",
      );
    const ord = res.recordset[0];
    if (!ord) return { ok: false as const, code: "NOT_FOUND", message: "Order not found." };
    if (
      [
        "PICKED_UP",
        "COMPLETED",
        "CANCELLED",
        "REFUNDED",
        "CANCELLATION_REQUESTED",
        "REFUND_PENDING",
      ].includes(ord.Status)
    ) {
      return {
        ok: false as const,
        code: "INVALID_STATE",
        message: "Order cannot be cancelled at this stage.",
      };
    }

    const paidPaise = parseInrToPaise(ord.PaidAmount);
    if (paidPaise > 0n && !params.acknowledgedNonRefundableAdvance) {
      return {
        ok: false as const,
        code: "ACKNOWLEDGEMENT_REQUIRED",
        message: "Please acknowledge the advance cancellation policy before submitting.",
      };
    }

    const inProduction = [
      "MATERIAL_PREPARATION",
      "STITCHING_IN_PROGRESS",
      "QUALITY_CHECK",
      "READY_FOR_PICKUP",
    ].includes(ord.Status);
    const nextStatus = paidPaise <= 0n && !inProduction ? "CANCELLED" : "CANCELLATION_REQUESTED";

    await new sql.Request(tx)
      .input("OrderId", sql.BigInt, params.orderId)
      .input("Status", sql.VarChar(35), nextStatus)
      .input("Reason", sql.NVarChar(500), params.reason).query(`
        UPDATE dbo.Orders
        SET Status = @Status,
            CancellationReason = @Reason,
            CancelledByRole = 'CUSTOMER',
            UpdatedAtUtc = SYSUTCDATETIME()
        WHERE OrderId = @OrderId
      `);

    await new sql.Request(tx)
      .input("OrderId", sql.BigInt, params.orderId)
      .input("FromStatus", sql.VarChar(35), ord.Status)
      .input("ToStatus", sql.VarChar(35), nextStatus)
      .input("UserId", sql.BigInt, params.actorUserId)
      .input("Remarks", sql.NVarChar(500), `Customer cancellation: ${params.reason}`).query(`
        INSERT INTO dbo.OrderStatusHistory (OrderId, FromStatus, ToStatus, ChangedByUserId, Remarks)
        VALUES (@OrderId, @FromStatus, @ToStatus, @UserId, @Remarks)
      `);

    if (nextStatus === "CANCELLED") {
      await new sql.Request(tx)
        .input("OrderId", sql.BigInt, params.orderId)
        .input("PerformedByUserId", sql.BigInt, params.actorUserId)
        .execute("dbo.sp_ReleaseInventoryForOrder");

      if (ord.CouponId) {
        await new sql.Request(tx)
          .input("CouponId", sql.Int, ord.CouponId)
          .query(
            "UPDATE dbo.Coupons SET UsedCount = CASE WHEN UsedCount > 0 THEN UsedCount - 1 ELSE 0 END WHERE CouponId = @CouponId",
          );
      }
    }

    return { ok: true as const, status: nextStatus };
  }, "SERIALIZABLE");
}

export async function generatePickupForReadyOrder(params: {
  orderId: number;
  staffUserId: number;
  enforceAdvancePaid?: boolean;
}) {
  const outcome = await withTransaction(async (tx) => {
    const ordRes = await new sql.Request(tx).input("OrderId", sql.BigInt, params.orderId).query<{
      OrderId: number;
      OrderNumber: string;
      Status: string;
      PaidAmount: number;
      RequiredAdvanceAmount: number;
      CustomerUserId: number;
    }>(`
        SELECT o.OrderId, o.OrderNumber, o.Status, o.PaidAmount, o.RequiredAdvanceAmount, cp.UserId AS CustomerUserId
        FROM dbo.Orders o WITH (UPDLOCK, HOLDLOCK)
        INNER JOIN dbo.CustomerProfiles cp ON cp.CustomerProfileId = o.CustomerProfileId
        WHERE o.OrderId = @OrderId
      `);
    const ord = ordRes.recordset[0];
    if (!ord) return null;

    if (
      ["CANCELLED", "REFUNDED", "REFUND_PENDING", "COMPLETED", "PICKED_UP"].includes(ord.Status)
    ) {
      throw Object.assign(
        new AppDatabaseError(
          "CONFLICT",
          `Cannot mark order in status ${ord.Status} ready for pickup.`,
        ),
        { preserveDomainError: true },
      );
    }

    if (
      params.enforceAdvancePaid &&
      parseInrToPaise(ord.RequiredAdvanceAmount) > 0n &&
      parseInrToPaise(ord.PaidAmount) < parseInrToPaise(ord.RequiredAdvanceAmount)
    ) {
      throw Object.assign(new AppDatabaseError("CONFLICT", "ADVANCE_PAYMENT_REQUIRED"), {
        preserveDomainError: true,
      });
    }

    const existing = await new sql.Request(tx)
      .input("OrderId", sql.BigInt, params.orderId)
      .query<{ PickupReference: string }>(
        "SELECT PickupReference FROM dbo.PickupRecords WHERE OrderId = @OrderId",
      );

    let pickupReference = existing.recordset[0]?.PickupReference;
    let plainCode: string | null = null;

    if (!pickupReference) {
      pickupReference = `PKP-${crypto.randomInt(100000, 999999)}`;
      plainCode = String(crypto.randomInt(100000, 999999));
      await new sql.Request(tx)
        .input("OrderId", sql.BigInt, params.orderId)
        .input("Ref", sql.VarChar(30), pickupReference)
        .input("CodeHash", sql.Char(64), sha256Hex(plainCode))
        .input(
          "Instructions",
          sql.NVarChar(1000),
          "Bring your Pickup Reference & 6-digit verification code to our New Delhi boutique.",
        ).query(`
          INSERT INTO dbo.PickupRecords (OrderId, PickupReference, PickupCodeHash, ScheduledCollectionDate, PickupInstructions)
          VALUES (@OrderId, @Ref, @CodeHash, CAST(SYSUTCDATETIME() AS DATE), @Instructions)
        `);
    }

    if (ord.Status !== "READY_FOR_PICKUP") {
      await new sql.Request(tx)
        .input("OrderId", sql.BigInt, params.orderId)
        .query(
          "UPDATE dbo.Orders SET Status = 'READY_FOR_PICKUP', UpdatedAtUtc = SYSUTCDATETIME() WHERE OrderId = @OrderId",
        );

      await new sql.Request(tx)
        .input("OrderId", sql.BigInt, params.orderId)
        .input("FromStatus", sql.VarChar(35), ord.Status)
        .input("UserId", sql.BigInt, params.staffUserId).query(`
          INSERT INTO dbo.OrderStatusHistory (OrderId, FromStatus, ToStatus, ChangedByUserId, Remarks)
          VALUES (@OrderId, @FromStatus, 'READY_FOR_PICKUP', @UserId, N'Order ready for in-store pickup')
        `);
    }

    return {
      pickupReference,
      plainCode,
      orderNumber: ord.OrderNumber,
      customerUserId: ord.CustomerUserId,
    };
  }, "SERIALIZABLE");

  if (!outcome) return null;

  // Send notification AFTER transaction commits (AUD-034)
  await queueNotification({
    userId: outcome.customerUserId,
    templateCode: "READY_FOR_PICKUP",
    titleEn: `Ready for Pickup: ${outcome.orderNumber}`,
    titleHi: `पिकअप हेतु तैयार: ${outcome.orderNumber}`,
    bodyEn: outcome.plainCode
      ? `Pickup Ref: ${outcome.pickupReference}. Verification Code: ${outcome.plainCode}. Collect at our New Delhi boutique.`
      : `Pickup Ref: ${outcome.pickupReference} is ready for collection at our New Delhi boutique.`,
    bodyHi: outcome.plainCode
      ? `पिकअप संदर्भ: ${outcome.pickupReference}। सत्यापन कोड: ${outcome.plainCode}। कृपया हमारे नई दिल्ली बुटीक से ऑर्डर प्राप्त करें।`
      : `पिकअप संदर्भ: ${outcome.pickupReference} हमारे नई दिल्ली बुटीक पर संग्रह के लिए तैयार है।`,
  });

  return { pickupReference: outcome.pickupReference, plainCode: outcome.plainCode };
}

export async function verifyAndConfirmPickup(params: {
  pickupReference: string;
  pickupCode: string;
  staffProfileId: number;
  staffUserId: number;
  canRecordOfflinePayment: boolean;
  authorizedPersonName?: string | null;
  authorizedPersonPhone?: string | null;
  settleBalanceOfflineMethod?: string | null;
}) {
  return withTransaction(async (tx) => {
    const res = await new sql.Request(tx).input(
      "Ref",
      sql.VarChar(30),
      params.pickupReference.trim().toUpperCase(),
    ).query<{
      PickupRecordId: number;
      OrderId: number;
      OrderNumber: string;
      PickupCodeHash: string;
      PickedUpAtUtc: Date | null;
      OrderStatus: string;
      TotalAmount: number;
      PaidAmount: number;
      RemainingBalance: number;
    }>(`
        SELECT TOP 1
          pr.PickupRecordId, pr.OrderId, o.OrderNumber, pr.PickupCodeHash, pr.PickedUpAtUtc,
          o.Status AS OrderStatus, o.TotalAmount, o.PaidAmount, o.RemainingBalance
        FROM dbo.PickupRecords pr WITH (UPDLOCK, HOLDLOCK)
        INNER JOIN dbo.Orders o WITH (UPDLOCK, HOLDLOCK) ON o.OrderId = pr.OrderId
        WHERE pr.PickupReference = @Ref
      `);

    const rec = res.recordset[0];
    if (!rec)
      return { ok: false as const, code: "NOT_FOUND", message: "Pickup reference not found." };
    if (rec.PickedUpAtUtc) {
      return {
        ok: false as const,
        code: "ALREADY_PICKED_UP",
        message: "Order was already collected.",
      };
    }
    if (rec.OrderStatus !== "READY_FOR_PICKUP") {
      return {
        ok: false as const,
        code: "INVALID_ORDER_STATE",
        message: `Order cannot be picked up while in status ${rec.OrderStatus}.`,
      };
    }
    if (!constantTimeEqualHex(sha256Hex(params.pickupCode), rec.PickupCodeHash)) {
      return {
        ok: false as const,
        code: "INVALID_CODE",
        message: "Invalid 6-digit pickup verification code.",
      };
    }

    const remPaise = parseInrToPaise(rec.RemainingBalance);
    const totalPaise = parseInrToPaise(rec.TotalAmount);
    const paidPaise = parseInrToPaise(rec.PaidAmount);
    let settledOffline = false;
    if (remPaise > 0n) {
      if (!params.settleBalanceOfflineMethod) {
        return {
          ok: false as const,
          code: "BALANCE_DUE",
          message: `Remaining balance of INR ${paiseToDecimalString(remPaise)} must be paid or recorded before confirming pickup.`,
        };
      }
      if (!params.canRecordOfflinePayment) {
        return {
          ok: false as const,
          code: "FORBIDDEN_PAYMENT",
          message:
            "Missing permission payments.record_offline to record in-store balance settlement.",
        };
      }
      if (paidPaise + remPaise > totalPaise) {
        return {
          ok: false as const,
          code: "OVERPAYMENT_BLOCKED",
          message: "Settlement exceeds remaining order balance.",
        };
      }

      const insPay = await new sql.Request(tx)
        .input("OrderId", sql.BigInt, rec.OrderId)
        .input("Amt", sql.Decimal(12, 2), paiseToSqlNumber(remPaise))
        .input("Key", sql.VarChar(100), `INSTORE-${rec.OrderId}-${Date.now()}`).query<{
        PaymentId: number;
      }>(`
          INSERT INTO dbo.Payments (OrderId, PaymentPurpose, Gateway, Currency, ExpectedAmount, PaidAmount, Status, IdempotencyKey)
          OUTPUT INSERTED.PaymentId
          VALUES (@OrderId, 'REMAINING_BALANCE', 'IN_STORE', 'INR', @Amt, @Amt, 'CAPTURED', @Key)
        `);

      await new sql.Request(tx)
        .input("PayId", sql.BigInt, insPay.recordset[0]!.PaymentId)
        .input("Method", sql.VarChar(40), params.settleBalanceOfflineMethod.toLowerCase())
        .input("Amt", sql.Decimal(12, 2), paiseToSqlNumber(remPaise)).query(`
          INSERT INTO dbo.PaymentTransactions (PaymentId, Method, Amount, SignatureVerified, Status)
          VALUES (@PayId, @Method, @Amt, 1, 'CAPTURED')
        `);

      await new sql.Request(tx)
        .input("OrderId", sql.BigInt, rec.OrderId)
        .input("Amt", sql.Decimal(12, 2), paiseToSqlNumber(remPaise))
        .query("UPDATE dbo.Orders SET PaidAmount = PaidAmount + @Amt WHERE OrderId = @OrderId");

      settledOffline = true;
    }

    // Consume reserved inventory permanently
    const reservations = await new sql.Request(tx).input("OrderId", sql.BigInt, rec.OrderId).query<{
      MaterialReservationId: number;
      InventoryVariantId: number;
      ReservedQuantity: number;
    }>(`
        SELECT MaterialReservationId, InventoryVariantId, ReservedQuantity
        FROM dbo.MaterialReservations WITH (UPDLOCK, HOLDLOCK)
        WHERE OrderId = @OrderId AND Status = 'RESERVED'
      `);

    for (const r of reservations.recordset) {
      await new sql.Request(tx)
        .input("VarId", sql.BigInt, r.InventoryVariantId)
        .input("Qty", sql.Decimal(12, 3), r.ReservedQuantity)
        .input("UserId", sql.BigInt, params.staffUserId)
        .input("OrderId", sql.BigInt, rec.OrderId).query(`
          UPDATE dbo.InventoryVariants
          SET OnHandQuantity = OnHandQuantity - @Qty,
              ReservedQuantity = ReservedQuantity - @Qty
          WHERE InventoryVariantId = @VarId;
          INSERT INTO dbo.StockMovements (InventoryVariantId, MovementType, QuantityDelta, ReferenceType, ReferenceId, PerformedByUserId, Notes)
          VALUES (@VarId, 'SALE_DEDUCT', -@Qty, 'ORDER', @OrderId, @UserId, N'Consumed upon confirmed in-store pickup');
        `);

      await new sql.Request(tx)
        .input("ResId", sql.BigInt, r.MaterialReservationId)
        .query(
          "UPDATE dbo.MaterialReservations SET Status = 'CONSUMED', UpdatedAtUtc = SYSUTCDATETIME() WHERE MaterialReservationId = @ResId",
        );
    }

    const receiptNumber = `RCPT-${rec.OrderNumber}`;
    await new sql.Request(tx)
      .input("PrId", sql.BigInt, rec.PickupRecordId)
      .input("StaffId", sql.BigInt, params.staffProfileId)
      .input("AuthName", sql.NVarChar(150), params.authorizedPersonName ?? null)
      .input("AuthPhone", sql.VarChar(20), params.authorizedPersonPhone ?? null)
      .input("BalSettled", sql.Bit, settledOffline ? 1 : 0)
      .input("Receipt", sql.VarChar(40), receiptNumber).query(`
        UPDATE dbo.PickupRecords
        SET AuthorizedPersonName = COALESCE(@AuthName, AuthorizedPersonName),
            AuthorizedPersonPhone = COALESCE(@AuthPhone, AuthorizedPersonPhone),
            BalanceSettledAtPickup = @BalSettled,
            VerifiedByStaffId = @StaffId,
            PickedUpAtUtc = SYSUTCDATETIME(),
            DigitalReceiptNumber = @Receipt
        WHERE PickupRecordId = @PrId
      `);

    await new sql.Request(tx)
      .input("OrderId", sql.BigInt, rec.OrderId)
      .input("FromStatus", sql.VarChar(35), rec.OrderStatus)
      .input("UserId", sql.BigInt, params.staffUserId).query(`
        UPDATE dbo.Orders SET Status = 'COMPLETED', UpdatedAtUtc = SYSUTCDATETIME() WHERE OrderId = @OrderId;
        INSERT INTO dbo.OrderStatusHistory (OrderId, FromStatus, ToStatus, ChangedByUserId, Remarks)
        VALUES (@OrderId, @FromStatus, 'PICKED_UP', @UserId, N'In-store pickup verified');
        INSERT INTO dbo.OrderStatusHistory (OrderId, FromStatus, ToStatus, ChangedByUserId, Remarks)
        VALUES (@OrderId, 'PICKED_UP', 'COMPLETED', @UserId, N'Digital receipt issued');
      `);

    return { ok: true as const, receiptNumber, orderId: rec.OrderId, orderNumber: rec.OrderNumber };
  }, "SERIALIZABLE");
}
