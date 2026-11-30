import crypto from "node:crypto";
import { getDbPool, sql } from "@/database/connection/pool";
import { AppDatabaseError, withTransaction } from "@/database/connection/tx";
import {
  computeAdvanceAndBalance,
  computeExclusiveGst,
  computeLineGrossPaise,
  paiseToSqlNumber,
  parseInrToPaise,
} from "@/shared/utils/money";

function generateCode(prefix: string): string {
  const year = new Date().getUTCFullYear();
  const suffix = crypto.randomInt(100000, 999999);
  return `${prefix}-${year}-${suffix}`;
}

export async function createDesignRequest(params: {
  customerProfileId: number;
  actorUserId: number;
  garmentCategory: string;
  outfitStyle?: string | null;
  occasion?: string | null;
  preferredFabric?: string | null;
  preferredColor?: string | null;
  embroideryPreference?: string | null;
  embellishmentPreference?: string | null;
  measurementProfileId?: number | null;
  budgetMin?: number | null;
  budgetMax?: number | null;
  eventDate?: string | null;
  targetCompletionDate?: string | null;
  specialInstructions?: string | null;
}) {
  return withTransaction(async (tx) => {
    if (params.measurementProfileId) {
      const measCheck = await new sql.Request(tx)
        .input("MeasId", sql.BigInt, params.measurementProfileId)
        .input("CustId", sql.BigInt, params.customerProfileId)
        .query<{ MeasurementProfileId: number }>(
          "SELECT MeasurementProfileId FROM dbo.MeasurementProfiles WHERE MeasurementProfileId = @MeasId AND CustomerProfileId = @CustId AND IsArchived = 0",
        );
      if (!measCheck.recordset[0]) {
        throw Object.assign(new AppDatabaseError("CONFLICT", "MEASUREMENT_FORBIDDEN"), {
          preserveDomainError: true,
        });
      }
    }

    const requestCode = generateCode("DR");

    const ins = await new sql.Request(tx)
      .input("RequestCode", sql.VarChar(30), requestCode)
      .input("CustomerProfileId", sql.BigInt, params.customerProfileId)
      .input("MeasurementProfileId", sql.BigInt, params.measurementProfileId ?? null)
      .input("GarmentCategory", sql.NVarChar(80), params.garmentCategory)
      .input("OutfitStyle", sql.NVarChar(100), params.outfitStyle ?? null)
      .input("Occasion", sql.NVarChar(100), params.occasion ?? null)
      .input("PreferredFabric", sql.NVarChar(150), params.preferredFabric ?? null)
      .input("PreferredColor", sql.NVarChar(100), params.preferredColor ?? null)
      .input("EmbroideryPreference", sql.NVarChar(200), params.embroideryPreference ?? null)
      .input("EmbellishmentPreference", sql.NVarChar(200), params.embellishmentPreference ?? null)
      .input("BudgetMin", sql.Decimal(12, 2), params.budgetMin ?? null)
      .input("BudgetMax", sql.Decimal(12, 2), params.budgetMax ?? null)
      .input("EventDate", sql.Date, params.eventDate ?? null)
      .input("TargetCompletionDate", sql.Date, params.targetCompletionDate ?? null)
      .input("SpecialInstructions", sql.NVarChar(2000), params.specialInstructions ?? null).query<{
      DesignRequestId: number;
    }>(`
        INSERT INTO dbo.DesignRequests (
          RequestCode, CustomerProfileId, MeasurementProfileId, GarmentCategory, OutfitStyle, Occasion,
          PreferredFabric, PreferredColor, EmbroideryPreference, EmbellishmentPreference,
          BudgetMin, BudgetMax, EventDate, TargetCompletionDate, SpecialInstructions, Status
        )
        OUTPUT INSERTED.DesignRequestId
        VALUES (
          @RequestCode, @CustomerProfileId, @MeasurementProfileId, @GarmentCategory, @OutfitStyle, @Occasion,
          @PreferredFabric, @PreferredColor, @EmbroideryPreference, @EmbellishmentPreference,
          @BudgetMin, @BudgetMax, @EventDate, @TargetCompletionDate, @SpecialInstructions, 'SUBMITTED'
        )
      `);

    const designRequestId = ins.recordset[0]!.DesignRequestId;

    await new sql.Request(tx)
      .input("DesignRequestId", sql.BigInt, designRequestId)
      .input("ActorUserId", sql.BigInt, params.actorUserId).query(`
        INSERT INTO dbo.DesignRequestHistory (DesignRequestId, FromStatus, ToStatus, ActorUserId, Note)
        VALUES (@DesignRequestId, NULL, 'SUBMITTED', @ActorUserId, N'Custom Design Studio request submitted')
      `);

    return { designRequestId, requestCode };
  });
}

export async function listCustomerDesignRequests(customerProfileId: number) {
  const pool = await getDbPool();
  const res = await pool.request().input("CustomerProfileId", sql.BigInt, customerProfileId).query<{
    DesignRequestId: number;
    RequestCode: string;
    GarmentCategory: string;
    OutfitStyle: string | null;
    Occasion: string | null;
    Status: string;
    EventDate: Date | null;
    CreatedAtUtc: Date;
    LatestQuotationId: number | null;
    LatestQuotationCode: string | null;
    LatestQuotationStatus: string | null;
    LatestTotalAmount: number | null;
    LatestAdvanceAmount: number | null;
  }>(`
      SELECT
        dr.DesignRequestId, dr.RequestCode, dr.GarmentCategory, dr.OutfitStyle, dr.Occasion,
        dr.Status, dr.EventDate, dr.CreatedAtUtc,
        q.QuotationId AS LatestQuotationId,
        q.QuotationCode AS LatestQuotationCode,
        q.Status AS LatestQuotationStatus,
        q.TotalAmount AS LatestTotalAmount,
        q.RequiredAdvanceAmount AS LatestAdvanceAmount
      FROM dbo.DesignRequests dr
      OUTER APPLY (
        SELECT TOP 1 QuotationId, QuotationCode, Status, TotalAmount, RequiredAdvanceAmount
        FROM dbo.Quotations q2
        WHERE q2.DesignRequestId = dr.DesignRequestId
        ORDER BY q2.VersionNumber DESC, q2.QuotationId DESC
      ) q
      WHERE dr.CustomerProfileId = @CustomerProfileId
      ORDER BY dr.CreatedAtUtc DESC
    `);

  return res.recordset;
}

export async function getDesignRequestDetailScoped(params: {
  designRequestId: number;
  customerProfileId?: number;
}) {
  const pool = await getDbPool();
  const drRes = await pool
    .request()
    .input("Id", sql.BigInt, params.designRequestId)
    .input("CustId", sql.BigInt, params.customerProfileId ?? null).query(`
      SELECT TOP 1
        dr.*, cp.FullName AS CustomerName
      FROM dbo.DesignRequests dr
      INNER JOIN dbo.CustomerProfiles cp ON cp.CustomerProfileId = dr.CustomerProfileId
      WHERE dr.DesignRequestId = @Id
        AND (@CustId IS NULL OR dr.CustomerProfileId = @CustId)
    `);

  const requestRow = drRes.recordset[0];
  if (!requestRow) return null;

  const attachmentsRes = await pool.request().input("Id", sql.BigInt, params.designRequestId)
    .query(`
      SELECT DesignAttachmentId, AttachmentKind, OriginalFileNameSanitized, MimeType, FileSizeBytes, CreatedAtUtc
      FROM dbo.DesignAttachments
      WHERE DesignRequestId = @Id
      ORDER BY CreatedAtUtc ASC
    `);

  const commentsRes = await pool
    .request()
    .input("Id", sql.BigInt, params.designRequestId)
    .input("IncludeInternal", sql.Bit, params.customerProfileId ? 0 : 1).query(`
      SELECT dc.DesignCommentId, dc.AuthorUserId, u.UserType, dc.Body, dc.IsInternalNote, dc.CreatedAtUtc
      FROM dbo.DesignComments dc
      INNER JOIN dbo.Users u ON u.UserId = dc.AuthorUserId
      WHERE dc.DesignRequestId = @Id
        AND (@IncludeInternal = 1 OR dc.IsInternalNote = 0)
      ORDER BY dc.CreatedAtUtc ASC
    `);

  const quotesRes = await pool.request().input("Id", sql.BigInt, params.designRequestId).query(`
      SELECT QuotationId, QuotationCode, VersionNumber, SubtotalAmount, DiscountAmount, TaxAmount, TotalAmount,
             AdvancePercentage, RequiredAdvanceAmount, EstimatedDeliveryDays, ValidUntilUtc, TermsSnapshot, Status, CreatedAtUtc
      FROM dbo.Quotations
      WHERE DesignRequestId = @Id
      ORDER BY VersionNumber DESC
    `);

  const latestQuote = quotesRes.recordset[0];
  let quoteItems: unknown[] = [];
  if (latestQuote) {
    const itemsRes = await pool
      .request()
      .input("QId", sql.BigInt, latestQuote.QuotationId)
      .query(
        "SELECT * FROM dbo.QuotationItems WHERE QuotationId = @QId ORDER BY QuotationItemId ASC",
      );
    quoteItems = itemsRes.recordset;
  }

  return {
    request: requestRow,
    attachments: attachmentsRes.recordset,
    comments: commentsRes.recordset,
    quotations: quotesRes.recordset,
    latestQuoteItems: quoteItems,
  };
}

export async function addDesignAttachmentRecord(params: {
  designRequestId: number;
  uploadedByUserId: number;
  attachmentKind: "CUSTOMER_REFERENCE" | "CUSTOMER_SKETCH" | "DESIGNER_PROPOSAL" | "FABRIC_SWATCH";
  storageProvider: string;
  storageKey: string;
  sanitizedFileName: string;
  mimeType: string;
  fileSizeBytes: number;
  sha256Checksum: string;
}) {
  const pool = await getDbPool();
  const res = await pool
    .request()
    .input("DesignRequestId", sql.BigInt, params.designRequestId)
    .input("UploadedByUserId", sql.BigInt, params.uploadedByUserId)
    .input("AttachmentKind", sql.VarChar(30), params.attachmentKind)
    .input("StorageProvider", sql.VarChar(20), params.storageProvider)
    .input("StorageKey", sql.NVarChar(500), params.storageKey)
    .input("FileName", sql.NVarChar(255), params.sanitizedFileName)
    .input("MimeType", sql.VarChar(100), params.mimeType)
    .input("FileSizeBytes", sql.BigInt, params.fileSizeBytes)
    .input("Sha256", sql.Char(64), params.sha256Checksum).query<{ DesignAttachmentId: number }>(`
      INSERT INTO dbo.DesignAttachments (
        DesignRequestId, UploadedByUserId, Visibility, AttachmentKind, StorageProvider, StorageKey,
        OriginalFileNameSanitized, MimeType, FileSizeBytes, Sha256Checksum, ScanStatus
      )
      OUTPUT INSERTED.DesignAttachmentId
      VALUES (
        @DesignRequestId, @UploadedByUserId, 'CUSTOMER_DESIGNER', @AttachmentKind, @StorageProvider, @StorageKey,
        @FileName, @MimeType, @FileSizeBytes, @Sha256, 'CLEAN'
      )
    `);
  return res.recordset[0]!.DesignAttachmentId;
}

export async function createAndSendQuotation(params: {
  designRequestId: number;
  staffProfileId: number;
  staffUserId: number;
  discountAmount: number;
  estimatedDeliveryDays: number;
  validDays: number;
  termsSnapshot: string;
  items: Array<{
    itemType: string;
    titleEn: string;
    titleHi?: string | null;
    description?: string | null;
    quantity: number;
    unit: string;
    unitPrice: number;
    taxRatePercent: number;
  }>;
}) {
  return withTransaction(async (tx) => {
    const drRes = await new sql.Request(tx)
      .input("Id", sql.BigInt, params.designRequestId)
      .query<{ CustomerProfileId: number; Status: string }>(
        "SELECT CustomerProfileId, Status FROM dbo.DesignRequests WITH (UPDLOCK, HOLDLOCK) WHERE DesignRequestId = @Id",
      );
    const dr = drRes.recordset[0];
    if (!dr) return null;
    if (["CONVERTED_TO_ORDER", "CANCELLED", "REJECTED"].includes(dr.Status)) {
      throw Object.assign(
        new AppDatabaseError(
          "CONFLICT",
          `Cannot issue quotation when request status is ${dr.Status}.`,
        ),
        { preserveDomainError: true },
      );
    }

    // Expire any previously open SENT quotation versions so customer cannot approve multiple versions (AUD-029)
    await new sql.Request(tx)
      .input("DrId", sql.BigInt, params.designRequestId)
      .query(
        "UPDATE dbo.Quotations SET Status = 'EXPIRED', UpdatedAtUtc = SYSUTCDATETIME() WHERE DesignRequestId = @DrId AND Status = 'SENT'",
      );

    const settingsRes = await new sql.Request(tx).query<{ DefaultAdvancePercent: number }>(
      "SELECT TOP 1 DefaultAdvancePercent FROM dbo.BusinessSettings WHERE SettingId = 1",
    );
    const advancePct = settingsRes.recordset[0]?.DefaultAdvancePercent ?? 15;

    const verRes = await new sql.Request(tx)
      .input("Id", sql.BigInt, params.designRequestId)
      .query<{ MaxVer: number | null }>(
        "SELECT MAX(VersionNumber) AS MaxVer FROM dbo.Quotations WHERE DesignRequestId = @Id",
      );
    const nextVersion = (verRes.recordset[0]?.MaxVer ?? 0) + 1;

    let subtotalPaise = 0n;
    let totalTaxPaise = 0n;

    const computedLines = params.items.map((item) => {
      const unitPaise = parseInrToPaise(item.unitPrice);
      const lineNet = computeLineGrossPaise(unitPaise, item.quantity);
      const gst = computeExclusiveGst(lineNet, item.taxRatePercent);
      subtotalPaise += lineNet;
      totalTaxPaise += gst.taxPaise;
      return {
        ...item,
        unitPaise,
        taxPaise: gst.taxPaise,
        lineTotalPaise: gst.totalPaise,
      };
    });

    const discountPaise = parseInrToPaise(params.discountAmount);
    const clampedDiscount = discountPaise > subtotalPaise ? subtotalPaise : discountPaise;
    const discountedNetPaise = subtotalPaise - clampedDiscount;
    // Scale tax proportionally after pre-tax discount so Subtotal - Discount + Tax == Total (AUD-014)
    const effectiveTaxPaise =
      subtotalPaise > 0n && clampedDiscount > 0n
        ? (totalTaxPaise * discountedNetPaise + subtotalPaise / 2n) / subtotalPaise
        : totalTaxPaise;
    const totalPaise = discountedNetPaise + effectiveTaxPaise;
    const { advancePaise } = computeAdvanceAndBalance(totalPaise, advancePct);

    const quotationCode = generateCode("QT");
    const validUntil = new Date(Date.now() + params.validDays * 86400 * 1000);

    const insQ = await new sql.Request(tx)
      .input("QuotationCode", sql.VarChar(30), quotationCode)
      .input("DesignRequestId", sql.BigInt, params.designRequestId)
      .input("CustomerProfileId", sql.BigInt, dr.CustomerProfileId)
      .input("PreparedByStaffId", sql.BigInt, params.staffProfileId)
      .input("VersionNumber", sql.Int, nextVersion)
      .input("Subtotal", sql.Decimal(12, 2), paiseToSqlNumber(subtotalPaise))
      .input("Discount", sql.Decimal(12, 2), paiseToSqlNumber(clampedDiscount))
      .input("Tax", sql.Decimal(12, 2), paiseToSqlNumber(effectiveTaxPaise))
      .input("Total", sql.Decimal(12, 2), paiseToSqlNumber(totalPaise))
      .input("AdvPct", sql.Decimal(5, 2), advancePct)
      .input("ReqAdv", sql.Decimal(12, 2), paiseToSqlNumber(advancePaise))
      .input("EstDays", sql.Int, params.estimatedDeliveryDays)
      .input("ValidUntil", sql.DateTime2(3), validUntil)
      .input("Terms", sql.NVarChar(2000), params.termsSnapshot).query<{ QuotationId: number }>(`
        INSERT INTO dbo.Quotations (
          QuotationCode, DesignRequestId, CustomerProfileId, PreparedByStaffId, VersionNumber,
          SubtotalAmount, DiscountAmount, TaxAmount, TotalAmount, AdvancePercentage, RequiredAdvanceAmount,
          EstimatedDeliveryDays, ValidUntilUtc, TermsSnapshot, Status
        )
        OUTPUT INSERTED.QuotationId
        VALUES (
          @QuotationCode, @DesignRequestId, @CustomerProfileId, @PreparedByStaffId, @VersionNumber,
          @Subtotal, @Discount, @Tax, @Total, @AdvPct, @ReqAdv,
          @EstDays, @ValidUntil, @Terms, 'SENT'
        )
      `);

    const quotationId = insQ.recordset[0]!.QuotationId;

    for (const line of computedLines) {
      await new sql.Request(tx)
        .input("QuotationId", sql.BigInt, quotationId)
        .input("ItemType", sql.VarChar(25), line.itemType)
        .input("TitleEn", sql.NVarChar(200), line.titleEn)
        .input("TitleHi", sql.NVarChar(200), line.titleHi ?? null)
        .input("Desc", sql.NVarChar(1000), line.description ?? null)
        .input("Qty", sql.Decimal(12, 3), line.quantity)
        .input("Unit", sql.NVarChar(20), line.unit)
        .input("UnitPrice", sql.Decimal(12, 2), paiseToSqlNumber(line.unitPaise))
        .input("TaxRate", sql.Decimal(5, 2), line.taxRatePercent)
        .input("TaxAmt", sql.Decimal(12, 2), paiseToSqlNumber(line.taxPaise))
        .input("LineTotal", sql.Decimal(12, 2), paiseToSqlNumber(line.lineTotalPaise)).query(`
          INSERT INTO dbo.QuotationItems (
            QuotationId, ItemType, TitleEn, TitleHi, Description, Quantity, Unit, UnitPrice, TaxRatePercent, TaxAmount, LineTotal
          )
          VALUES (@QuotationId, @ItemType, @TitleEn, @TitleHi, @Desc, @Qty, @Unit, @UnitPrice, @TaxRate, @TaxAmt, @LineTotal)
        `);
    }

    await new sql.Request(tx)
      .input("DesignRequestId", sql.BigInt, params.designRequestId)
      .input("FromStatus", sql.VarChar(35), dr.Status)
      .input("ActorUserId", sql.BigInt, params.staffUserId).query(`
        UPDATE dbo.DesignRequests SET Status = 'QUOTED', UpdatedAtUtc = SYSUTCDATETIME() WHERE DesignRequestId = @DesignRequestId;
        INSERT INTO dbo.DesignRequestHistory (DesignRequestId, FromStatus, ToStatus, ActorUserId, Note)
        VALUES (@DesignRequestId, @FromStatus, 'QUOTED', @ActorUserId, N'Itemized quotation sent');
      `);

    return { quotationId, quotationCode, versionNumber: nextVersion };
  });
}

export async function decideQuotationCustomer(params: {
  quotationId: number;
  customerProfileId: number;
  customerUserId: number;
  decision: "APPROVED" | "REJECTED" | "REVISION_REQUESTED";
  customerRemarks?: string | null;
  acceptedAdvanceTerms: boolean;
  ipAddress: string;
}) {
  return withTransaction(async (tx) => {
    const qRes = await new sql.Request(tx)
      .input("QId", sql.BigInt, params.quotationId)
      .input("CustId", sql.BigInt, params.customerProfileId).query<{
      QuotationId: number;
      DesignRequestId: number | null;
      SubtotalAmount: number;
      DiscountAmount: number;
      TaxAmount: number;
      TotalAmount: number;
      AdvancePercentage: number;
      RequiredAdvanceAmount: number;
      EstimatedDeliveryDays: number;
      ValidUntilUtc: Date;
      Status: string;
    }>(`
        SELECT TOP 1 * FROM dbo.Quotations WITH (UPDLOCK, HOLDLOCK)
        WHERE QuotationId = @QId AND CustomerProfileId = @CustId
      `);

    const q = qRes.recordset[0];
    if (!q) return { ok: false as const, code: "NOT_FOUND", message: "Quotation not found." };
    if (q.Status !== "SENT") {
      return {
        ok: false as const,
        code: "INVALID_STATE",
        message: "Quotation is no longer awaiting a decision.",
      };
    }
    if (params.decision === "APPROVED" && q.ValidUntilUtc.getTime() < Date.now()) {
      return {
        ok: false as const,
        code: "QUOTATION_EXPIRED",
        message: "Quotation has expired. Request a revised quote.",
      };
    }
    if (params.decision === "APPROVED" && !params.acceptedAdvanceTerms) {
      return {
        ok: false as const,
        code: "TERMS_REQUIRED",
        message:
          "Accepting the non-refundable advance policy & quotation terms is required to approve.",
      };
    }

    await new sql.Request(tx)
      .input("QId", sql.BigInt, q.QuotationId)
      .input("UserId", sql.BigInt, params.customerUserId)
      .input("Decision", sql.VarChar(25), params.decision)
      .input("Remarks", sql.NVarChar(1000), params.customerRemarks ?? null)
      .input("Accepted", sql.Bit, params.acceptedAdvanceTerms ? 1 : 0)
      .input("Ip", sql.VarChar(45), params.ipAddress).query(`
        INSERT INTO dbo.QuotationApprovals (QuotationId, CustomerUserId, Decision, CustomerRemarks, AcceptedAdvanceTerms, IpAddress)
        VALUES (@QId, @UserId, @Decision, @Remarks, @Accepted, @Ip)
      `);

    if (params.decision !== "APPROVED") {
      const nextDrStatus = params.decision === "REJECTED" ? "REJECTED" : "REVISION_REQUESTED";
      await new sql.Request(tx)
        .input("QId", sql.BigInt, q.QuotationId)
        .input("Status", sql.VarChar(25), params.decision)
        .query(
          "UPDATE dbo.Quotations SET Status = @Status, UpdatedAtUtc = SYSUTCDATETIME() WHERE QuotationId = @QId",
        );

      if (q.DesignRequestId) {
        await new sql.Request(tx)
          .input("DrId", sql.BigInt, q.DesignRequestId)
          .input("DrStatus", sql.VarChar(35), nextDrStatus)
          .input("ActorId", sql.BigInt, params.customerUserId).query(`
            UPDATE dbo.DesignRequests SET Status = @DrStatus, UpdatedAtUtc = SYSUTCDATETIME() WHERE DesignRequestId = @DrId;
            INSERT INTO dbo.DesignRequestHistory (DesignRequestId, FromStatus, ToStatus, ActorUserId)
            VALUES (@DrId, 'QUOTED', @DrStatus, @ActorId);
          `);
      }
      return { ok: true as const, status: params.decision, orderId: null, orderNumber: null };
    }

    // APPROVED -> Convert quotation into an Order awaiting required advance payment
    const orderNumber = generateCode("ORD");
    const expectedReady = new Date(Date.now() + q.EstimatedDeliveryDays * 86400 * 1000);

    const insOrd = await new sql.Request(tx)
      .input("OrderNumber", sql.VarChar(30), orderNumber)
      .input("CustId", sql.BigInt, params.customerProfileId)
      .input("QId", sql.BigInt, q.QuotationId)
      .input("Sub", sql.Decimal(12, 2), q.SubtotalAmount)
      .input("Disc", sql.Decimal(12, 2), q.DiscountAmount)
      .input("Tax", sql.Decimal(12, 2), q.TaxAmount)
      .input("Total", sql.Decimal(12, 2), q.TotalAmount)
      .input("AdvPct", sql.Decimal(5, 2), q.AdvancePercentage)
      .input("ReqAdv", sql.Decimal(12, 2), q.RequiredAdvanceAmount)
      .input("ReadyDate", sql.Date, expectedReady).query<{ OrderId: number }>(`
        INSERT INTO dbo.Orders (
          OrderNumber, CustomerProfileId, QuotationId, OrderChannel, FulfillmentMethod, Status,
          SubtotalAmount, DiscountAmount, TaxAmount, TotalAmount, AdvancePolicyPercent, RequiredAdvanceAmount, ExpectedReadyDate
        )
        OUTPUT INSERTED.OrderId
        VALUES (
          @OrderNumber, @CustId, @QId, 'QUOTATION_CUSTOM', 'IN_STORE_PICKUP', 'AWAITING_ADVANCE',
          @Sub, @Disc, @Tax, @Total, @AdvPct, @ReqAdv, @ReadyDate
        )
      `);
    const orderId = insOrd.recordset[0]!.OrderId;

    await new sql.Request(tx)
      .input("OrderId", sql.BigInt, orderId)
      .input("QId", sql.BigInt, q.QuotationId).query(`
        INSERT INTO dbo.OrderItems (
          OrderId, ItemSourceType, TitleEn, TitleHi, Quantity, Unit, UnitPrice, TaxRatePercent, TaxAmount, LineTotal, CustomizationNotes
        )
        SELECT
          @OrderId, 'QUOTATION_ITEM', TitleEn, TitleHi, Quantity, Unit, UnitPrice, TaxRatePercent, TaxAmount, LineTotal, Description
        FROM dbo.QuotationItems
        WHERE QuotationId = @QId
      `);

    await new sql.Request(tx)
      .input("OrderId", sql.BigInt, orderId)
      .input("UserId", sql.BigInt, params.customerUserId).query(`
        INSERT INTO dbo.OrderStatusHistory (OrderId, FromStatus, ToStatus, ChangedByUserId, Remarks)
        VALUES (@OrderId, NULL, 'AWAITING_ADVANCE', @UserId, N'Order created upon customer quotation approval')
      `);

    await new sql.Request(tx)
      .input("QId", sql.BigInt, q.QuotationId)
      .query(
        "UPDATE dbo.Quotations SET Status = 'CONVERTED', UpdatedAtUtc = SYSUTCDATETIME() WHERE QuotationId = @QId",
      );

    if (q.DesignRequestId) {
      await new sql.Request(tx)
        .input("DrId", sql.BigInt, q.DesignRequestId)
        .input("UserId", sql.BigInt, params.customerUserId).query(`
          UPDATE dbo.DesignRequests SET Status = 'CONVERTED_TO_ORDER', UpdatedAtUtc = SYSUTCDATETIME() WHERE DesignRequestId = @DrId;
          INSERT INTO dbo.DesignRequestHistory (DesignRequestId, FromStatus, ToStatus, ActorUserId, Note)
          VALUES (@DrId, 'QUOTED', 'CONVERTED_TO_ORDER', @UserId, N'Approved and converted to order');
        `);
    }

    return { ok: true as const, status: "CONVERTED", orderId, orderNumber };
  }, "SERIALIZABLE");
}
