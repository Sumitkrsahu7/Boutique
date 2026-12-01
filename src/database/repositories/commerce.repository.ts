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
  classifyGatewayError,
  createRazorpayOrder,
  createRazorpayRefund,
  fetchRazorpayPaymentRefunds,
  fetchRazorpayRefund,
  isRazorpayConfigured,
  verifyRazorpayPaymentSignature,
} from "@/backend/integrations/razorpay";
import { constantTimeEqualHex, sha256Hex } from "@/backend/auth/crypto";
import { queueNotification } from "@/backend/integrations/notifications";
import { incrementMetric, logger } from "@/backend/config/logger";
import { getCorrelationId } from "@/backend/config/request-context";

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
 * Best-effort sweep of expired 30-minute checkout stock reservations (AUD-002 / P2-INV-002).
 * Lazy storefront callers pass `skipIfLocked: true` (default) so concurrent checkouts skip without waiting.
 */
export async function expireStaleReservationsBestEffort(opts?: {
  skipIfLocked?: boolean;
  batchSize?: number;
}): Promise<number> {
  try {
    const pool = await getDbPool();
    const res = await pool
      .request()
      .input("BatchSize", sql.Int, Math.min(200, Math.max(1, opts?.batchSize ?? 50)))
      .input("SkipIfLocked", sql.Bit, opts?.skipIfLocked === false ? 0 : 1)
      .output("ProcessedCount", sql.Int)
      .execute("dbo.sp_ExpireStaleReservations");
    const count = Number(res.output?.ProcessedCount ?? 0);
    if (count > 0) {
      incrementMetric("inventory.reservations_expired", count);
      logger.info("inventory_stale_reservations_expired", { expiredCount: count });
    }
    return count;
  } catch {
    // Fallback compatibility if 006 parameters aren't deployed yet on an older DB snapshot
    try {
      const pool = await getDbPool();
      await pool
        .request()
        .input("BatchSize", sql.Int, 50)
        .execute("dbo.sp_ExpireStaleReservations");
    } catch {
      incrementMetric("inventory.expiry_errors");
    }
    return 0;
  }
}

export async function runReservationMaintenanceJob(params?: {
  batchSize?: number;
  triggerSource?: string;
}): Promise<{
  ok: boolean;
  jobRunId: number | null;
  expiredReservationsCount: number;
  stuckRefundsFlagged: number;
  failedWebhooksCount: number;
  overdueRemainingCount: number;
  durationMs: number;
}> {
  const startedAt = Date.now();
  const batchSize = Math.min(500, Math.max(10, params?.batchSize ?? 100));
  const triggerSource = (params?.triggerSource ?? "SCHEDULER").slice(0, 30);
  const correlationId = getCorrelationId() ?? null;
  const pool = await getDbPool();

  let jobRunId: number | null = null;
  try {
    const ins = await pool
      .request()
      .input("JobName", sql.VarChar(60), "RESERVATION_AND_PAYMENT_MAINTENANCE")
      .input("TriggerSource", sql.VarChar(30), triggerSource)
      .input("CorrId", sql.VarChar(64), correlationId).query<{ JobRunId: number }>(`
        INSERT INTO dbo.ScheduledJobRuns (JobName, TriggerSource, Status, CorrelationId)
        OUTPUT INSERTED.JobRunId
        VALUES (@JobName, @TriggerSource, 'RUNNING', @CorrId)
      `);
    jobRunId = ins.recordset[0]?.JobRunId ?? null;
  } catch {
    // Allow running even if ScheduledJobRuns table isn't migrated yet
  }

  try {
    let totalExpired = 0;
    for (let round = 0; round < 5; round++) {
      const res = await pool
        .request()
        .input("BatchSize", sql.Int, batchSize)
        .input("SkipIfLocked", sql.Bit, 0)
        .output("ProcessedCount", sql.Int)
        .execute("dbo.sp_ExpireStaleReservations");
      const batchExpired = Number(res.output?.ProcessedCount ?? 0);
      totalExpired += batchExpired;
      if (batchExpired < batchSize) break;
    }

    // Detect stale PROCESSING refunds (> 10 minutes) and record reconciliations
    let stuckRefundsFlagged = 0;
    let failedWebhooksCount = 0;
    let overdueRemainingCount = 0;
    try {
      const stuckRes = await pool.request().query<{
        RefundId: number;
        OrderId: number;
        PaymentId: number;
        RefundAmount: number;
        GatewayRefundId: string | null;
      }>(`
        SELECT TOP 50 r.RefundId, r.OrderId, r.PaymentId, r.RefundAmount, r.GatewayRefundId
        FROM dbo.Refunds r
        WHERE r.Status = 'PROCESSING'
          AND r.UpdatedAtUtc < DATEADD(MINUTE, -10, SYSUTCDATETIME())
          AND NOT EXISTS (
            SELECT 1 FROM dbo.PaymentReconciliations pr
            WHERE pr.RefundId = r.RefundId AND pr.IssueType = 'STUCK_REFUND' AND pr.Status IN ('OPEN', 'UNDER_REVIEW')
          )
      `);

      for (const s of stuckRes.recordset) {
        await pool
          .request()
          .input("OrderId", sql.BigInt, s.OrderId)
          .input("PaymentId", sql.BigInt, s.PaymentId)
          .input("RefundId", sql.BigInt, s.RefundId)
          .input("GwRefId", sql.VarChar(100), s.GatewayRefundId)
          .input("Amt", sql.Decimal(12, 2), s.RefundAmount).query(`
            INSERT INTO dbo.PaymentReconciliations (
              IssueType, OrderId, PaymentId, RefundId, GatewayRefundId, ExpectedAmount, InternalAmount,
              Status, RecommendedAction
            )
            SELECT
              'STUCK_REFUND', @OrderId, @PaymentId, @RefundId, @GwRefId, @Amt, @Amt,
              'OPEN', N'Verify refund status on Razorpay dashboard or via PATCH /api/admin/refunds before retrying.'
            WHERE NOT EXISTS (
              SELECT 1 FROM dbo.PaymentReconciliations pr
              WHERE pr.RefundId = @RefundId AND pr.IssueType = 'STUCK_REFUND' AND pr.Status IN ('OPEN', 'UNDER_REVIEW')
            )
          `);
        stuckRefundsFlagged++;
      }

      const diagRes = await pool.request().query<{
        FailedWebhooks: number;
        OverdueRemaining: number;
      }>(`
        SELECT
          (SELECT COUNT(*) FROM dbo.PaymentWebhookEvents WHERE ProcessingStatus = 'FAILED') AS FailedWebhooks,
          (SELECT COUNT(*) FROM dbo.MaterialReservations mr
           INNER JOIN dbo.Orders o ON o.OrderId = mr.OrderId
           WHERE mr.Status = 'RESERVED'
             AND mr.ExpiresAtUtc < DATEADD(MINUTE, -10, SYSUTCDATETIME())
             AND o.Status = 'AWAITING_ADVANCE'
             AND o.PaidAmount = 0) AS OverdueRemaining
      `);
      failedWebhooksCount = diagRes.recordset[0]?.FailedWebhooks ?? 0;
      overdueRemainingCount = diagRes.recordset[0]?.OverdueRemaining ?? 0;
    } catch {
      // Diagnostic queries non-fatal if new tables aren't present
    }

    const durationMs = Date.now() - startedAt;
    if (jobRunId) {
      await pool
        .request()
        .input("JobRunId", sql.BigInt, jobRunId)
        .input("Processed", sql.Int, totalExpired)
        .input("DurationMs", sql.Int, durationMs).query(`
          UPDATE dbo.ScheduledJobRuns
          SET Status = 'SUCCEEDED', ProcessedCount = @Processed, DurationMs = @DurationMs, CompletedAtUtc = SYSUTCDATETIME()
          WHERE JobRunId = @JobRunId
        `);
    }

    if (totalExpired > 0) incrementMetric("inventory.reservations_expired", totalExpired);
    if (stuckRefundsFlagged > 0) incrementMetric("refunds.stuck_flagged", stuckRefundsFlagged);
    logger.info("maintenance_job_completed", {
      jobRunId,
      triggerSource,
      expiredReservationsCount: totalExpired,
      stuckRefundsFlagged,
      failedWebhooksCount,
      overdueRemainingCount,
      durationMs,
    });

    return {
      ok: true,
      jobRunId,
      expiredReservationsCount: totalExpired,
      stuckRefundsFlagged,
      failedWebhooksCount,
      overdueRemainingCount,
      durationMs,
    };
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    incrementMetric("inventory.expiry_errors");
    logger.error("maintenance_job_failed", err, { jobRunId, triggerSource, durationMs });
    if (jobRunId) {
      await pool
        .request()
        .input("JobRunId", sql.BigInt, jobRunId)
        .input("DurationMs", sql.Int, durationMs)
        .input(
          "ErrMsg",
          sql.NVarChar(500),
          err instanceof Error ? err.message.slice(0, 500) : "Job error",
        )
        .query(
          `
          UPDATE dbo.ScheduledJobRuns
          SET Status = 'FAILED', DurationMs = @DurationMs, ErrorMessage = @ErrMsg, CompletedAtUtc = SYSUTCDATETIME()
          WHERE JobRunId = @JobRunId
        `,
        )
        .catch(() => {});
    }
    throw err;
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

  return withTransaction(
    async (tx) => {
      // Check idempotent replay first without acquiring SERIALIZABLE range locks on Payments/Orders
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
          FROM dbo.Payments p WITH (READCOMMITTED)
          INNER JOIN dbo.Orders o WITH (READCOMMITTED) ON o.OrderId = p.OrderId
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
            "SELECT MeasurementProfileId FROM dbo.MeasurementProfiles WITH (READCOMMITTED) WHERE MeasurementProfileId = @MeasId AND CustomerProfileId = @CustId AND IsArchived = 0",
          );
        if (!measCheck.recordset[0]) {
          throw new AppDatabaseError("CONFLICT", "MEASUREMENT_FORBIDDEN");
        }
      }

      const cartRes = await new sql.Request(tx).input(
        "CustId",
        sql.BigInt,
        params.customerProfileId,
      ).query<{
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
          INNER JOIN dbo.ProductVariants pv WITH (READCOMMITTED) ON pv.ProductVariantId = ci.ProductVariantId
          INNER JOIN dbo.Products p WITH (READCOMMITTED) ON p.ProductId = pv.ProductId
          LEFT JOIN dbo.InventoryVariants iv WITH (READCOMMITTED) ON iv.ProductVariantId = pv.ProductVariantId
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
        "SELECT TOP 1 ReadyMadeAdvancePercent, FabricAdvancePercent, GstMode FROM dbo.BusinessSettings WITH (READCOMMITTED) WHERE SettingId = 1",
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

      // Pre-acquire UPDLOCK on all involved InventoryVariants in ascending ID order BEFORE inserting Orders/Payments
      // so concurrent buyers serialize cleanly without S->X conversion deadlocks.
      const sortedVariantIds = Array.from(
        new Set(
          preparedItems
            .map((it) => it.InventoryVariantId)
            .filter((id): id is number => id !== null && Number.isInteger(id)),
        ),
      ).sort((a, b) => a - b);

      for (const invVarId of sortedVariantIds) {
        await new sql.Request(tx)
          .input("InvVarId", sql.BigInt, invVarId)
          .query(
            "SELECT InventoryVariantId FROM dbo.InventoryVariants WITH (UPDLOCK, HOLDLOCK) WHERE InventoryVariantId = @InvVarId",
          );
      }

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
    },
    {
      isolation: "SERIALIZABLE",
      maxRetries: 6,
      deadlineMs: 25_000,
      operationName: "checkout_cart_atomic",
    },
  );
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

  incrementMetric("payments.create_order_attempts");
  const scopedKey = `p${params.customerProfileId}:${params.orderId}:${params.idempotencyKey}`.slice(
    0,
    100,
  );

  // Step 1: Lock order -> payment -> transaction cleanly without holding SQL locks over Razorpay HTTP
  const prep = await withTransaction(
    async (tx) => {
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
      let expectedPaise =
        params.purpose === "ADVANCE"
          ? parseInrToPaise(ord.RequiredAdvanceAmount) - paidPaise
          : remainingPaise;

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

      // Check exact idempotent replay first
      const existing = await new sql.Request(tx)
        .input("ScopedKey", sql.VarChar(100), scopedKey)
        .input("RawKey", sql.VarChar(100), params.idempotencyKey)
        .input("OrderId", sql.BigInt, ord.OrderId).query<{
        PaymentId: number;
        PaymentPurpose: string;
        GatewayOrderId: string | null;
        ExpectedAmount: number;
        Status: string;
        UpdatedAtUtc: Date;
      }>(`
          SELECT TOP 1 p.PaymentId, p.PaymentPurpose, pt.GatewayOrderId, p.ExpectedAmount, p.Status, p.UpdatedAtUtc
          FROM dbo.Payments p WITH (UPDLOCK, HOLDLOCK)
          LEFT JOIN dbo.PaymentTransactions pt WITH (UPDLOCK, HOLDLOCK) ON pt.PaymentId = p.PaymentId AND pt.GatewayOrderId IS NOT NULL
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
        if (matched.GatewayOrderId && matched.Status !== "FAILED") {
          return {
            ok: true as const,
            alreadyCreated: true as const,
            paymentId: matched.PaymentId,
            razorpayOrderId: matched.GatewayOrderId,
            amountPaise: paiseToRazorpayInt(parseInrToPaise(matched.ExpectedAmount)),
            orderNumber: ord.OrderNumber,
          };
        }
        if (
          matched.Status === "CAPTURED" ||
          matched.Status === "REFUNDED" ||
          matched.Status === "PARTIALLY_REFUNDED"
        ) {
          return {
            ok: false as const,
            code: "ALREADY_CAPTURED",
            message: "This payment attempt has already been finalized.",
          };
        }
        const ageMs = Date.now() - matched.UpdatedAtUtc.getTime();
        if (matched.Status === "PENDING" && ageMs < 45_000) {
          return {
            ok: false as const,
            code: "PAYMENT_CREATION_IN_PROGRESS",
            message: "Payment initialization is already in progress. Please wait a moment.",
          };
        }
        await new sql.Request(tx)
          .input("PayId", sql.BigInt, matched.PaymentId)
          .query(
            "UPDATE dbo.Payments SET Status = 'PENDING', UpdatedAtUtc = SYSUTCDATETIME() WHERE PaymentId = @PayId",
          );
        return {
          ok: true as const,
          alreadyCreated: false as const,
          paymentId: matched.PaymentId,
          amountPaise: paiseToRazorpayInt(expectedPaise),
          orderNumber: ord.OrderNumber,
        };
      }

      // Inspect active open Razorpay intents on this order to prevent multi-tab dual Razorpay orders
      const activeRows = await new sql.Request(tx).input("OrderId", sql.BigInt, ord.OrderId).query<{
        PaymentId: number;
        PaymentPurpose: string;
        ExpectedAmount: number;
        Status: string;
        GatewayOrderId: string | null;
        UpdatedAtUtc: Date;
      }>(`
          SELECT p.PaymentId, p.PaymentPurpose, p.ExpectedAmount, p.Status, pt.GatewayOrderId, p.UpdatedAtUtc
          FROM dbo.Payments p WITH (UPDLOCK, HOLDLOCK)
          LEFT JOIN dbo.PaymentTransactions pt WITH (UPDLOCK, HOLDLOCK) ON pt.PaymentId = p.PaymentId AND pt.GatewayOrderId IS NOT NULL
          WHERE p.OrderId = @OrderId
            AND p.Gateway = 'RAZORPAY'
            AND p.Status IN ('CREATED', 'PENDING')
          ORDER BY p.PaymentId ASC
        `);

      for (const row of activeRows.recordset) {
        const sameIntent =
          row.PaymentPurpose === params.purpose &&
          parseInrToPaise(row.ExpectedAmount) === expectedPaise;
        const ageMs = Date.now() - row.UpdatedAtUtc.getTime();

        if (sameIntent && row.GatewayOrderId && ageMs < 25 * 60_000) {
          return {
            ok: true as const,
            alreadyCreated: true as const,
            paymentId: row.PaymentId,
            razorpayOrderId: row.GatewayOrderId,
            amountPaise: paiseToRazorpayInt(parseInrToPaise(row.ExpectedAmount)),
            orderNumber: ord.OrderNumber,
          };
        }
        if (!row.GatewayOrderId && row.Status === "PENDING" && ageMs < 45_000) {
          return {
            ok: false as const,
            code: "PAYMENT_CREATION_IN_PROGRESS",
            message: "Payment initialization is already in progress. Please wait a moment.",
          };
        }
      }

      // Claim an unattached CREATED/stale-PENDING checkout row if one exists, otherwise insert a fresh PENDING row
      const unattached = activeRows.recordset.find((r) => !r.GatewayOrderId);
      if (unattached) {
        await new sql.Request(tx)
          .input("PayId", sql.BigInt, unattached.PaymentId)
          .input("Purpose", sql.VarChar(25), params.purpose)
          .input("Exp", sql.Decimal(12, 2), paiseToSqlNumber(expectedPaise)).query(`
            UPDATE dbo.Payments
            SET PaymentPurpose = @Purpose, ExpectedAmount = @Exp, Status = 'PENDING', UpdatedAtUtc = SYSUTCDATETIME()
            WHERE PaymentId = @PayId
          `);
        return {
          ok: true as const,
          alreadyCreated: false as const,
          paymentId: unattached.PaymentId,
          amountPaise: paiseToRazorpayInt(expectedPaise),
          orderNumber: ord.OrderNumber,
        };
      }

      // Supersede any expired or mismatched-amount uncaptured CREATED rows before creating a new intent
      await new sql.Request(tx)
        .input("OrderId", sql.BigInt, ord.OrderId)
        .query(
          "UPDATE dbo.Payments SET Status = 'FAILED', UpdatedAtUtc = SYSUTCDATETIME() WHERE OrderId = @OrderId AND Gateway = 'RAZORPAY' AND Status IN ('CREATED', 'PENDING')",
        );

      const insPay = await new sql.Request(tx)
        .input("OrderId", sql.BigInt, ord.OrderId)
        .input("Purpose", sql.VarChar(25), params.purpose)
        .input("Exp", sql.Decimal(12, 2), paiseToSqlNumber(expectedPaise))
        .input("Key", sql.VarChar(100), scopedKey).query<{ PaymentId: number }>(`
          INSERT INTO dbo.Payments (OrderId, PaymentPurpose, Gateway, Currency, ExpectedAmount, Status, IdempotencyKey)
          OUTPUT INSERTED.PaymentId
          VALUES (@OrderId, @Purpose, 'RAZORPAY', 'INR', @Exp, 'PENDING', @Key)
        `);

      return {
        ok: true as const,
        alreadyCreated: false as const,
        paymentId: insPay.recordset[0]!.PaymentId,
        amountPaise: paiseToRazorpayInt(expectedPaise),
        orderNumber: ord.OrderNumber,
      };
    },
    { isolation: "SERIALIZABLE", operationName: "create_payment_intent_prep" },
  );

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
  let rzpOrder: { id: string; amount: number; currency: string };
  try {
    rzpOrder = await createRazorpayOrder({
      amountPaise: prep.amountPaise,
      receipt: `${prep.orderNumber}-${prep.paymentId}`,
      notes: {
        orderNumber: prep.orderNumber,
        purpose: params.purpose,
        paymentId: String(prep.paymentId),
      },
    });
  } catch (gwErr) {
    const pool = await getDbPool();
    await pool
      .request()
      .input("PayId", sql.BigInt, prep.paymentId)
      .query(
        "UPDATE dbo.Payments SET Status = 'FAILED', UpdatedAtUtc = SYSUTCDATETIME() WHERE PaymentId = @PayId AND Status = 'PENDING'",
      )
      .catch(() => {});
    logger.error("razorpay_order_create_failed", gwErr, {
      paymentId: prep.paymentId,
      orderNumber: prep.orderNumber,
    });
    return {
      ok: false as const,
      code: "GATEWAY_UNAVAILABLE",
      message: "Could not initialize Razorpay order. Please retry shortly.",
    };
  }

  // Step 3: Bind GatewayOrderId atomically and move Payment to CREATED
  const attached = await withTransaction(
    async (tx) => {
      const existingTx = await new sql.Request(tx)
        .input("PaymentId", sql.BigInt, prep.paymentId)
        .query<{ GatewayOrderId: string }>(
          "SELECT TOP 1 GatewayOrderId FROM dbo.PaymentTransactions WITH (UPDLOCK, HOLDLOCK) WHERE PaymentId = @PaymentId AND GatewayOrderId IS NOT NULL",
        );
      if (existingTx.recordset[0]?.GatewayOrderId) {
        await new sql.Request(tx)
          .input("PaymentId", sql.BigInt, prep.paymentId)
          .query(
            "UPDATE dbo.Payments SET Status = 'CREATED', UpdatedAtUtc = SYSUTCDATETIME() WHERE PaymentId = @PaymentId AND Status = 'PENDING'",
          );
        return existingTx.recordset[0].GatewayOrderId;
      }

      await new sql.Request(tx)
        .input("PaymentId", sql.BigInt, prep.paymentId)
        .input("GwOrderId", sql.VarChar(100), rzpOrder.id)
        .input("Amt", sql.Decimal(12, 2), paiseToSqlNumber(BigInt(prep.amountPaise))).query(`
          INSERT INTO dbo.PaymentTransactions (PaymentId, GatewayOrderId, Amount, Status)
          VALUES (@PaymentId, @GwOrderId, @Amt, 'CREATED');
          UPDATE dbo.Payments SET Status = 'CREATED', UpdatedAtUtc = SYSUTCDATETIME()
          WHERE PaymentId = @PaymentId AND Status IN ('CREATED', 'PENDING');
        `);
      return rzpOrder.id;
    },
    { isolation: "SERIALIZABLE", operationName: "create_payment_intent_bind" },
  );

  return {
    ok: true as const,
    paymentId: prep.paymentId,
    razorpayOrderId: attached,
    amountPaise: prep.amountPaise,
    orderNumber: prep.orderNumber,
  };
}

export async function recordPaymentReconciliationTx(
  tx: sql.Transaction,
  params: {
    issueType:
      | "LATE_CAPTURE_AFTER_EXPIRY"
      | "LATE_CAPTURE_AFTER_CANCEL"
      | "DUPLICATE_OR_EXCESS_CAPTURE"
      | "AMOUNT_MISMATCH"
      | "STUCK_REFUND"
      | "REFUND_AMOUNT_MISMATCH"
      | "UNKNOWN_GATEWAY_REFERENCE"
      | "OTHER";
    orderId?: number | null;
    paymentId?: number | null;
    refundId?: number | null;
    gatewayOrderId?: string | null;
    gatewayPaymentId?: string | null;
    gatewayRefundId?: string | null;
    expectedAmount?: number | null;
    gatewayAmount?: number | null;
    internalAmount?: number | null;
    recommendedAction: string;
    notes?: string | null;
  },
): Promise<number | null> {
  try {
    const res = await new sql.Request(tx)
      .input("IssueType", sql.VarChar(40), params.issueType)
      .input("OrderId", sql.BigInt, params.orderId ?? null)
      .input("PaymentId", sql.BigInt, params.paymentId ?? null)
      .input("RefundId", sql.BigInt, params.refundId ?? null)
      .input("GwOrd", sql.VarChar(100), params.gatewayOrderId ?? null)
      .input("GwPay", sql.VarChar(100), params.gatewayPaymentId ?? null)
      .input("GwRef", sql.VarChar(100), params.gatewayRefundId ?? null)
      .input("ExpAmt", sql.Decimal(12, 2), params.expectedAmount ?? null)
      .input("GwAmt", sql.Decimal(12, 2), params.gatewayAmount ?? null)
      .input("IntAmt", sql.Decimal(12, 2), params.internalAmount ?? null)
      .input("Action", sql.NVarChar(400), params.recommendedAction.slice(0, 400))
      .input("Notes", sql.NVarChar(1000), params.notes ? params.notes.slice(0, 1000) : null).query<{
      ReconciliationId: number;
    }>(`
        IF NOT EXISTS (
          SELECT 1 FROM dbo.PaymentReconciliations WITH (UPDLOCK, HOLDLOCK)
          WHERE IssueType = @IssueType
            AND (
              (@GwPay IS NOT NULL AND GatewayPaymentId = @GwPay)
              OR (@GwRef IS NOT NULL AND GatewayRefundId = @GwRef)
              OR (@GwPay IS NULL AND @GwRef IS NULL AND @RefundId IS NOT NULL AND RefundId = @RefundId AND Status IN ('OPEN', 'UNDER_REVIEW'))
            )
        )
        BEGIN
          INSERT INTO dbo.PaymentReconciliations (
            IssueType, OrderId, PaymentId, RefundId,
            GatewayOrderId, GatewayPaymentId, GatewayRefundId,
            ExpectedAmount, GatewayAmount, InternalAmount,
            Status, RecommendedAction, Notes
          )
          OUTPUT INSERTED.ReconciliationId
          VALUES (
            @IssueType, @OrderId, @PaymentId, @RefundId,
            @GwOrd, @GwPay, @GwRef,
            @ExpAmt, @GwAmt, @IntAmt,
            'OPEN', @Action, @Notes
          );
        END
        ELSE
        BEGIN
          SELECT TOP 1 ReconciliationId FROM dbo.PaymentReconciliations
          WHERE IssueType = @IssueType
            AND (
              (@GwPay IS NOT NULL AND GatewayPaymentId = @GwPay)
              OR (@GwRef IS NOT NULL AND GatewayRefundId = @GwRef)
              OR (@GwPay IS NULL AND @GwRef IS NULL AND @RefundId IS NOT NULL AND RefundId = @RefundId AND Status IN ('OPEN', 'UNDER_REVIEW'))
            );
        END
      `);
    const recId = res.recordset[0]?.ReconciliationId;
    return recId !== undefined && recId !== null ? Number(recId) : null;
  } catch {
    return null;
  }
}

export type CapturePaymentOutcome =
  | {
      ok: true;
      alreadyCaptured: boolean;
      orderId: number;
      orderNumber: string;
      paymentId: number;
      customerUserId: number;
    }
  | {
      ok: false;
      code:
        | "NOT_FOUND"
        | "INVALID_SIGNATURE"
        | "GATEWAY_PAYMENT_REUSED"
        | "ORDER_MISMATCH"
        | "PAYMENT_ALREADY_REFUNDED"
        | "AMOUNT_MISMATCH"
        | "RECONCILIATION_REQUIRED";
      message: string;
      reconciliationId?: number | null;
      issueType?: string;
    };

/**
 * Single authoritative capture engine shared by both CLIENT_VERIFY and WEBHOOK paths.
 * Canonical lock order: Orders -> Payments -> PaymentTransactions -> Refunds/PaymentReconciliations.
 */
export async function captureVerifiedGatewayPaymentTx(
  tx: sql.Transaction,
  params: {
    source: "CLIENT_VERIFY" | "WEBHOOK";
    paymentId?: number;
    customerProfileId?: number;
    actorUserId?: number | null;
    razorpayOrderId: string;
    razorpayPaymentId: string;
    gatewayMethod?: string | null;
    gatewayAmountPaise?: number;
    gatewayCurrency?: string;
    remarks?: string;
  },
): Promise<CapturePaymentOutcome> {
  // Locate the Payment + Order via either PaymentId or GatewayOrderId, locking Orders FIRST -> Payments
  const targetLookup = await new sql.Request(tx)
    .input("PayId", sql.BigInt, params.paymentId ?? null)
    .input("GwOrdId", sql.VarChar(100), params.razorpayOrderId).query<{
    OrderId: number;
    PaymentId: number;
  }>(`
      SELECT TOP 1 p.OrderId, p.PaymentId
      FROM dbo.Payments p
      LEFT JOIN dbo.PaymentTransactions pt ON pt.PaymentId = p.PaymentId
      WHERE (@PayId IS NOT NULL AND p.PaymentId = @PayId)
         OR (@PayId IS NULL AND pt.GatewayOrderId = @GwOrdId)
    `);

  const located = targetLookup.recordset[0];
  if (!located) {
    if (params.source === "WEBHOOK") {
      await recordPaymentReconciliationTx(tx, {
        issueType: "UNKNOWN_GATEWAY_REFERENCE",
        gatewayOrderId: params.razorpayOrderId,
        gatewayPaymentId: params.razorpayPaymentId,
        gatewayAmount:
          params.gatewayAmountPaise !== undefined ? params.gatewayAmountPaise / 100 : null,
        recommendedAction:
          "Locate Razorpay order/payment manually in Razorpay dashboard and correlate or refund if unmapped.",
        notes: "Webhook payment.captured referenced unknown GatewayOrderId.",
      });
    }
    return { ok: false, code: "NOT_FOUND", message: "Payment record not found." };
  }

  // Canonical lock step 1: lock Orders BEFORE Payments/PaymentTransactions
  const rowRes = await new sql.Request(tx)
    .input("OrderId", sql.BigInt, located.OrderId)
    .input("PayId", sql.BigInt, located.PaymentId)
    .input("CustId", sql.BigInt, params.customerProfileId ?? null).query<{
    PaymentId: number;
    OrderId: number;
    OrderNumber: string;
    OrderChannel: string;
    OrderStatus: string;
    CancelledByRole: string | null;
    OrderTotalAmount: number;
    OrderPaidAmount: number;
    ExpectedAmount: number;
    PaymentStatus: string;
    CustomerUserId: number;
  }>(`
      SELECT TOP 1
        p.PaymentId, o.OrderId, o.OrderNumber, o.OrderChannel, o.Status AS OrderStatus,
        o.CancelledByRole, o.TotalAmount AS OrderTotalAmount, o.PaidAmount AS OrderPaidAmount,
        p.ExpectedAmount, p.Status AS PaymentStatus, cp.UserId AS CustomerUserId
      FROM dbo.Orders o WITH (UPDLOCK, HOLDLOCK)
      INNER JOIN dbo.CustomerProfiles cp ON cp.CustomerProfileId = o.CustomerProfileId
      INNER JOIN dbo.Payments p WITH (UPDLOCK, HOLDLOCK) ON p.OrderId = o.OrderId AND p.PaymentId = @PayId
      WHERE o.OrderId = @OrderId
        AND (@CustId IS NULL OR o.CustomerProfileId = @CustId)
    `);

  const p = rowRes.recordset[0];
  if (!p) {
    return { ok: false, code: "NOT_FOUND", message: "Payment record not found." };
  }

  // Verify this PaymentId actually owns this GatewayOrderId
  const txMatch = await new sql.Request(tx)
    .input("PayId", sql.BigInt, p.PaymentId)
    .input("GwOrderId", sql.VarChar(100), params.razorpayOrderId)
    .query<{
      PaymentTransactionId: number;
      Status: string;
      GatewayPaymentId: string | null;
    }>(
      "SELECT TOP 1 PaymentTransactionId, Status, GatewayPaymentId FROM dbo.PaymentTransactions WITH (UPDLOCK, HOLDLOCK) WHERE PaymentId = @PayId AND GatewayOrderId = @GwOrderId",
    );
  if (!txMatch.recordset[0]) {
    return {
      ok: false,
      code: "ORDER_MISMATCH",
      message: "Razorpay order does not match this payment record.",
    };
  }

  // Prevent using the same GatewayPaymentId on two different Payment rows
  const dupGateway = await new sql.Request(tx)
    .input("GwPayId", sql.VarChar(100), params.razorpayPaymentId)
    .query<{ PaymentId: number }>(
      "SELECT TOP 1 PaymentId FROM dbo.PaymentTransactions WITH (UPDLOCK, HOLDLOCK) WHERE GatewayPaymentId = @GwPayId AND Status = 'CAPTURED'",
    );
  if (dupGateway.recordset[0]) {
    if (dupGateway.recordset[0].PaymentId !== p.PaymentId) {
      return {
        ok: false,
        code: "GATEWAY_PAYMENT_REUSED",
        message: "This gateway payment is already bound to another payment record.",
      };
    }
    return {
      ok: true,
      alreadyCaptured: true,
      orderId: p.OrderId,
      orderNumber: p.OrderNumber,
      paymentId: p.PaymentId,
      customerUserId: p.CustomerUserId,
    };
  }

  if (p.PaymentStatus === "CAPTURED") {
    return {
      ok: true,
      alreadyCaptured: true,
      orderId: p.OrderId,
      orderNumber: p.OrderNumber,
      paymentId: p.PaymentId,
      customerUserId: p.CustomerUserId,
    };
  }
  if (p.PaymentStatus === "REFUNDED" || p.PaymentStatus === "PARTIALLY_REFUNDED") {
    return {
      ok: false,
      code: "PAYMENT_ALREADY_REFUNDED",
      message: "Cannot capture a payment that has already been refunded.",
    };
  }

  const expectedPaise = parseInrToPaise(p.ExpectedAmount);
  const expectedPaiseInt = paiseToRazorpayInt(expectedPaise);
  if (params.gatewayAmountPaise !== undefined || params.gatewayCurrency !== undefined) {
    if (params.gatewayCurrency !== "INR" || params.gatewayAmountPaise !== expectedPaiseInt) {
      const recId = await recordPaymentReconciliationTx(tx, {
        issueType: "AMOUNT_MISMATCH",
        orderId: p.OrderId,
        paymentId: p.PaymentId,
        gatewayOrderId: params.razorpayOrderId,
        gatewayPaymentId: params.razorpayPaymentId,
        expectedAmount: p.ExpectedAmount,
        gatewayAmount:
          params.gatewayAmountPaise !== undefined ? params.gatewayAmountPaise / 100 : null,
        internalAmount: p.OrderPaidAmount,
        recommendedAction:
          "Inspect Razorpay payment amount/currency mismatch and issue refund if customer was mischarged.",
        notes: `Expected ${expectedPaiseInt} paise INR, received ${params.gatewayAmountPaise ?? "null"} ${params.gatewayCurrency ?? "unknown"}.`,
      });
      return {
        ok: false,
        code: "AMOUNT_MISMATCH",
        message: "Captured gateway amount or currency does not match payment record.",
        reconciliationId: recId,
        issueType: "AMOUNT_MISMATCH",
      };
    }
  }

  const totalPaise = parseInrToPaise(p.OrderTotalAmount);
  const paidPaise = parseInrToPaise(p.OrderPaidAmount);
  const wouldExceedTotal = paidPaise + expectedPaise > totalPaise;
  const nonPayable = NON_PAYABLE_ORDER_STATUSES.has(p.OrderStatus);

  // Check if order reservation expired/cancelled OR payment exceeds TotalAmount:
  // Never silently lose gateway proof AND never breach CK_Ord_PaidMax (PaidAmount <= TotalAmount)!
  if (nonPayable || wouldExceedTotal) {
    const expCheck = await new sql.Request(tx)
      .input("OrderId", sql.BigInt, p.OrderId)
      .query<{ Cnt: number }>(
        "SELECT COUNT(*) AS Cnt FROM dbo.MaterialReservations WHERE OrderId = @OrderId AND Status = 'EXPIRED'",
      );
    const wasExpired = (expCheck.recordset[0]?.Cnt ?? 0) > 0;

    const issueType = wouldExceedTotal
      ? "DUPLICATE_OR_EXCESS_CAPTURE"
      : wasExpired
        ? "LATE_CAPTURE_AFTER_EXPIRY"
        : "LATE_CAPTURE_AFTER_CANCEL";

    const reasonCode =
      issueType === "DUPLICATE_OR_EXCESS_CAPTURE" ? "DUPLICATE_CAPTURE" : "BOUTIQUE_CANCELLATION";

    // Record authoritative gateway payment proof on PaymentTransactions + Payments
    await new sql.Request(tx)
      .input("PayId", sql.BigInt, p.PaymentId)
      .input("GwOrderId", sql.VarChar(100), params.razorpayOrderId)
      .input("GwPayId", sql.VarChar(100), params.razorpayPaymentId)
      .input("Method", sql.VarChar(40), params.gatewayMethod ?? "upi")
      .input("Amt", sql.Decimal(12, 2), p.ExpectedAmount).query(`
        UPDATE dbo.PaymentTransactions
        SET GatewayPaymentId = @GwPayId,
            Method = COALESCE(@Method, Method),
            SignatureVerified = 1,
            Status = 'CAPTURED'
        WHERE PaymentId = @PayId AND GatewayOrderId = @GwOrderId;
        UPDATE dbo.Payments
        SET PaidAmount = @Amt, Status = 'CAPTURED', UpdatedAtUtc = SYSUTCDATETIME()
        WHERE PaymentId = @PayId;
      `);

    // Create a PENDING_APPROVAL refund request automatically so funds can be cleanly returned
    const actorForFk = params.actorUserId ?? p.CustomerUserId;
    const insRef = await new sql.Request(tx)
      .input("PayId", sql.BigInt, p.PaymentId)
      .input("OrderId", sql.BigInt, p.OrderId)
      .input("ReqUserId", sql.BigInt, actorForFk)
      .input("Amt", sql.Decimal(12, 2), p.ExpectedAmount)
      .input("ReasonCode", sql.VarChar(40), reasonCode)
      .input(
        "Notes",
        sql.NVarChar(1000),
        `Auto-flagged ${issueType}: gateway captured INR ${p.ExpectedAmount} for order in status ${p.OrderStatus}`,
      ).query<{ RefundId: number }>(`
        INSERT INTO dbo.Refunds (PaymentId, OrderId, RequestedByUserId, RefundAmount, ReasonCode, ReasonNotes, Status)
        OUTPUT INSERTED.RefundId
        VALUES (@PayId, @OrderId, @ReqUserId, @Amt, @ReasonCode, @Notes, 'PENDING_APPROVAL')
      `);
    const refundId = insRef.recordset[0]!.RefundId;

    const recId = await recordPaymentReconciliationTx(tx, {
      issueType,
      orderId: p.OrderId,
      paymentId: p.PaymentId,
      refundId,
      gatewayOrderId: params.razorpayOrderId,
      gatewayPaymentId: params.razorpayPaymentId,
      expectedAmount: p.ExpectedAmount,
      gatewayAmount: p.ExpectedAmount,
      internalAmount: p.OrderPaidAmount,
      recommendedAction:
        issueType === "DUPLICATE_OR_EXCESS_CAPTURE"
          ? "Approve automatic DUPLICATE_CAPTURE refund (#" +
            refundId +
            ") or inspect order balance."
          : "Order stock was already released/cancelled. Review availability or approve automatic refund (#" +
            refundId +
            ").",
      notes: `Source: ${params.source}; OrderStatus: ${p.OrderStatus}; OrderPaid: ${p.OrderPaidAmount}; Total: ${p.OrderTotalAmount}`,
    });

    // Ensure order cannot be accidentally fulfilled without admin review
    if (
      ["CANCELLATION_REQUESTED", "AWAITING_ADVANCE", "PAYMENT_VERIFICATION"].includes(p.OrderStatus)
    ) {
      await new sql.Request(tx)
        .input("OrderId", sql.BigInt, p.OrderId)
        .input("FromStatus", sql.VarChar(35), p.OrderStatus)
        .input("UserId", sql.BigInt, actorForFk)
        .input(
          "Remarks",
          sql.NVarChar(500),
          `Payment captured under ${issueType}; held for refund/reconciliation`,
        ).query(`
          UPDATE dbo.Orders SET Status = 'ON_HOLD', UpdatedAtUtc = SYSUTCDATETIME() WHERE OrderId = @OrderId;
          INSERT INTO dbo.OrderStatusHistory (OrderId, FromStatus, ToStatus, ChangedByUserId, Remarks)
          VALUES (@OrderId, @FromStatus, 'ON_HOLD', @UserId, @Remarks);
        `);
    }

    incrementMetric("payments.reconciliation_flagged");
    return {
      ok: false,
      code: "RECONCILIATION_REQUIRED",
      issueType,
      reconciliationId: recId,
      message:
        "Payment was captured after reservation expiry/cancellation or exceeded order balance. A refund/reconciliation review has been created automatically.",
    };
  }

  // Healthy capture path
  await new sql.Request(tx)
    .input("PayId", sql.BigInt, p.PaymentId)
    .input("GwOrderId", sql.VarChar(100), params.razorpayOrderId)
    .input("GwPayId", sql.VarChar(100), params.razorpayPaymentId)
    .input("Method", sql.VarChar(40), params.gatewayMethod ?? "upi")
    .input("Amt", sql.Decimal(12, 2), p.ExpectedAmount).query(`
      UPDATE dbo.PaymentTransactions
      SET GatewayPaymentId = @GwPayId,
          Method = COALESCE(@Method, Method),
          SignatureVerified = 1,
          Status = 'CAPTURED'
      WHERE PaymentId = @PayId AND GatewayOrderId = @GwOrderId;
      UPDATE dbo.Payments
      SET PaidAmount = @Amt, Status = 'CAPTURED', UpdatedAtUtc = SYSUTCDATETIME()
      WHERE PaymentId = @PayId;
    `);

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
    const actorForFk = params.actorUserId ?? p.CustomerUserId;
    await new sql.Request(tx)
      .input("OrderId", sql.BigInt, p.OrderId)
      .input("FromStatus", sql.VarChar(35), p.OrderStatus)
      .input("ToStatus", sql.VarChar(35), nextStatus)
      .input("UserId", sql.BigInt, actorForFk)
      .input(
        "Remarks",
        sql.NVarChar(500),
        params.remarks ??
          (params.source === "WEBHOOK"
            ? "Payment reconciled via Razorpay webhook"
            : "Payment verified via Razorpay HMAC signature"),
      ).query(`
        INSERT INTO dbo.OrderStatusHistory (OrderId, FromStatus, ToStatus, ChangedByUserId, Remarks)
        VALUES (@OrderId, @FromStatus, @ToStatus, @UserId, @Remarks)
      `);
  }

  incrementMetric("payments.captured");
  return {
    ok: true,
    alreadyCaptured: false,
    orderId: p.OrderId,
    orderNumber: p.OrderNumber,
    paymentId: p.PaymentId,
    customerUserId: p.CustomerUserId,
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
    incrementMetric("payments.verification_failed");
    return {
      ok: false as const,
      code: "INVALID_SIGNATURE",
      message: "Payment signature verification failed.",
    };
  }

  return withTransaction(
    async (tx) =>
      captureVerifiedGatewayPaymentTx(tx, {
        source: "CLIENT_VERIFY",
        paymentId: params.paymentId,
        customerProfileId: params.customerProfileId,
        actorUserId: params.actorUserId,
        razorpayOrderId: params.razorpayOrderId,
        razorpayPaymentId: params.razorpayPaymentId,
      }),
    { isolation: "SERIALIZABLE", operationName: "verify_capture_payment" },
  );
}

/**
 * Shared atomic refund finalizer used by Admin refund execution/reconciliation AND Razorpay refund webhooks.
 * Guarantees idempotent subtraction from Orders.PaidAmount and proper partial vs full status accounting.
 */
export async function finalizeRefundSettlementTx(
  tx: sql.Transaction,
  params: {
    refundId?: number | null;
    gatewayRefundId?: string | null;
    targetStatus: "REFUNDED" | "FAILED" | "APPROVED";
    actorUserId?: number | null;
    remarks?: string | null;
    expectedClaimUpdatedAtUtc?: Date | null;
  },
): Promise<{
  found: boolean;
  alreadyFinalized: boolean;
  staleClaim?: boolean;
  contradictionDetected?: boolean;
  reconciliationId?: number | null;
  refundId?: number;
  orderId?: number;
  status?: string;
  fullOrderRefunded?: boolean;
}> {
  // Identify target refund first
  const findRes = await new sql.Request(tx)
    .input("RefId", sql.BigInt, params.refundId ?? null)
    .input("GwRefId", sql.VarChar(100), params.gatewayRefundId ?? null).query<{
    RefundId: number;
    OrderId: number;
  }>(`
      SELECT TOP 1 RefundId, OrderId
      FROM dbo.Refunds
      WHERE (@RefId IS NOT NULL AND RefundId = @RefId)
         OR (@RefId IS NULL AND GatewayRefundId = @GwRefId)
    `);

  const target = findRes.recordset[0];
  if (!target) {
    return { found: false, alreadyFinalized: false };
  }

  // Canonical lock order: Orders -> Payments -> Refunds
  const lockedRes = await new sql.Request(tx)
    .input("OrderId", sql.BigInt, target.OrderId)
    .input("RefId", sql.BigInt, target.RefundId).query<{
    RefundId: number;
    PaymentId: number;
    OrderId: number;
    RefundAmount: number;
    ReasonCode: string;
    RefundStatus: string;
    RefundGatewayId: string | null;
    RefundUpdatedAtUtc: Date;
    PaymentPaidAmount: number;
    OrderStatus: string;
    OrderPaidAmount: number;
    CouponId: number | null;
    CustomerUserId: number;
  }>(`
      SELECT TOP 1
        r.RefundId, r.PaymentId, r.OrderId, r.RefundAmount, r.ReasonCode, r.Status AS RefundStatus,
        r.GatewayRefundId AS RefundGatewayId, r.UpdatedAtUtc AS RefundUpdatedAtUtc,
        p.PaidAmount AS PaymentPaidAmount,
        o.Status AS OrderStatus, o.PaidAmount AS OrderPaidAmount, o.CouponId,
        cp.UserId AS CustomerUserId
      FROM dbo.Orders o WITH (UPDLOCK, HOLDLOCK)
      INNER JOIN dbo.CustomerProfiles cp ON cp.CustomerProfileId = o.CustomerProfileId
      INNER JOIN dbo.Payments p WITH (UPDLOCK, HOLDLOCK) ON p.OrderId = o.OrderId
      INNER JOIN dbo.Refunds r WITH (UPDLOCK, HOLDLOCK) ON r.PaymentId = p.PaymentId AND r.RefundId = @RefId
      WHERE o.OrderId = @OrderId
    `);

  const row = lockedRes.recordset[0];
  if (!row) {
    return { found: false, alreadyFinalized: false };
  }

  // Stale worker fence: refuse to overwrite if another worker reclaimed or finalized the lease
  if (params.expectedClaimUpdatedAtUtc) {
    const claimedMs = params.expectedClaimUpdatedAtUtc.getTime();
    const currentMs = new Date(row.RefundUpdatedAtUtc).getTime();
    if (row.RefundStatus !== "PROCESSING" || Math.abs(currentMs - claimedMs) > 2) {
      incrementMetric("refunds.stale_claim_blocked");
      return {
        found: true,
        alreadyFinalized: false,
        staleClaim: true,
        refundId: row.RefundId,
        orderId: row.OrderId,
        status: row.RefundStatus,
        fullOrderRefunded: row.OrderStatus === "REFUNDED",
      };
    }
  }

  // Contradictory gateway refund.failed arriving AFTER refund was already marked REFUNDED:
  // Never discard silently and never auto-reverse settled financials without admin review.
  if (row.RefundStatus === "REFUNDED" && params.targetStatus === "FAILED") {
    const gwRef = params.gatewayRefundId ?? row.RefundGatewayId ?? null;
    const existingRec = await new sql.Request(tx)
      .input("RefId", sql.BigInt, row.RefundId)
      .input("GwRef", sql.VarChar(100), gwRef).query<{ ReconciliationId: number }>(`
        SELECT TOP 1 ReconciliationId
        FROM dbo.PaymentReconciliations WITH (UPDLOCK, HOLDLOCK)
        WHERE IssueType = 'OTHER'
          AND ((@GwRef IS NOT NULL AND GatewayRefundId = @GwRef) OR (@GwRef IS NULL AND RefundId = @RefId))
      `);

    const rawRecId = existingRec.recordset[0]?.ReconciliationId;
    let reconciliationId: number | null =
      rawRecId !== undefined && rawRecId !== null ? Number(rawRecId) : null;
    const isNewContradiction = reconciliationId === null;
    if (isNewContradiction) {
      reconciliationId = await recordPaymentReconciliationTx(tx, {
        issueType: "OTHER",
        orderId: row.OrderId,
        paymentId: row.PaymentId,
        refundId: row.RefundId,
        gatewayRefundId: gwRef,
        expectedAmount: row.RefundAmount,
        internalAmount: row.RefundAmount,
        recommendedAction:
          "Gateway emitted refund.failed after local REFUNDED settlement. Verify payout on Razorpay and resolve/reissue manually.",
        notes:
          params.remarks ??
          `Contradictory refund.failed arrived for REFUNDED row #${row.RefundId} (gw=${gwRef ?? "none"}).`,
      });

      const actorForFk = params.actorUserId ?? row.CustomerUserId;
      await new sql.Request(tx)
        .input("OrderId", sql.BigInt, row.OrderId)
        .input("FromStatus", sql.VarChar(35), row.OrderStatus)
        .input("UserId", sql.BigInt, actorForFk)
        .input(
          "Remarks",
          sql.NVarChar(500),
          `Contradictory gateway refund.failed for settled Refund #${row.RefundId}; flagged reconciliation #${reconciliationId ?? "new"}`,
        ).query(`
          INSERT INTO dbo.OrderStatusHistory (OrderId, FromStatus, ToStatus, ChangedByUserId, Remarks)
          VALUES (@OrderId, @FromStatus, @FromStatus, @UserId, @Remarks)
        `);
    }

    incrementMetric("refunds.contradictory_failure");
    return {
      found: true,
      alreadyFinalized: false,
      contradictionDetected: true,
      reconciliationId,
      refundId: row.RefundId,
      orderId: row.OrderId,
      status: row.RefundStatus,
      fullOrderRefunded: row.OrderStatus === "REFUNDED",
    };
  }

  if (row.RefundStatus === "REFUNDED" || row.RefundStatus === "REJECTED") {
    return {
      found: true,
      alreadyFinalized: true,
      refundId: row.RefundId,
      orderId: row.OrderId,
      status: row.RefundStatus,
      fullOrderRefunded: row.OrderStatus === "REFUNDED",
    };
  }

  if (params.targetStatus === "FAILED") {
    await new sql.Request(tx)
      .input("RefId", sql.BigInt, row.RefundId)
      .input("GwRefId", sql.VarChar(100), params.gatewayRefundId ?? null).query(`
        UPDATE dbo.Refunds
        SET Status = 'FAILED',
            GatewayRefundId = COALESCE(@GwRefId, GatewayRefundId),
            UpdatedAtUtc = SYSUTCDATETIME()
        WHERE RefundId = @RefId;
      `);
    incrementMetric("refunds.failed");
    return {
      found: true,
      alreadyFinalized: false,
      refundId: row.RefundId,
      orderId: row.OrderId,
      status: "FAILED",
      fullOrderRefunded: false,
    };
  }

  if (params.targetStatus === "APPROVED") {
    await new sql.Request(tx)
      .input("RefId", sql.BigInt, row.RefundId)
      .query(
        "UPDATE dbo.Refunds SET Status = 'APPROVED', UpdatedAtUtc = SYSUTCDATETIME() WHERE RefundId = @RefId",
      );
    return {
      found: true,
      alreadyFinalized: false,
      refundId: row.RefundId,
      orderId: row.OrderId,
      status: "APPROVED",
      fullOrderRefunded: false,
    };
  }

  // Finalize 'REFUNDED' idempotently
  const priorPayRefunds = await new sql.Request(tx)
    .input("PayId", sql.BigInt, row.PaymentId)
    .input("RefId", sql.BigInt, row.RefundId).query<{ TotalRefunded: number }>(`
      SELECT COALESCE(SUM(RefundAmount), 0) AS TotalRefunded
      FROM dbo.Refunds WITH (UPDLOCK, HOLDLOCK)
      WHERE PaymentId = @PayId AND RefundId <> @RefId AND Status = 'REFUNDED'
    `);

  const alreadyRefundedPayPaise = parseInrToPaise(priorPayRefunds.recordset[0]?.TotalRefunded ?? 0);
  const thisRefundPaise = parseInrToPaise(row.RefundAmount);
  const payPaidPaise = parseInrToPaise(row.PaymentPaidAmount);
  const orderPaidPaise = parseInrToPaise(row.OrderPaidAmount);

  const isFullPaymentRefund = alreadyRefundedPayPaise + thisRefundPaise >= payPaidPaise;
  const nextPayStatus = isFullPaymentRefund ? "REFUNDED" : "PARTIALLY_REFUNDED";
  const nextOrderPaidPaise =
    orderPaidPaise >= thisRefundPaise ? orderPaidPaise - thisRefundPaise : 0n;

  // Transition Order -> 'REFUNDED' only when net paid reaches 0 OR when cancelling an existing refund-pending/cancelled order
  const isCancellationRefund =
    row.ReasonCode === "BOUTIQUE_CANCELLATION" ||
    row.OrderStatus === "CANCELLED" ||
    row.OrderStatus === "CANCELLATION_REQUESTED" ||
    row.OrderStatus === "REFUND_PENDING";
  const isFullOrderRefund = isCancellationRefund && nextOrderPaidPaise === 0n;

  await new sql.Request(tx)
    .input("RefId", sql.BigInt, row.RefundId)
    .input("GwRefId", sql.VarChar(100), params.gatewayRefundId ?? null)
    .input("PayId", sql.BigInt, row.PaymentId)
    .input("PayStatus", sql.VarChar(25), nextPayStatus)
    .input("OrderId", sql.BigInt, row.OrderId)
    .input("NextOrderPaid", sql.Decimal(12, 2), paiseToSqlNumber(nextOrderPaidPaise))
    .input("IsFullOrder", sql.Bit, isFullOrderRefund ? 1 : 0).query(`
      UPDATE dbo.Refunds
      SET Status = 'REFUNDED',
          GatewayRefundId = COALESCE(@GwRefId, GatewayRefundId),
          UpdatedAtUtc = SYSUTCDATETIME()
      WHERE RefundId = @RefId;

      UPDATE dbo.Payments
      SET Status = @PayStatus, UpdatedAtUtc = SYSUTCDATETIME()
      WHERE PaymentId = @PayId;

      UPDATE dbo.Orders
      SET PaidAmount = @NextOrderPaid,
          Status = CASE WHEN @IsFullOrder = 1 THEN 'REFUNDED' ELSE Status END,
          UpdatedAtUtc = SYSUTCDATETIME()
      WHERE OrderId = @OrderId;
    `);

  if (isFullOrderRefund) {
    const actorForFk = params.actorUserId ?? row.CustomerUserId;

    if (row.CouponId && row.OrderStatus !== "CANCELLED" && row.OrderStatus !== "REFUNDED") {
      await new sql.Request(tx)
        .input("CouponId", sql.Int, row.CouponId)
        .query(
          "UPDATE dbo.Coupons SET UsedCount = CASE WHEN UsedCount > 0 THEN UsedCount - 1 ELSE 0 END WHERE CouponId = @CouponId",
        );
    }

    await new sql.Request(tx)
      .input("OrderId", sql.BigInt, row.OrderId)
      .input("PerformedByUserId", sql.BigInt, actorForFk)
      .input(
        "ReleaseReason",
        sql.NVarChar(300),
        "Order refunded in full; releasing unconsumed reservations",
      )
      .execute("dbo.sp_ReleaseInventoryForOrder");

    if (row.OrderStatus !== "REFUNDED") {
      await new sql.Request(tx)
        .input("OrderId", sql.BigInt, row.OrderId)
        .input("FromStatus", sql.VarChar(35), row.OrderStatus)
        .input("UserId", sql.BigInt, actorForFk)
        .input("Remarks", sql.NVarChar(500), params.remarks ?? "Full refund completed").query(`
          INSERT INTO dbo.OrderStatusHistory (OrderId, FromStatus, ToStatus, ChangedByUserId, Remarks)
          VALUES (@OrderId, @FromStatus, 'REFUNDED', @UserId, @Remarks)
        `);
    }
  }

  // Mark any linked open reconciliation items resolved
  await new sql.Request(tx)
    .input("RefId", sql.BigInt, row.RefundId)
    .input("PayId", sql.BigInt, row.PaymentId).query(`
      IF OBJECT_ID(N'dbo.PaymentReconciliations', N'U') IS NOT NULL
      BEGIN
        UPDATE dbo.PaymentReconciliations
        SET Status = 'RESOLVED_REFUNDED', UpdatedAtUtc = SYSUTCDATETIME(), ResolvedAtUtc = SYSUTCDATETIME()
        WHERE (RefundId = @RefId OR PaymentId = @PayId) AND Status IN ('OPEN', 'UNDER_REVIEW');
      END
    `);

  incrementMetric("refunds.completed");
  return {
    found: true,
    alreadyFinalized: false,
    refundId: row.RefundId,
    orderId: row.OrderId,
    status: "REFUNDED",
    fullOrderRefunded: isFullOrderRefund,
  };
}

export type RefundReconcileResult =
  | {
      ok: true;
      status: string;
      alreadyFinalized?: boolean;
      gatewayFound?: boolean;
      gatewayStatus?: string;
      gatewayRefundId?: string | null;
      fullOrderRefunded?: boolean;
      message?: string;
    }
  | {
      ok: false;
      code: string;
      status: number;
      message: string;
      retryAfterSeconds?: number;
      reconciliationId?: number | null;
    };

/**
 * Atomic, fail-closed refund sync and retry orchestrator (Phase 2.1).
 * 1. For RETRY_GATEWAY: acquires an exclusive leased PROCESSING claim under canonical DB locks (Orders -> Payments -> Refunds).
 * 2. Outside DB locks: queries Razorpay; fails CLOSED on any lookup error (never proceeds to createRazorpayRefund blindly).
 * 3. Only when Razorpay confirms no refund exists does RETRY_GATEWAY call createRazorpayRefund.
 * 4. Fences final settlement against ClaimedAtUtc so stale crashed/slow workers cannot overwrite newer state.
 */
export async function executeRefundReconciliationWorkflow(params: {
  refundId: number;
  action: "SYNC_GATEWAY" | "RETRY_GATEWAY";
  actorUserId: number;
  staffProfileId: number | null;
  notes?: string | null;
  leaseSeconds?: number;
}): Promise<RefundReconcileResult> {
  const leaseSeconds = Math.max(5, Math.min(600, params.leaseSeconds ?? 120));
  const correlationId = getCorrelationId() ?? null;

  // Step 1: Lock Orders -> Payments -> Refunds and optionally acquire exclusive retry lease
  const claimStep = await withTransaction(
    async (tx) => {
      const findRes = await new sql.Request(tx)
        .input("RefId", sql.BigInt, params.refundId)
        .query<{ OrderId: number }>(
          "SELECT TOP 1 OrderId FROM dbo.Refunds WHERE RefundId = @RefId",
        );
      const targetOrderId = findRes.recordset[0]?.OrderId;
      if (!targetOrderId) {
        return {
          kind: "ERROR" as const,
          code: "NOT_FOUND",
          httpStatus: 404,
          message: "Refund request not found.",
        };
      }

      const lockedRes = await new sql.Request(tx)
        .input("OrderId", sql.BigInt, targetOrderId)
        .input("RefId", sql.BigInt, params.refundId).query<{
        RefundId: number;
        PaymentId: number;
        OrderId: number;
        RefundAmount: number;
        Status: string;
        UpdatedAtUtc: Date;
        Gateway: string;
        GatewayRefundId: string | null;
        GatewayPaymentId: string | null;
        PaymentPaidAmount: number;
      }>(`
          SELECT TOP 1
            r.RefundId, r.PaymentId, r.OrderId, r.RefundAmount, r.Status, r.UpdatedAtUtc,
            p.Gateway, r.GatewayRefundId, pt.GatewayPaymentId, p.PaidAmount AS PaymentPaidAmount
          FROM dbo.Orders o WITH (UPDLOCK, HOLDLOCK)
          INNER JOIN dbo.Payments p WITH (UPDLOCK, HOLDLOCK) ON p.OrderId = o.OrderId
          INNER JOIN dbo.Refunds r WITH (UPDLOCK, HOLDLOCK) ON r.PaymentId = p.PaymentId AND r.RefundId = @RefId
          LEFT JOIN dbo.PaymentTransactions pt WITH (UPDLOCK, HOLDLOCK) ON pt.PaymentId = p.PaymentId AND pt.Status = 'CAPTURED'
          WHERE o.OrderId = @OrderId
        `);

      const ref = lockedRes.recordset[0];
      if (!ref) {
        return {
          kind: "ERROR" as const,
          code: "NOT_FOUND",
          httpStatus: 404,
          message: "Refund request not found.",
        };
      }

      if (ref.Status === "REFUNDED" || ref.Status === "REJECTED") {
        return {
          kind: "DONE" as const,
          result: {
            ok: true as const,
            status: ref.Status,
            alreadyFinalized: true,
            gatewayRefundId: ref.GatewayRefundId,
          },
        };
      }

      if (!["PROCESSING", "APPROVED", "FAILED"].includes(ref.Status)) {
        return {
          kind: "ERROR" as const,
          code: "INVALID_STATE",
          httpStatus: 409,
          message: `Refund in status ${ref.Status} cannot be reconciled here.`,
        };
      }

      if (ref.Gateway === "IN_STORE") {
        if (params.action === "RETRY_GATEWAY") {
          const settled = await finalizeRefundSettlementTx(tx, {
            refundId: ref.RefundId,
            targetStatus: "REFUNDED",
            actorUserId: params.actorUserId,
            remarks: params.notes ?? "In-store refund reconciled",
          });
          return {
            kind: "DONE" as const,
            result: {
              ok: true as const,
              status: settled.status ?? "REFUNDED",
              alreadyFinalized: settled.alreadyFinalized,
              fullOrderRefunded: settled.fullOrderRefunded,
            },
          };
        }
        return {
          kind: "ERROR" as const,
          code: "GATEWAY_UNCONFIGURED",
          httpStatus: 503,
          message: "Razorpay gateway credentials are not configured.",
        };
      }

      if (!isRazorpayConfigured()) {
        return {
          kind: "ERROR" as const,
          code: "GATEWAY_UNCONFIGURED",
          httpStatus: 503,
          message: "Razorpay gateway credentials are not configured.",
        };
      }

      if (params.action === "SYNC_GATEWAY") {
        return {
          kind: "PROCEED" as const,
          ref,
          claimedAtUtc: null as Date | null,
          previousStatus: ref.Status,
        };
      }

      // RETRY_GATEWAY requires an exclusive, unexpired PROCESSING lease
      const ageMs = Date.now() - new Date(ref.UpdatedAtUtc).getTime();
      if (ref.Status === "PROCESSING" && ageMs < leaseSeconds * 1000) {
        incrementMetric("refunds.concurrent_retry_blocked");
        return {
          kind: "ERROR" as const,
          code: "REFUND_RETRY_IN_PROGRESS",
          httpStatus: 409,
          retryAfterSeconds: Math.max(2, Math.ceil((leaseSeconds * 1000 - ageMs) / 1000)),
          message:
            "Another administrator is currently retrying this refund. Wait before re-syncing.",
        };
      }

      const priorRes = await new sql.Request(tx)
        .input("PayId", sql.BigInt, ref.PaymentId)
        .input("RefId", sql.BigInt, ref.RefundId).query<{ TotalRefunded: number }>(`
          SELECT COALESCE(SUM(RefundAmount), 0) AS TotalRefunded
          FROM dbo.Refunds WITH (UPDLOCK, HOLDLOCK)
          WHERE PaymentId = @PayId AND RefundId <> @RefId AND Status IN ('APPROVED', 'PROCESSING', 'REFUNDED')
        `);
      const priorPaise = parseInrToPaise(priorRes.recordset[0]?.TotalRefunded ?? 0);
      const thisPaise = parseInrToPaise(ref.RefundAmount);
      const paidPaise = parseInrToPaise(ref.PaymentPaidAmount);
      if (priorPaise + thisPaise > paidPaise) {
        return {
          kind: "ERROR" as const,
          code: "REFUND_EXCEEDS_PAID",
          httpStatus: 409,
          message: "Refund amount exceeds remaining captured payment headroom.",
        };
      }

      const claimUpd = await new sql.Request(tx)
        .input("RefId", sql.BigInt, ref.RefundId)
        .input("StaffId", sql.BigInt, params.staffProfileId).query<{ UpdatedAtUtc: Date }>(`
          UPDATE dbo.Refunds
          SET Status = 'PROCESSING',
              ApprovedByStaffId = COALESCE(@StaffId, ApprovedByStaffId),
              UpdatedAtUtc = SYSUTCDATETIME()
          OUTPUT INSERTED.UpdatedAtUtc
          WHERE RefundId = @RefId
        `);

      return {
        kind: "PROCEED" as const,
        ref,
        claimedAtUtc: claimUpd.recordset[0]!.UpdatedAtUtc,
        previousStatus: ref.Status,
      };
    },
    { isolation: "SERIALIZABLE", operationName: "refund_retry_claim" },
  );

  if (claimStep.kind === "DONE") return claimStep.result;
  if (claimStep.kind === "ERROR") {
    return {
      ok: false,
      code: claimStep.code,
      status: claimStep.httpStatus,
      message: claimStep.message,
      retryAfterSeconds: claimStep.retryAfterSeconds,
    };
  }

  const { ref, claimedAtUtc, previousStatus } = claimStep;

  // Step 2: Query Razorpay OUTSIDE database locks and FAIL CLOSED on any lookup error.
  let matchedGwRefund: { id: string; status: string } | null = null;
  try {
    if (ref.GatewayRefundId) {
      const fetched = await fetchRazorpayRefund(ref.GatewayRefundId);
      matchedGwRefund = { id: fetched.id, status: fetched.status };
    }
    if ((!matchedGwRefund || matchedGwRefund.status === "failed") && ref.GatewayPaymentId) {
      const existingGwList = await fetchRazorpayPaymentRefunds(ref.GatewayPaymentId);
      const refPaise = paiseToRazorpayInt(parseInrToPaise(ref.RefundAmount));
      const matchByNote = existingGwList.find(
        (g) => g.notes?.refundId === String(ref.RefundId) && g.status !== "failed",
      );
      const matchByAmt =
        matchByNote ?? existingGwList.find((g) => g.amount === refPaise && g.status !== "failed");
      if (matchByAmt) {
        matchedGwRefund = { id: matchByAmt.id, status: matchByAmt.status };
      } else if (!matchedGwRefund) {
        const failedByNote = existingGwList.find((g) => g.notes?.refundId === String(ref.RefundId));
        if (failedByNote) {
          matchedGwRefund = { id: failedByNote.id, status: failedByNote.status };
        }
      }
    }
  } catch (lookupErr) {
    incrementMetric("refunds.gateway_lookup_failed");
    logger.error("razorpay_refund_lookup_failed", lookupErr, {
      refundId: ref.RefundId,
      action: params.action,
      correlationId,
    });

    // Restore non-PROCESSING state only if our claim stamp still owns the row; always record reconciliation.
    const recId = await withTransaction(
      async (tx) => {
        if (claimedAtUtc && previousStatus !== "PROCESSING") {
          await new sql.Request(tx)
            .input("RefId", sql.BigInt, ref.RefundId)
            .input("PrevStatus", sql.VarChar(25), previousStatus)
            .input("ClaimUtc", sql.DateTime2(3), claimedAtUtc).query(`
              UPDATE dbo.Refunds
              SET Status = @PrevStatus, UpdatedAtUtc = SYSUTCDATETIME()
              WHERE RefundId = @RefId
                AND Status = 'PROCESSING'
                AND ABS(DATEDIFF(MILLISECOND, UpdatedAtUtc, @ClaimUtc)) <= 2
            `);
        }
        return recordPaymentReconciliationTx(tx, {
          issueType: "STUCK_REFUND",
          orderId: ref.OrderId,
          paymentId: ref.PaymentId,
          refundId: ref.RefundId,
          gatewayPaymentId: ref.GatewayPaymentId,
          gatewayRefundId: ref.GatewayRefundId,
          expectedAmount: ref.RefundAmount,
          internalAmount: ref.RefundAmount,
          recommendedAction:
            "Razorpay lookup failed during refund reconciliation. Retry SYNC_GATEWAY once gateway connectivity recovers.",
          notes: `Lookup failed (action=${params.action}, correlationId=${correlationId ?? "none"}). Failed closed without creating duplicate refund.`,
        });
      },
      { isolation: "SERIALIZABLE", operationName: "refund_lookup_fail_closed" },
    );

    return {
      ok: false,
      code: "GATEWAY_LOOKUP_FAILED",
      status: 502,
      reconciliationId: recId,
      message:
        "Could not verify refund state with Razorpay. Failed safely without issuing a duplicate refund; retry SYNC_GATEWAY shortly.",
    };
  }

  // Case 1: Confirmed refund exists on Razorpay
  if (matchedGwRefund) {
    if (matchedGwRefund.status === "processed") {
      const settled = await withTransaction(
        (tx) =>
          finalizeRefundSettlementTx(tx, {
            refundId: ref.RefundId,
            gatewayRefundId: matchedGwRefund.id,
            targetStatus: "REFUNDED",
            actorUserId: params.actorUserId,
            remarks: params.notes ?? "Synced existing processed Razorpay refund",
            expectedClaimUpdatedAtUtc: claimedAtUtc,
          }),
        { isolation: "SERIALIZABLE", operationName: "refund_sync_processed" },
      );
      if (settled.staleClaim) {
        return {
          ok: false,
          code: "STALE_CLAIM_CONFLICT",
          status: 409,
          message: "Refund state changed concurrently by a newer operation. Refresh and inspect.",
        };
      }
      return {
        ok: true,
        status: settled.status ?? "REFUNDED",
        alreadyFinalized: settled.alreadyFinalized,
        fullOrderRefunded: settled.fullOrderRefunded,
        gatewayRefundId: matchedGwRefund.id,
      };
    }

    if (matchedGwRefund.status === "failed" && params.action === "SYNC_GATEWAY") {
      const settled = await withTransaction(
        (tx) =>
          finalizeRefundSettlementTx(tx, {
            refundId: ref.RefundId,
            gatewayRefundId: matchedGwRefund.id,
            targetStatus: "FAILED",
            actorUserId: params.actorUserId,
            remarks: "Razorpay reported existing refund failed during reconciliation",
            expectedClaimUpdatedAtUtc: claimedAtUtc,
          }),
        { isolation: "SERIALIZABLE", operationName: "refund_sync_failed" },
      );
      if (settled.staleClaim) {
        return {
          ok: false,
          code: "STALE_CLAIM_CONFLICT",
          status: 409,
          message: "Refund state changed concurrently by a newer operation. Refresh and inspect.",
        };
      }
      return {
        ok: true,
        status: settled.status ?? "FAILED",
        gatewayRefundId: matchedGwRefund.id,
        gatewayFound: true,
        gatewayStatus: "failed",
      };
    }

    if (matchedGwRefund.status !== "failed") {
      // Refund is still pending/created on Razorpay -> keep PROCESSING and attach GatewayRefundId safely
      await withTransaction(
        async (tx) => {
          await new sql.Request(tx)
            .input("RefId", sql.BigInt, ref.RefundId)
            .input("GwRefId", sql.VarChar(100), matchedGwRefund.id).query(`
              UPDATE dbo.Refunds
              SET Status = CASE WHEN Status IN ('APPROVED', 'FAILED', 'PROCESSING') THEN 'PROCESSING' ELSE Status END,
                  GatewayRefundId = COALESCE(GatewayRefundId, @GwRefId),
                  UpdatedAtUtc = SYSUTCDATETIME()
              WHERE RefundId = @RefId
            `);
        },
        { isolation: "SERIALIZABLE", operationName: "refund_sync_pending" },
      );

      return {
        ok: true,
        status: "PROCESSING",
        gatewayFound: true,
        gatewayStatus: matchedGwRefund.status,
        gatewayRefundId: matchedGwRefund.id,
      };
    }
  }

  // Case 2a: SYNC_GATEWAY confirmed no refund exists on Razorpay
  if (params.action === "SYNC_GATEWAY") {
    return {
      ok: true,
      status: ref.Status,
      gatewayFound: false,
      message: "No matching Razorpay refund found yet for this payment.",
    };
  }

  // Case 2b: RETRY_GATEWAY confirmed no refund exists on Razorpay & holds exclusive claim
  if (!ref.GatewayPaymentId) {
    await withTransaction(
      async (tx) => {
        await new sql.Request(tx)
          .input("RefId", sql.BigInt, ref.RefundId)
          .input("PrevStatus", sql.VarChar(25), previousStatus)
          .input("ClaimUtc", sql.DateTime2(3), claimedAtUtc).query(`
            UPDATE dbo.Refunds
            SET Status = @PrevStatus, UpdatedAtUtc = SYSUTCDATETIME()
            WHERE RefundId = @RefId
              AND Status = 'PROCESSING'
              AND ABS(DATEDIFF(MILLISECOND, UpdatedAtUtc, @ClaimUtc)) <= 2
          `);
      },
      { isolation: "SERIALIZABLE", operationName: "refund_missing_gw_payment_revert" },
    );
    return {
      ok: false,
      code: "MISSING_GATEWAY_PAYMENT",
      status: 409,
      message: "Captured Razorpay payment ID not found.",
    };
  }

  let gw: { id: string; status: string };
  try {
    gw = await createRazorpayRefund({
      gatewayPaymentId: ref.GatewayPaymentId,
      amountPaise: paiseToRazorpayInt(parseInrToPaise(ref.RefundAmount)),
      notes: { refundId: String(ref.RefundId), reason: params.notes ?? "Reconciled retry" },
    });
  } catch (createErr) {
    const classified = classifyGatewayError(createErr);

    if (!classified.isAmbiguous) {
      const settledFail = await withTransaction(
        (tx) =>
          finalizeRefundSettlementTx(tx, {
            refundId: ref.RefundId,
            targetStatus: "FAILED",
            actorUserId: params.actorUserId,
            remarks: classified.message,
            expectedClaimUpdatedAtUtc: claimedAtUtc,
          }),
        { isolation: "SERIALIZABLE", operationName: "refund_retry_clean_reject" },
      );
      if (settledFail.staleClaim) {
        return {
          ok: false,
          code: "STALE_CLAIM_CONFLICT",
          status: 409,
          message: "Refund state changed concurrently while waiting on Razorpay.",
        };
      }
      return {
        ok: false,
        code: classified.isRateLimited ? "GATEWAY_RATE_LIMITED" : "GATEWAY_REFUND_FAILED",
        status: classified.isRateLimited ? 429 : 400,
        retryAfterSeconds: classified.isRateLimited ? 5 : undefined,
        message: classified.message,
      };
    }

    // Ambiguous outcome (timeout / 5xx / network / invalid response / duplicate refund hint):
    // Keep Status = 'PROCESSING' and record STUCK_REFUND reconciliation so no duplicate refund is attempted blindly.
    const recId = await withTransaction(
      (tx) =>
        recordPaymentReconciliationTx(tx, {
          issueType: "STUCK_REFUND",
          orderId: ref.OrderId,
          paymentId: ref.PaymentId,
          refundId: ref.RefundId,
          gatewayPaymentId: ref.GatewayPaymentId,
          expectedAmount: ref.RefundAmount,
          internalAmount: ref.RefundAmount,
          recommendedAction:
            "Gateway retry timed out or returned ambiguous response. Run SYNC_GATEWAY before retrying again.",
          notes: `${classified.message} (correlationId=${correlationId ?? "none"})`,
        }),
      { isolation: "READ_COMMITTED", operationName: "refund_retry_flag_ambiguous" },
    );

    logger.error("razorpay_refund_retry_ambiguous", createErr, {
      refundId: ref.RefundId,
      correlationId,
      isDuplicateHint: classified.isDuplicateRefund,
    });

    return {
      ok: false,
      code: classified.isRateLimited ? "GATEWAY_RATE_LIMITED" : "GATEWAY_REFUND_AMBIGUOUS",
      status: classified.isRateLimited ? 429 : 504,
      retryAfterSeconds: classified.isRateLimited ? 5 : undefined,
      reconciliationId: recId,
      message: classified.isRateLimited
        ? "Razorpay rate-limited the refund retry. Wait before syncing or retrying again."
        : "Gateway timed out or returned an ambiguous error during retry. Refund remains PROCESSING and was flagged for reconciliation.",
    };
  }

  // Step 3: Settle REFUNDED only if our claim stamp is still authoritative
  const settled = await withTransaction(
    async (tx) => {
      const outcome = await finalizeRefundSettlementTx(tx, {
        refundId: ref.RefundId,
        gatewayRefundId: gw.id,
        targetStatus: "REFUNDED",
        actorUserId: params.actorUserId,
        remarks: params.notes ?? "Retried refund completed after gateway verification",
        expectedClaimUpdatedAtUtc: claimedAtUtc,
      });
      if (outcome.staleClaim) {
        await recordPaymentReconciliationTx(tx, {
          issueType: "STUCK_REFUND",
          orderId: ref.OrderId,
          paymentId: ref.PaymentId,
          refundId: ref.RefundId,
          gatewayPaymentId: ref.GatewayPaymentId,
          gatewayRefundId: gw.id,
          expectedAmount: ref.RefundAmount,
          gatewayAmount: ref.RefundAmount,
          internalAmount: ref.RefundAmount,
          recommendedAction:
            "Stale retry worker completed Razorpay refund after claim was superseded. Inspect gateway for duplicate payout.",
          notes: `Stale worker created ${gw.id} after claim timestamp changed (correlationId=${correlationId ?? "none"}).`,
        });
      }
      return outcome;
    },
    { isolation: "SERIALIZABLE", operationName: "refund_retry_complete" },
  );

  if (settled.staleClaim) {
    return {
      ok: false,
      code: "STALE_CLAIM_CONFLICT",
      status: 409,
      message:
        "Retry lease expired before completion; refused to overwrite newer refund state and flagged discrepancy.",
    };
  }

  return {
    ok: true,
    status: settled.status ?? "REFUNDED",
    alreadyFinalized: settled.alreadyFinalized,
    fullOrderRefunded: settled.fullOrderRefunded,
    gatewayRefundId: gw.id,
  };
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

    // Consume reserved inventory permanently via canonical stored procedure
    await new sql.Request(tx)
      .input("OrderId", sql.BigInt, rec.OrderId)
      .input("PerformedByUserId", sql.BigInt, params.staffUserId)
      .input("MovementType", sql.VarChar(30), "SALE_DEDUCT")
      .input("ConsumeReason", sql.NVarChar(300), "Consumed upon confirmed in-store pickup")
      .execute("dbo.sp_ConsumeInventoryForOrder");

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
