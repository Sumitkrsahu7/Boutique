import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDbPool, getDbPool, sql } from "@/database/connection/pool";
import {
  authenticateStaffLogin,
  findOrCreateCustomerAccount,
  requestOtpChallenge,
  verifyOtpChallenge,
} from "@/database/repositories/auth.repository";
import {
  createStaffAccountAdmin,
  mutateStaffGovernanceAdmin,
  resetStaffMfaProtectedAdmin,
  rotateOwnStaffPasswordAdmin,
} from "@/database/repositories/admin.repository";
import { createSession } from "@/backend/auth/session";
import { encryptMfaSecret, generateTotpSecretBase32 } from "@/backend/auth/crypto";
import {
  createMeasurementProfile,
  getMeasurementDetailScoped,
} from "@/database/repositories/measurements.repository";
import {
  addDesignAttachmentRecord,
  createAndSendQuotation,
  createDesignRequest,
  decideQuotationCustomer,
  getDesignRequestDetailScoped,
} from "@/database/repositories/studio.repository";
import {
  checkoutCartAtomic,
  generatePickupForReadyOrder,
  getCustomerOrderDetail,
  upsertCartItem,
  verifyAndConfirmPickup,
} from "@/database/repositories/commerce.repository";

const presetDbName = process.env.DB_NAME;
const envLocalPath = path.resolve(process.cwd(), ".env.local");
if (fs.existsSync(envLocalPath) && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(envLocalPath);
}
if (presetDbName) {
  process.env.DB_NAME = presetDbName;
}

const hasDbPassword = Boolean(process.env.DB_PASSWORD);

describe.skipIf(!hasDbPassword)("End-to-End Workflows, IDOR Scoping & RBAC Matrix", () => {
  const runId = crypto.randomBytes(4).toString("hex");
  const mobileA = `+9198${crypto.randomInt(10000000, 99999999)}`;
  const mobileB = `+9197${crypto.randomInt(10000000, 99999999)}`;

  let userAId = 0;
  let custAId = 0;
  let userBId = 0;
  let custBId = 0;
  let staffUserId = 0;
  let staffProfileId = 0;

  let measId = 0;
  let designReqId = 0;
  let quotationId = 0;
  let customOrderId = 0;
  let cartOrderId = 0;

  let testInvItemId = 0;
  let testInvVarId = 0;
  let testProductId = 0;
  let testProdVarId = 0;

  beforeAll(async () => {
    const pool = await getDbPool();
    // Create an isolated temporary designer/staff profile for test attribution
    const sUser = await pool
      .request()
      .input("Email", sql.NVarChar(254), `e2e.staff.${runId}@example.in`)
      .query<{ UserId: number }>(
        "INSERT INTO dbo.Users (UserType, Email, EmailVerified, Status) OUTPUT INSERTED.UserId VALUES ('STAFF', @Email, 1, 'ACTIVE')",
      );
    staffUserId = sUser.recordset[0]!.UserId;

    const sProf = await pool
      .request()
      .input("Uid", sql.BigInt, staffUserId)
      .input("Code", sql.VarChar(30), `E2E-${runId}`)
      .query<{ StaffProfileId: number }>(
        "INSERT INTO dbo.StaffProfiles (UserId, EmployeeCode, FullName, TitleEn, Department, IsActive) OUTPUT INSERTED.StaffProfileId VALUES (@Uid, @Code, N'E2E Test Staff', N'Designer', 'DESIGN', 1)",
      );
    staffProfileId = sProf.recordset[0]!.StaffProfileId;
  });

  afterAll(async () => {
    try {
      const pool = await getDbPool();
      const safeDelete = async (
        stmt: string,
        paramName: string,
        value: number | string,
        type: sql.ISqlType | (() => sql.ISqlType),
      ) => {
        try {
          await pool.request().input(paramName, type, value).query(stmt);
        } catch {
          // Immutable audit/history tables deny DELETE to least-privilege app login.
        }
      };
      for (const oid of [customOrderId, cartOrderId].filter((x) => x > 0)) {
        for (const stmt of [
          "DELETE FROM dbo.StockMovements WHERE ReferenceType = 'ORDER' AND ReferenceId = @Oid",
          "DELETE FROM dbo.MaterialReservations WHERE OrderId = @Oid",
          "DELETE FROM dbo.PickupRecords WHERE OrderId = @Oid",
          "DELETE pt FROM dbo.PaymentTransactions pt INNER JOIN dbo.Payments p ON p.PaymentId = pt.PaymentId WHERE p.OrderId = @Oid",
          "DELETE FROM dbo.Payments WHERE OrderId = @Oid",
          "DELETE FROM dbo.OrderStatusHistory WHERE OrderId = @Oid",
          "DELETE FROM dbo.OrderItems WHERE OrderId = @Oid",
          "DELETE FROM dbo.Orders WHERE OrderId = @Oid",
        ]) {
          await safeDelete(stmt, "Oid", oid, sql.BigInt);
        }
      }

      if (quotationId > 0) {
        for (const stmt of [
          "DELETE FROM dbo.QuotationApprovals WHERE QuotationId = @Qid",
          "DELETE FROM dbo.QuotationItems WHERE QuotationId = @Qid",
          "DELETE FROM dbo.Quotations WHERE QuotationId = @Qid",
        ]) {
          await safeDelete(stmt, "Qid", quotationId, sql.BigInt);
        }
      }
      if (designReqId > 0) {
        for (const stmt of [
          "DELETE FROM dbo.DesignAttachments WHERE DesignRequestId = @DrId",
          "DELETE FROM dbo.DesignComments WHERE DesignRequestId = @DrId",
          "DELETE FROM dbo.DesignRequestHistory WHERE DesignRequestId = @DrId",
          "DELETE FROM dbo.DesignRequests WHERE DesignRequestId = @DrId",
        ]) {
          await safeDelete(stmt, "DrId", designReqId, sql.BigInt);
        }
      }
      if (measId > 0) {
        for (const stmt of [
          "DELETE FROM dbo.MeasurementConfirmations WHERE MeasurementProfileId = @Mid",
          "DELETE FROM dbo.MeasurementHistory WHERE MeasurementProfileId = @Mid",
          "DELETE FROM dbo.MeasurementEntries WHERE MeasurementProfileId = @Mid",
          "DELETE FROM dbo.MeasurementProfiles WHERE MeasurementProfileId = @Mid",
        ]) {
          await safeDelete(stmt, "Mid", measId, sql.BigInt);
        }
      }
      if (testInvVarId > 0) {
        await safeDelete(
          "DELETE FROM dbo.StockMovements WHERE InventoryVariantId = @IvId",
          "IvId",
          testInvVarId,
          sql.BigInt,
        );
        await safeDelete(
          "DELETE FROM dbo.InventoryVariants WHERE InventoryVariantId = @IvId",
          "IvId",
          testInvVarId,
          sql.BigInt,
        );
      }
      if (testInvItemId > 0) {
        await safeDelete(
          "DELETE FROM dbo.InventoryItems WHERE InventoryItemId = @IiId",
          "IiId",
          testInvItemId,
          sql.BigInt,
        );
      }
      if (testProdVarId > 0) {
        await safeDelete(
          "DELETE FROM dbo.CartItems WHERE ProductVariantId = @PvId",
          "PvId",
          testProdVarId,
          sql.BigInt,
        );
        await safeDelete(
          "DELETE FROM dbo.ProductVariants WHERE ProductVariantId = @PvId",
          "PvId",
          testProdVarId,
          sql.BigInt,
        );
      }
      if (testProductId > 0) {
        await safeDelete(
          "DELETE FROM dbo.Products WHERE ProductId = @PId",
          "PId",
          testProductId,
          sql.BigInt,
        );
      }

      for (const cid of [custAId, custBId].filter((x) => x > 0)) {
        await safeDelete(
          "DELETE ci FROM dbo.CartItems ci INNER JOIN dbo.Carts c ON c.CartId = ci.CartId WHERE c.CustomerProfileId = @Cid",
          "Cid",
          cid,
          sql.BigInt,
        );
        await safeDelete(
          "DELETE FROM dbo.Carts WHERE CustomerProfileId = @Cid",
          "Cid",
          cid,
          sql.BigInt,
        );
        await safeDelete(
          "DELETE FROM dbo.CustomerProfiles WHERE CustomerProfileId = @Cid",
          "Cid",
          cid,
          sql.BigInt,
        );
      }
      if (staffProfileId > 0) {
        await safeDelete(
          "DELETE FROM dbo.StaffProfiles WHERE StaffProfileId = @Spid",
          "Spid",
          staffProfileId,
          sql.BigInt,
        );
      }
      for (const uid of [userAId, userBId, staffUserId].filter((x) => x > 0)) {
        for (const stmt of [
          "DELETE FROM dbo.AuditLogs WHERE ActorUserId = @Uid",
          "DELETE FROM dbo.Notifications WHERE UserId = @Uid",
          "DELETE FROM dbo.NotificationPreferences WHERE UserId = @Uid",
          "DELETE FROM dbo.Sessions WHERE UserId = @Uid",
          "DELETE FROM dbo.Users WHERE UserId = @Uid",
        ]) {
          await safeDelete(stmt, "Uid", uid, sql.BigInt);
        }
      }
      for (const idf of [mobileA, mobileB]) {
        await safeDelete(
          "DELETE FROM dbo.AuthChallenges WHERE Identifier = @Idf",
          "Idf",
          idf.toLowerCase(),
          sql.NVarChar(254),
        );
      }
    } finally {
      await closeDbPool();
    }
  });

  it("enforces OTP verification and DPDP consent on customer registration", async () => {
    const reqA = await requestOtpChallenge({
      identifier: mobileA,
      purpose: "REGISTER_OTP",
      requestIp: "127.0.0.1",
    });
    expect(reqA.ok).toBe(true);
    if (!reqA.ok) return;

    const badVerify = await verifyOtpChallenge({
      identifier: mobileA,
      purpose: "REGISTER_OTP",
      code: "000000",
    });
    expect(badVerify.ok).toBe(false);

    const goodVerify = await verifyOtpChallenge({
      identifier: mobileA,
      purpose: "REGISTER_OTP",
      code: reqA.otpCode,
    });
    expect(goodVerify.ok).toBe(true);

    // Without consentAccepted -> must throw CONSENT_REQUIRED
    await expect(
      findOrCreateCustomerAccount({
        channel: "MOBILE",
        identifier: mobileA,
        fullName: "Client Alpha",
        consentAccepted: false,
      }),
    ).rejects.toThrow("CONSENT_REQUIRED");

    const custA = await findOrCreateCustomerAccount({
      channel: "MOBILE",
      identifier: mobileA,
      fullName: "Client Alpha",
      consentAccepted: true,
    });
    userAId = custA.userId;
    custAId = custA.customerProfileId;

    const custB = await findOrCreateCustomerAccount({
      channel: "MOBILE",
      identifier: mobileB,
      fullName: "Client Beta",
      consentAccepted: true,
    });
    userBId = custB.userId;
    custBId = custB.customerProfileId;
  });

  it("blocks cross-customer IDOR on measurements, design requests, and quotations while enforcing 15% custom advance", async () => {
    measId = await createMeasurementProfile({
      customerProfileId: custAId,
      changedByUserId: userAId,
      garmentType: "LEHENGA",
      profileLabel: `Bridal Fit ${runId}`,
      unit: "INCH",
      entries: [
        { fieldKey: "waist", fieldLabelEn: "Waist", numericValue: 28.5 },
        { fieldKey: "garment_length", fieldLabelEn: "Length", numericValue: 41.0 },
      ],
    });
    expect(
      await getMeasurementDetailScoped({
        measurementProfileId: measId,
        customerProfileId: custBId,
      }),
    ).toBeNull();
    expect(
      await getMeasurementDetailScoped({
        measurementProfileId: measId,
        customerProfileId: custAId,
      }),
    ).not.toBeNull();

    const dr = await createDesignRequest({
      customerProfileId: custAId,
      actorUserId: userAId,
      garmentCategory: "Bridal Lehenga",
      preferredColor: "Burgundy",
      measurementProfileId: measId,
      specialInstructions: "Double dupatta silhouette",
    });
    designReqId = dr.designRequestId;

    await addDesignAttachmentRecord({
      designRequestId: designReqId,
      uploadedByUserId: userAId,
      attachmentKind: "CUSTOMER_SKETCH",
      storageProvider: "LOCAL_DISK",
      storageKey: `test-${runId}.png`,
      sanitizedFileName: "sketch.png",
      mimeType: "image/png",
      fileSizeBytes: 128,
      sha256Checksum: "a".repeat(64),
    });

    const quote = await createAndSendQuotation({
      designRequestId: designReqId,
      staffProfileId,
      staffUserId,
      discountAmount: 0,
      estimatedDeliveryDays: 30,
      validDays: 14,
      termsSnapshot: "Default 15% advance initiates production.",
      items: [
        {
          itemType: "STITCHING",
          titleEn: "Bridal Lehenga Stitching",
          quantity: 1,
          unit: "SET",
          unitPrice: 20000,
          taxRatePercent: 5,
        },
      ],
    });
    expect(quote).not.toBeNull();
    quotationId = quote!.quotationId;

    const drDetail = await getDesignRequestDetailScoped({
      designRequestId: designReqId,
      customerProfileId: custAId,
    });
    expect(drDetail?.quotations[0]?.RequiredAdvanceAmount).toBe(3150);

    // IDOR: Customer B must NOT access Customer A's design request or decide Customer A's quotation
    expect(
      await getDesignRequestDetailScoped({
        designRequestId: designReqId,
        customerProfileId: custBId,
      }),
    ).toBeNull();
    const idorQuote = await decideQuotationCustomer({
      quotationId,
      customerProfileId: custBId,
      customerUserId: userBId,
      decision: "APPROVED",
      acceptedAdvanceTerms: true,
      ipAddress: "127.0.0.1",
    });
    expect(idorQuote.ok).toBe(false);

    // Must accept advance terms before approving
    const noTerms = await decideQuotationCustomer({
      quotationId,
      customerProfileId: custAId,
      customerUserId: userAId,
      decision: "APPROVED",
      acceptedAdvanceTerms: false,
      ipAddress: "127.0.0.1",
    });
    expect(noTerms.ok).toBe(false);

    // Valid approval creates custom pickup order with 15% advance
    const approved = await decideQuotationCustomer({
      quotationId,
      customerProfileId: custAId,
      customerUserId: userAId,
      decision: "APPROVED",
      acceptedAdvanceTerms: true,
      ipAddress: "127.0.0.1",
    });
    expect(approved.ok).toBe(true);
    if (!approved.ok || !approved.orderId) return;
    customOrderId = approved.orderId;

    const detailForA = await getCustomerOrderDetail(customOrderId, custAId);
    expect(detailForA?.order.RequiredAdvanceAmount).toBe(3150);
    expect(detailForA?.order.FulfillmentMethod).toBe("IN_STORE_PICKUP");
    expect(await getCustomerOrderDetail(customOrderId, custBId)).toBeNull();
  });

  it("reserves stock on ready-made checkout, issues pickup ref, and enforces offline payment permission on pickup", async () => {
    const pool = await getDbPool();
    const cat = await pool
      .request()
      .query<{ CategoryId: number }>(
        "SELECT TOP 1 CategoryId FROM dbo.Categories WHERE CategoryType = 'GARMENT'",
      );
    const catId = cat.recordset[0]!.CategoryId;

    const pRes = await pool
      .request()
      .input("CatId", sql.Int, catId)
      .input("Slug", sql.VarChar(160), `e2e-saree-${runId}`)
      .input("Pref", sql.VarChar(40), `E2ES-${runId}`)
      .query<{ ProductId: number }>(
        "INSERT INTO dbo.Products (CategoryId, ProductType, Slug, SkuPrefix, NameEn, NameHi, DescriptionEn, DescriptionHi, StartingPrice, TaxRatePercent, Status) OUTPUT INSERTED.ProductId VALUES (@CatId, 'READY_MADE', @Slug, @Pref, N'E2E Saree', N'साड़ी', N'Test saree description', N'विवरण', 10000.00, 5.00, 'PUBLISHED')",
      );
    testProductId = pRes.recordset[0]!.ProductId;

    const pvRes = await pool
      .request()
      .input("Pid", sql.BigInt, testProductId)
      .input("Sku", sql.VarChar(50), `E2E-PV-${runId}`)
      .query<{ ProductVariantId: number }>(
        "INSERT INTO dbo.ProductVariants (ProductId, Sku, ColorNameEn, Unit, SellingPrice, IsActive) OUTPUT INSERTED.ProductVariantId VALUES (@Pid, @Sku, N'Crimson', 'PIECE', 10000.00, 1)",
      );
    testProdVarId = pvRes.recordset[0]!.ProductVariantId;

    const iiRes = await pool
      .request()
      .input("Sku", sql.VarChar(50), `E2E-SKU-${runId}`)
      .query<{ InventoryItemId: number }>(
        "INSERT INTO dbo.InventoryItems (ItemType, Sku, NameEn, NameHi, Unit, IsActive) OUTPUT INSERTED.InventoryItemId VALUES ('READY_MADE', @Sku, N'E2E Test Saree', N'टेस्ट साड़ी', 'PIECE', 1)",
      );
    testInvItemId = iiRes.recordset[0]!.InventoryItemId;

    const ivRes = await pool
      .request()
      .input("IiId", sql.BigInt, testInvItemId)
      .input("PvId", sql.BigInt, testProdVarId)
      .input("Code", sql.VarChar(40), `VAR-${runId}`)
      .query<{ InventoryVariantId: number }>(
        "INSERT INTO dbo.InventoryVariants (InventoryItemId, ProductVariantId, VariantCode, ColorNameEn, UnitCost, SellingPrice, OnHandQuantity, ReservedQuantity) OUTPUT INSERTED.InventoryVariantId VALUES (@IiId, @PvId, @Code, N'Crimson', 6000.00, 10000.00, 4.000, 0.000)",
      );
    testInvVarId = ivRes.recordset[0]!.InventoryVariantId;

    const cartAdd = await upsertCartItem({
      customerProfileId: custAId,
      productVariantId: testProdVarId,
      quantity: 1,
    });
    expect(cartAdd.ok).toBe(true);

    const ord = await checkoutCartAtomic({
      customerProfileId: custAId,
      customerUserId: userAId,
      idempotencyKey: `e2e-chk-${runId}`,
      paymentOption: "ADVANCE",
    });
    cartOrderId = ord.orderId;
    expect(ord.expectedPayNow).toBe("2500.00"); // 25% of 10000

    const stockAfterReserve = await pool
      .request()
      .input("IvId", sql.BigInt, testInvVarId)
      .query<{ OnHandQuantity: number; ReservedQuantity: number; AvailableQuantity: number }>(
        "SELECT OnHandQuantity, ReservedQuantity, AvailableQuantity FROM dbo.InventoryVariants WHERE InventoryVariantId = @IvId",
      );
    expect(stockAfterReserve.recordset[0]?.ReservedQuantity).toBe(1);
    expect(stockAfterReserve.recordset[0]?.AvailableQuantity).toBe(3);

    const pickup = await generatePickupForReadyOrder({ orderId: cartOrderId, staffUserId });
    expect(pickup?.plainCode).toMatch(/^\d{6}$/);

    // Invalid code rejected
    const badCode = await verifyAndConfirmPickup({
      pickupReference: pickup!.pickupReference,
      pickupCode: "000000",
      staffProfileId,
      staffUserId,
      canRecordOfflinePayment: true,
      settleBalanceOfflineMethod: "UPI_IN_STORE",
    });
    expect(badCode.ok).toBe(false);

    // Without payments.record_offline permission -> blocked (403 logic)
    const noPerm = await verifyAndConfirmPickup({
      pickupReference: pickup!.pickupReference,
      pickupCode: pickup!.plainCode!,
      staffProfileId,
      staffUserId,
      canRecordOfflinePayment: false,
      settleBalanceOfflineMethod: "UPI_IN_STORE",
    });
    expect(noPerm).toMatchObject({ ok: false, code: "FORBIDDEN_PAYMENT" });

    // With payments.record_offline permission -> settles remaining 10000 in-store and deducts OnHand from 4 -> 3, Reserved from 1 -> 0
    const completed = await verifyAndConfirmPickup({
      pickupReference: pickup!.pickupReference,
      pickupCode: pickup!.plainCode!,
      staffProfileId,
      staffUserId,
      canRecordOfflinePayment: true,
      settleBalanceOfflineMethod: "UPI_IN_STORE",
    });
    expect(completed.ok).toBe(true);

    const stockAfterPickup = await pool
      .request()
      .input("IvId", sql.BigInt, testInvVarId)
      .query<{ OnHandQuantity: number; ReservedQuantity: number; AvailableQuantity: number }>(
        "SELECT OnHandQuantity, ReservedQuantity, AvailableQuantity FROM dbo.InventoryVariants WHERE InventoryVariantId = @IvId",
      );
    expect(stockAfterPickup.recordset[0]?.OnHandQuantity).toBe(3);
    expect(stockAfterPickup.recordset[0]?.ReservedQuantity).toBe(0);
    expect(stockAfterPickup.recordset[0]?.AvailableQuantity).toBe(3);
  });

  it("verifies RBAC least-privilege boundaries on SQL Server Roles & Permissions", async () => {
    const pool = await getDbPool();
    const res = await pool.request().query<{ RoleCode: string; PermCode: string }>(`
      SELECT r.Code AS RoleCode, p.Code AS PermCode
      FROM dbo.Roles r
      INNER JOIN dbo.RolePermissions rp ON rp.RoleId = r.RoleId
      INNER JOIN dbo.Permissions p ON p.PermissionId = rp.PermissionId
    `);

    const byRole = new Map<string, Set<string>>();
    for (const row of res.recordset) {
      if (!byRole.has(row.RoleCode)) byRole.set(row.RoleCode, new Set());
      byRole.get(row.RoleCode)!.add(row.PermCode);
    }

    expect(byRole.get("DESIGNER")?.has("quotations.write")).toBe(true);
    expect(byRole.get("DESIGNER")?.has("roles.manage")).toBe(false);
    expect(byRole.get("DESIGNER")?.has("settings.manage")).toBe(false);
    expect(byRole.get("TAILOR")?.has("orders.update_status")).toBe(true);
    expect(byRole.get("TAILOR")?.has("refunds.approve")).toBe(false);
    expect(byRole.get("TAILOR")?.has("payments.record_offline")).toBe(false);
    expect(byRole.get("ACCOUNTANT")?.has("payments.read")).toBe(true);
    expect(byRole.get("ACCOUNTANT")?.has("products.write")).toBe(false);
  });

  it("preserves UTF-8 Devanagari Hindi strings cleanly across SQL Server NVARCHAR round-trip writes and reads", async () => {
    const pool = await getDbPool();
    const hindiCategory = "दुल्हन लहंगा (कस्टम ज़री)";
    const hindiInstructions =
      "हस्तनिर्मित बनारसी ज़री काम, दो दुपट्टे और सही माप के अनुसार तैयार करें।";

    const created = await createDesignRequest({
      customerProfileId: custAId,
      actorUserId: userAId,
      garmentCategory: hindiCategory,
      preferredFabric: "शुद्ध कतान सिल्क",
      preferredColor: "सिंदूरी लाल",
      specialInstructions: hindiInstructions,
    });

    try {
      const detail = await getDesignRequestDetailScoped({
        designRequestId: created.designRequestId,
        customerProfileId: custAId,
      });
      expect(detail?.request.GarmentCategory).toBe(hindiCategory);
      expect(detail?.request.SpecialInstructions).toBe(hindiInstructions);
      expect(detail?.request.SpecialInstructions).not.toContain("?");
      expect(detail?.request.SpecialInstructions).not.toMatch(/à¤|à¥/);
    } finally {
      for (const stmt of [
        "DELETE FROM dbo.DesignRequestHistory WHERE DesignRequestId = @DesignRequestId",
        "DELETE FROM dbo.DesignRequests WHERE DesignRequestId = @DesignRequestId",
      ]) {
        try {
          await pool.request().input("DesignRequestId", created.designRequestId).query(stmt);
        } catch {
          // Least-privilege runtime login denies DELETE on operational history/requests tables.
        }
      }
    }
  });

  it("enforces Super Admin hierarchy, last-admin protection, MFA lockout guards & TOTP attempt locking", async () => {
    const pool = await getDbPool();
    const prevSuperAdmins = await pool.request().query<{ Cnt: number }>(`
      SELECT COUNT(DISTINCT u.UserId) AS Cnt
      FROM dbo.Users u
      INNER JOIN dbo.StaffProfiles sp ON sp.UserId = u.UserId
      INNER JOIN dbo.UserRoles ur ON ur.UserId = u.UserId
      INNER JOIN dbo.Roles r ON r.RoleId = ur.RoleId
      WHERE u.UserType = 'STAFF' AND u.Status = 'ACTIVE' AND sp.IsActive = 1 AND r.Code = 'SUPER_ADMIN'
    `);
    const baselineSuperAdmins = Number(prevSuperAdmins.recordset[0]?.Cnt ?? 0);

    const sa1Id = await createStaffAccountAdmin({
      email: `sec.sa1.${runId}@example.in`,
      fullName: "Security SA One",
      employeeCode: `SA1-${runId}`,
      titleEn: "Super Admin",
      department: "MANAGEMENT",
      roleCode: "SUPER_ADMIN",
      temporaryPassword: "StrongPassword#2026!",
      assignedByUserId: staffUserId,
    });
    const sa2Id = await createStaffAccountAdmin({
      email: `sec.sa2.${runId}@example.in`,
      fullName: "Security SA Two",
      employeeCode: `SA2-${runId}`,
      titleEn: "Super Admin",
      department: "MANAGEMENT",
      roleCode: "SUPER_ADMIN",
      temporaryPassword: "StrongPassword#2026!",
      assignedByUserId: sa1Id,
    });
    const mgrId = await createStaffAccountAdmin({
      email: `sec.mgr.${runId}@example.in`,
      fullName: "Security Manager",
      employeeCode: `MGR-${runId}`,
      titleEn: "Boutique Manager",
      department: "MANAGEMENT",
      roleCode: "MANAGER",
      temporaryPassword: "StrongPassword#2026!",
      assignedByUserId: sa1Id,
    });

    try {
      // 1. Manager without roles.manage cannot mutate Super Admin
      await expect(
        mutateStaffGovernanceAdmin({
          actorUserId: mgrId,
          actorRoles: ["MANAGER"],
          actorHasRolesManage: false,
          targetUserId: sa1Id,
          action: "DEACTIVATE",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });

      // 2. Super Admin cannot self-deactivate or self-reset MFA
      await expect(
        mutateStaffGovernanceAdmin({
          actorUserId: sa1Id,
          actorRoles: ["SUPER_ADMIN"],
          actorHasRolesManage: true,
          targetUserId: sa1Id,
          action: "DEACTIVATE",
        }),
      ).rejects.toMatchObject({ code: "SELF_ACTION_BLOCKED", status: 400 });

      await expect(
        resetStaffMfaProtectedAdmin({
          actorUserId: sa1Id,
          actorRoles: ["SUPER_ADMIN"],
          targetUserId: sa1Id,
        }),
      ).rejects.toMatchObject({ code: "SELF_MFA_RESET_BLOCKED", status: 400 });

      // 3. Role update & password reset revoke active sessions cleanly
      const mgrSession = await createSession({
        userId: mgrId,
        scope: "ADMIN",
        mfaVerified: false,
      });
      expect(mgrSession.rawToken.length).toBeGreaterThan(20);

      await mutateStaffGovernanceAdmin({
        actorUserId: sa1Id,
        actorRoles: ["SUPER_ADMIN"],
        actorHasRolesManage: true,
        targetUserId: mgrId,
        action: "UPDATE_ROLE",
        roleCode: "DESIGNER",
        department: "DESIGN",
      });
      await mutateStaffGovernanceAdmin({
        actorUserId: sa1Id,
        actorRoles: ["SUPER_ADMIN"],
        actorHasRolesManage: true,
        targetUserId: mgrId,
        action: "RESET_PASSWORD",
        newPassword: "RotatedTempPassword#99!",
      });

      const activeSessionsAfter = await pool
        .request()
        .input("Uid", sql.BigInt, mgrId)
        .query<{ Cnt: number }>(
          "SELECT COUNT(*) AS Cnt FROM dbo.Sessions WHERE UserId = @Uid AND RevokedAtUtc IS NULL",
        );
      expect(activeSessionsAfter.recordset[0]?.Cnt).toBe(0);

      // Self-service password rotation validates currentPassword
      const freshMgrSession = await pool
        .request()
        .input("Uid", sql.BigInt, mgrId)
        .query<{ SessionId: string }>(
          "INSERT INTO dbo.Sessions (UserId, TokenHash, SessionScope, MfaVerified, ExpiresAtUtc) OUTPUT INSERTED.SessionId VALUES (@Uid, REPLICATE('a', 64), 'ADMIN', 0, DATEADD(HOUR, 2, SYSUTCDATETIME()))",
        );
      await expect(
        rotateOwnStaffPasswordAdmin({
          userId: mgrId,
          currentSessionId: freshMgrSession.recordset[0]!.SessionId,
          currentPassword: "WrongCurrentPassword!",
          newPassword: "BrandNewPassword#2026!",
        }),
      ).rejects.toMatchObject({ code: "INVALID_CREDENTIALS", status: 401 });

      // 4. Last active Super Admin protection (only enforced when no pre-existing Super Admin remains)
      await mutateStaffGovernanceAdmin({
        actorUserId: sa1Id,
        actorRoles: ["SUPER_ADMIN"],
        actorHasRolesManage: true,
        targetUserId: sa2Id,
        action: "DEACTIVATE",
      });
      if (baselineSuperAdmins === 0) {
        await expect(
          mutateStaffGovernanceAdmin({
            actorUserId: sa2Id,
            actorRoles: ["SUPER_ADMIN"],
            actorHasRolesManage: true,
            targetUserId: sa1Id,
            action: "UPDATE_ROLE",
            roleCode: "MANAGER",
          }),
        ).rejects.toMatchObject({ code: "LAST_SUPER_ADMIN_PROTECTED", status: 409 });
      }

      // 5. Invalid TOTP attempts increment FailedLoginAttempts and lock account at 5
      const secret = generateTotpSecretBase32(20);
      await pool
        .request()
        .input("Uid", sql.BigInt, mgrId)
        .input("Enc", sql.NVarChar(512), encryptMfaSecret(secret))
        .query(
          "UPDATE dbo.StaffProfiles SET MfaEnabled = 1, MfaSecretEncrypted = @Enc WHERE UserId = @Uid",
        );

      for (let i = 0; i < 5; i += 1) {
        const failRes = await authenticateStaffLogin({
          email: `sec.mgr.${runId}@example.in`,
          password: "RotatedTempPassword#99!",
          totpCode: "000000",
        });
        expect(failRes.ok).toBe(false);
      }
      const lockedRes = await authenticateStaffLogin({
        email: `sec.mgr.${runId}@example.in`,
        password: "RotatedTempPassword#99!",
        totpCode: "000000",
      });
      expect(lockedRes).toMatchObject({ ok: false, code: "ACCOUNT_LOCKED", status: 423 });
    } finally {
      const cleanupUids = [mgrId, sa2Id, sa1Id];
      for (const stmt of [
        "DELETE FROM dbo.Sessions WHERE UserId = @Uid",
        "DELETE FROM dbo.UserRoles WHERE UserId = @Uid OR AssignedByUserId = @Uid",
        "DELETE FROM dbo.StaffProfiles WHERE UserId = @Uid",
        "DELETE FROM dbo.Users WHERE UserId = @Uid",
      ]) {
        for (const uid of cleanupUids) {
          try {
            await pool.request().input("Uid", sql.BigInt, uid).query(stmt);
          } catch {
            // Least-privilege runtime login denies DELETE on governance/session tables.
          }
        }
      }
    }
  });

  it("persists production assignments, designer comments/history, and bilingual CMS pages cleanly", async () => {
    const pool = await getDbPool();
    const cmsKey = `stage4-test-${runId}`;
    let assignmentId = 0;
    let commentId = 0;
    let historyId = 0;

    try {
      expect(Number(customOrderId)).toBeGreaterThan(0);
      expect(Number(designReqId)).toBeGreaterThan(0);
      expect(Number(staffProfileId)).toBeGreaterThan(0);

      // 1. dbo.ProductionAssignments insert + transition to COMPLETED
      const assignRes = await pool
        .request()
        .input("OrderId", sql.BigInt, customOrderId)
        .input("StaffId", sql.BigInt, staffProfileId)
        .input("Stage", sql.VarChar(40), "EMBROIDERY")
        .input("Status", sql.VarChar(20), "ASSIGNED")
        .input("Notes", sql.NVarChar(500), "Zardozi sleeve motif check").query(`
          INSERT INTO dbo.ProductionAssignments (OrderId, AssignedStaffId, Stage, Status, Notes)
          OUTPUT INSERTED.ProductionAssignmentId
          VALUES (@OrderId, @StaffId, @Stage, @Status, @Notes)
        `);
      assignmentId = Number(assignRes.recordset[0]!.ProductionAssignmentId);
      expect(assignmentId).toBeGreaterThan(0);

      await pool.request().input("Id", sql.BigInt, assignmentId).query(`
          UPDATE dbo.ProductionAssignments
          SET Status = 'COMPLETED', CompletedAtUtc = SYSUTCDATETIME()
          WHERE ProductionAssignmentId = @Id
        `);
      const paCheck = await pool
        .request()
        .input("Id", sql.BigInt, assignmentId)
        .query(
          "SELECT Status, CompletedAtUtc FROM dbo.ProductionAssignments WHERE ProductionAssignmentId = @Id",
        );
      expect(paCheck.recordset[0]?.Status).toBe("COMPLETED");
      expect(paCheck.recordset[0]?.CompletedAtUtc).toBeTruthy();

      // 2. dbo.DesignComments + dbo.DesignRequestHistory transition
      const commentRes = await pool
        .request()
        .input("DrId", sql.BigInt, designReqId)
        .input("Uid", sql.BigInt, staffUserId)
        .input("Body", sql.NVarChar(sql.MAX), "ब्लाउज के गले का विवरण पुष्टि के लिए साझा किया गया")
        .query(`
          INSERT INTO dbo.DesignComments (DesignRequestId, AuthorUserId, Body, IsInternalNote)
          OUTPUT INSERTED.DesignCommentId
          VALUES (@DrId, @Uid, @Body, 0)
        `);
      commentId = Number(commentRes.recordset[0]!.DesignCommentId);
      expect(commentId).toBeGreaterThan(0);

      const histRes = await pool
        .request()
        .input("DrId", sql.BigInt, designReqId)
        .input("Uid", sql.BigInt, staffUserId)
        .input("Note", sql.NVarChar(500), "Designer requested neckline confirmation").query(`
          INSERT INTO dbo.DesignRequestHistory (DesignRequestId, FromStatus, ToStatus, ActorUserId, Note)
          OUTPUT INSERTED.HistoryId
          VALUES (@DrId, 'SUBMITTED', 'QUESTIONS_ASKED', @Uid, @Note)
        `);
      historyId = Number(histRes.recordset[0]!.HistoryId);
      expect(historyId).toBeGreaterThan(0);

      // 3. dbo.ContentPages MERGE + UTF-8 Devanagari verification
      await pool
        .request()
        .input("Key", sql.VarChar(80), cmsKey)
        .input("TitleEn", sql.NVarChar(200), "Atelier Story")
        .input("TitleHi", sql.NVarChar(200), "अटेलियर की कहानी")
        .input("BodyEn", sql.NVarChar(sql.MAX), JSON.stringify({ headline: "Handcrafted Couture" }))
        .input("BodyHi", sql.NVarChar(sql.MAX), JSON.stringify({ headline: "हस्तनिर्मित परिधान" }))
        .input("StaffId", sql.BigInt, staffProfileId).query(`
          MERGE dbo.ContentPages AS target
          USING (SELECT @Key AS PageKey) AS src
          ON target.PageKey = src.PageKey
          WHEN MATCHED THEN
            UPDATE SET TitleEn = @TitleEn, TitleHi = @TitleHi, BodyJsonEn = @BodyEn, BodyJsonHi = @BodyHi, IsPublished = 1, UpdatedByStaffId = @StaffId, UpdatedAtUtc = SYSUTCDATETIME()
          WHEN NOT MATCHED THEN
            INSERT (PageKey, TitleEn, TitleHi, BodyJsonEn, BodyJsonHi, IsPublished, UpdatedByStaffId)
            VALUES (@Key, @TitleEn, @TitleHi, @BodyEn, @BodyHi, 1, @StaffId);
        `);

      const cmsRow = await pool
        .request()
        .input("Key", sql.VarChar(80), cmsKey)
        .query("SELECT TitleEn, TitleHi, BodyJsonHi FROM dbo.ContentPages WHERE PageKey = @Key");
      expect(cmsRow.recordset[0]?.TitleEn).toBe("Atelier Story");
      expect(cmsRow.recordset[0]?.TitleHi).toBe("अटेलियर की कहानी");
      expect(String(cmsRow.recordset[0]?.BodyJsonHi)).toContain("हस्तनिर्मित परिधान");
    } finally {
      const safeClean = async (stmt: string, bind: (r: sql.Request) => sql.Request) => {
        try {
          await bind(pool.request()).query(stmt);
        } catch {
          // Least-privilege runtime login denies DELETE on operational tables.
        }
      };
      if (assignmentId > 0) {
        await safeClean(
          "DELETE FROM dbo.ProductionAssignments WHERE ProductionAssignmentId = @Id",
          (r) => r.input("Id", sql.BigInt, assignmentId),
        );
      }
      if (commentId > 0) {
        await safeClean("DELETE FROM dbo.DesignComments WHERE DesignCommentId = @Id", (r) =>
          r.input("Id", sql.BigInt, commentId),
        );
      }
      if (historyId > 0) {
        await safeClean("DELETE FROM dbo.DesignRequestHistory WHERE HistoryId = @Id", (r) =>
          r.input("Id", sql.BigInt, historyId),
        );
      }
      await safeClean("DELETE FROM dbo.ContentPages WHERE PageKey = @Key", (r) =>
        r.input("Key", sql.VarChar(80), cmsKey),
      );
    }
  });
});
