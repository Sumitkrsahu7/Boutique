import { revalidateTag } from "next/cache";
import { getDbPool, sql } from "@/database/connection/pool";
import { withTransaction } from "@/database/connection/tx";
import { hashPasswordScrypt, verifyPasswordScryptAsync } from "@/backend/auth/crypto";
import { parseInrToPaise } from "@/shared/utils/money";

export function escapeSqlLike(term: string): string {
  return term.replace(/[\\%_[\]]/g, (ch) => `\\${ch}`);
}

export async function getAdminDashboardMetrics(params?: {
  fromDate?: string;
  toDate?: string;
  permissions?: Set<string>;
}) {
  const pool = await getDbPool();
  const perms = params?.permissions;
  const canViewCustomers = !perms || perms.has("customers.read");
  const canViewPayments = !perms || perms.has("payments.read");
  const canViewReports = !perms || perms.has("reports.read");
  const canViewAppointments = !perms || perms.has("appointments.read");
  const canViewOrders = !perms || perms.has("orders.read");
  const canViewInventory = !perms || perms.has("inventory.read");

  const kpiRes = await pool
    .request()
    .input("FromDate", sql.Date, params?.fromDate ?? null)
    .input("ToDate", sql.Date, params?.toDate ?? null).query(`
      SELECT
        (SELECT COUNT(*) FROM dbo.Orders
         WHERE (@FromDate IS NULL OR CAST(CreatedAtUtc AS DATE) >= @FromDate)
           AND (@ToDate IS NULL OR CAST(CreatedAtUtc AS DATE) <= @ToDate)
           AND Status NOT IN ('CANCELLED', 'REFUNDED')) AS FilteredOrdersCount,
        (SELECT COALESCE(SUM(PaidAmount), 0) FROM dbo.Payments
         WHERE Status IN ('CAPTURED', 'PARTIALLY_REFUNDED')
           AND (@FromDate IS NULL OR CAST(CreatedAtUtc AS DATE) >= @FromDate)
           AND (@ToDate IS NULL OR CAST(CreatedAtUtc AS DATE) <= @ToDate)) AS FilteredRevenue,
        v.*
      FROM dbo.vw_AdminDashboardSummary v
    `);

  const rawSummary = kpiRes.recordset[0] ?? null;
  const summary = rawSummary
    ? {
        ...rawSummary,
        FilteredRevenue: canViewReports || canViewPayments ? rawSummary.FilteredRevenue : null,
        TotalCapturedRevenue:
          canViewReports || canViewPayments ? rawSummary.TotalCapturedRevenue : null,
      }
    : null;

  const [recentOrders, recentCustomers, recentPayments, upcomingAppointments, lowStock] =
    await Promise.all([
      canViewOrders
        ? pool.request().query(`
            SELECT TOP 8
              o.OrderId, o.OrderNumber, o.OrderChannel, o.Status, o.TotalAmount, o.PaidAmount, o.RemainingBalance,
              cp.FullName AS CustomerName, o.CreatedAtUtc
            FROM dbo.Orders o
            INNER JOIN dbo.CustomerProfiles cp ON cp.CustomerProfileId = o.CustomerProfileId
            ORDER BY o.CreatedAtUtc DESC
          `)
        : Promise.resolve({ recordset: [] }),
      canViewCustomers
        ? pool.request().query(`
            SELECT TOP 6
              cp.CustomerProfileId, cp.FullName, u.Email, u.MobileE164, cp.CreatedAtUtc
            FROM dbo.CustomerProfiles cp
            INNER JOIN dbo.Users u ON u.UserId = cp.UserId
            ORDER BY cp.CreatedAtUtc DESC
          `)
        : Promise.resolve({ recordset: [] }),
      canViewPayments
        ? pool.request().query(`
            SELECT TOP 6
              p.PaymentId, o.OrderNumber, p.PaymentPurpose, p.Gateway, p.ExpectedAmount, p.PaidAmount, p.Status, p.CreatedAtUtc
            FROM dbo.Payments p
            INNER JOIN dbo.Orders o ON o.OrderId = p.OrderId
            ORDER BY p.CreatedAtUtc DESC
          `)
        : Promise.resolve({ recordset: [] }),
      canViewAppointments
        ? pool.request().query(`
            SELECT TOP 6
              a.AppointmentId, a.AppointmentCode, a.ConsultationMode,
              CONVERT(VARCHAR(10), a.AppointmentDate, 23) AS AppointmentDate,
              CONVERT(VARCHAR(5), a.StartTime, 108) AS StartTime,
              a.Status, cp.FullName AS CustomerName
            FROM dbo.Appointments a
            INNER JOIN dbo.CustomerProfiles cp ON cp.CustomerProfileId = a.CustomerProfileId
            WHERE a.AppointmentDate >= CAST(SWITCHOFFSET(TODATETIMEOFFSET(SYSUTCDATETIME(), '+00:00'), '+05:30') AS DATE)
              AND a.Status IN ('PENDING', 'CONFIRMED', 'RESCHEDULED')
            ORDER BY a.AppointmentDate ASC, a.StartTime ASC
          `)
        : Promise.resolve({ recordset: [] }),
      canViewInventory
        ? pool.request().query(`
            SELECT TOP 10
              InventoryVariantId, InventoryItemId, ItemType, Sku, VariantCode,
              NameEn, NameHi, ColorNameEn, SizeLabel, Unit,
              OnHandQuantity, ReservedQuantity, AvailableQuantity, ReorderThreshold,
              SupplierName
            FROM dbo.vw_LowStockInventory
            ORDER BY AvailableQuantity ASC
          `)
        : Promise.resolve({ recordset: [] }),
    ]);

  return {
    summary,
    recentOrders: recentOrders.recordset,
    recentCustomers: recentCustomers.recordset,
    recentPayments: recentPayments.recordset,
    upcomingAppointments: upcomingAppointments.recordset,
    lowStock: lowStock.recordset,
  };
}

export async function listAdminOrders(params: {
  status?: string;
  search?: string;
  page?: number;
  pageSize?: number;
  assignedTailorStaffId?: number | null;
}) {
  const pool = await getDbPool();
  const page = Number.isInteger(params.page) && (params.page ?? 0) >= 1 ? params.page! : 1;
  const pageSize =
    Number.isInteger(params.pageSize) && (params.pageSize ?? 0) >= 1
      ? Math.min(50, params.pageSize!)
      : 20;
  const offset = (page - 1) * pageSize;

  const escapedSearch = params.search?.trim() ? `%${escapeSqlLike(params.search.trim())}%` : null;

  const res = await pool
    .request()
    .input("Status", sql.VarChar(35), params.status || null)
    .input("Search", sql.NVarChar(120), escapedSearch)
    .input("StaffId", sql.BigInt, params.assignedTailorStaffId ?? null)
    .input("Offset", sql.Int, offset)
    .input("PageSize", sql.Int, pageSize).query(`
      SELECT
        o.OrderId, o.OrderNumber, o.OrderChannel, o.Status, o.TotalAmount,
        o.RequiredAdvanceAmount, o.PaidAmount, o.RemainingBalance, o.ExpectedReadyDate, o.CreatedAtUtc,
        cp.FullName AS CustomerName,
        CASE WHEN @StaffId IS NULL THEN u.MobileE164 ELSE NULL END AS MobileE164,
        pr.PickupReference, pr.PickedUpAtUtc
      FROM dbo.Orders o
      INNER JOIN dbo.CustomerProfiles cp ON cp.CustomerProfileId = o.CustomerProfileId
      INNER JOIN dbo.Users u ON u.UserId = cp.UserId
      LEFT JOIN dbo.PickupRecords pr ON pr.OrderId = o.OrderId
      WHERE (@Status IS NULL OR o.Status = @Status)
        AND (@Search IS NULL OR o.OrderNumber LIKE @Search ESCAPE '\\' OR cp.FullName LIKE @Search ESCAPE '\\')
        AND (@StaffId IS NULL OR EXISTS (
          SELECT 1 FROM dbo.ProductionAssignments pa WHERE pa.OrderId = o.OrderId AND pa.AssignedStaffId = @StaffId
        ))
      ORDER BY o.CreatedAtUtc DESC
      OFFSET @Offset ROWS FETCH NEXT @PageSize ROWS ONLY
    `);

  return res.recordset;
}

const ALLOWED_ORDER_TRANSITIONS: Record<string, Set<string>> = {
  ORDER_RECEIVED: new Set([
    "AWAITING_APPROVAL",
    "AWAITING_ADVANCE",
    "PAYMENT_VERIFICATION",
    "DESIGN_REVIEW",
    "MATERIAL_PREPARATION",
    "ON_HOLD",
    "CANCELLED",
  ]),
  AWAITING_APPROVAL: new Set(["AWAITING_ADVANCE", "DESIGN_REVIEW", "ON_HOLD", "CANCELLED"]),
  AWAITING_ADVANCE: new Set(["PAYMENT_VERIFICATION", "ON_HOLD", "CANCELLED"]),
  PAYMENT_VERIFICATION: new Set([
    "AWAITING_ADVANCE",
    "DESIGN_REVIEW",
    "MATERIAL_PREPARATION",
    "ON_HOLD",
    "CANCELLED",
  ]),
  DESIGN_REVIEW: new Set([
    "DESIGN_APPROVED",
    "MATERIAL_PREPARATION",
    "ON_HOLD",
    "CANCELLATION_REQUESTED",
    "CANCELLED",
    "REFUND_PENDING",
  ]),
  DESIGN_APPROVED: new Set([
    "MATERIAL_PREPARATION",
    "STITCHING_IN_PROGRESS",
    "ON_HOLD",
    "CANCELLATION_REQUESTED",
    "CANCELLED",
    "REFUND_PENDING",
  ]),
  MATERIAL_PREPARATION: new Set([
    "STITCHING_IN_PROGRESS",
    "QUALITY_CHECK",
    "READY_FOR_PICKUP",
    "ON_HOLD",
    "CANCELLATION_REQUESTED",
    "CANCELLED",
    "REFUND_PENDING",
  ]),
  STITCHING_IN_PROGRESS: new Set([
    "QUALITY_CHECK",
    "READY_FOR_PICKUP",
    "ON_HOLD",
    "CANCELLATION_REQUESTED",
    "CANCELLED",
    "REFUND_PENDING",
  ]),
  QUALITY_CHECK: new Set([
    "STITCHING_IN_PROGRESS",
    "READY_FOR_PICKUP",
    "ON_HOLD",
    "CANCELLATION_REQUESTED",
    "CANCELLED",
    "REFUND_PENDING",
  ]),
  READY_FOR_PICKUP: new Set([
    "QUALITY_CHECK",
    "ON_HOLD",
    "CANCELLATION_REQUESTED",
    "CANCELLED",
    "REFUND_PENDING",
  ]),
  ON_HOLD: new Set([
    "AWAITING_ADVANCE",
    "DESIGN_REVIEW",
    "DESIGN_APPROVED",
    "MATERIAL_PREPARATION",
    "STITCHING_IN_PROGRESS",
    "QUALITY_CHECK",
    "READY_FOR_PICKUP",
    "CANCELLATION_REQUESTED",
    "CANCELLED",
    "REFUND_PENDING",
  ]),
  CANCELLATION_REQUESTED: new Set(["CANCELLED", "REFUND_PENDING", "ON_HOLD"]),
  REFUND_PENDING: new Set(["REFUNDED", "ON_HOLD"]),
  PICKED_UP: new Set(["COMPLETED", "REFUND_PENDING"]),
  COMPLETED: new Set(),
  CANCELLED: new Set(),
  REFUNDED: new Set(),
};

const PAID_ADVANCE_REQUIRED_STATUSES = new Set([
  "DESIGN_REVIEW",
  "DESIGN_APPROVED",
  "MATERIAL_PREPARATION",
  "STITCHING_IN_PROGRESS",
  "QUALITY_CHECK",
  "READY_FOR_PICKUP",
]);

const TAILOR_ALLOWED_TARGET_STATUSES = new Set([
  "MATERIAL_PREPARATION",
  "STITCHING_IN_PROGRESS",
  "QUALITY_CHECK",
  "ON_HOLD",
]);

export function canTransitionOrderStatus(fromStatus: string, toStatus: string): boolean {
  if (fromStatus === toStatus) return true;
  return ALLOWED_ORDER_TRANSITIONS[fromStatus]?.has(toStatus) ?? false;
}

export async function updateOrderStatusAdmin(params: {
  orderId: number;
  toStatus: string;
  actorUserId: number;
  actorStaffProfileId?: number;
  actorRoles?: string[];
  actorPermissions?: Set<string>;
  remarks?: string;
}): Promise<
  | { ok: true; fromStatus: string; toStatus: string }
  | { ok: false; code: string; status: number; message: string }
> {
  const roles = params.actorRoles ?? [];
  const perms = params.actorPermissions ?? new Set<string>();
  const isPrivilegedManager =
    roles.includes("SUPER_ADMIN") ||
    roles.includes("MANAGER") ||
    perms.has("orders.assign_production");
  const isTailorOnly = roles.includes("TAILOR") && !isPrivilegedManager;

  if (isTailorOnly && !TAILOR_ALLOWED_TARGET_STATUSES.has(params.toStatus)) {
    return {
      ok: false,
      code: "FORBIDDEN",
      status: 403,
      message: "Tailors may only advance assigned orders through production stages.",
    };
  }

  if (
    (params.toStatus === "REFUND_PENDING" || params.toStatus === "REFUNDED") &&
    !perms.has("refunds.approve") &&
    !perms.has("refunds.request") &&
    !roles.includes("SUPER_ADMIN")
  ) {
    return {
      ok: false,
      code: "FORBIDDEN",
      status: 403,
      message: "Refund permissions are required for refund status transitions.",
    };
  }

  if (
    params.toStatus === "CANCELLED" &&
    !roles.includes("SUPER_ADMIN") &&
    !roles.includes("MANAGER") &&
    !perms.has("pickup.verify")
  ) {
    return {
      ok: false,
      code: "FORBIDDEN",
      status: 403,
      message: "Manager or Super Admin privileges are required to cancel orders.",
    };
  }

  return withTransaction(async (tx) => {
    const cur = await new sql.Request(tx).input("OrderId", sql.BigInt, params.orderId).query<{
      Status: string;
      PaidAmount: number;
      RequiredAdvanceAmount: number;
      CouponId: number | null;
    }>("SELECT Status, PaidAmount, RequiredAdvanceAmount, CouponId FROM dbo.Orders WITH (UPDLOCK, HOLDLOCK) WHERE OrderId = @OrderId");
    const row = cur.recordset[0];
    if (!row) {
      return { ok: false as const, code: "NOT_FOUND", status: 404, message: "Order not found." };
    }

    if (isTailorOnly && params.actorStaffProfileId) {
      const assigned = await new sql.Request(tx)
        .input("OrderId", sql.BigInt, params.orderId)
        .input("StaffId", sql.BigInt, params.actorStaffProfileId)
        .query<{ Cnt: number }>(
          "SELECT COUNT(*) AS Cnt FROM dbo.ProductionAssignments WHERE OrderId = @OrderId AND AssignedStaffId = @StaffId",
        );
      if ((assigned.recordset[0]?.Cnt ?? 0) === 0) {
        return {
          ok: false as const,
          code: "FORBIDDEN",
          status: 403,
          message: "You are not assigned to this order.",
        };
      }
    }

    if (!canTransitionOrderStatus(row.Status, params.toStatus)) {
      return {
        ok: false as const,
        code: "INVALID_STATE_TRANSITION",
        status: 409,
        message: `Cannot transition order from ${row.Status} to ${params.toStatus}.`,
      };
    }

    const paidPaise = parseInrToPaise(row.PaidAmount);
    const reqAdvPaise = parseInrToPaise(row.RequiredAdvanceAmount);
    if (
      PAID_ADVANCE_REQUIRED_STATUSES.has(params.toStatus) &&
      reqAdvPaise > 0n &&
      paidPaise < reqAdvPaise
    ) {
      return {
        ok: false as const,
        code: "ADVANCE_PAYMENT_REQUIRED",
        status: 409,
        message:
          "Required advance payment must be captured before advancing into production or pickup.",
      };
    }

    await new sql.Request(tx)
      .input("OrderId", sql.BigInt, params.orderId)
      .input("ToStatus", sql.VarChar(35), params.toStatus)
      .input(
        "CancelledByRole",
        sql.VarChar(20),
        params.toStatus === "CANCELLED" ? "BOUTIQUE" : null,
      )
      .input("Remarks", sql.NVarChar(500), params.remarks ?? null).query(`
        UPDATE dbo.Orders
        SET Status = @ToStatus,
            CancelledByRole = COALESCE(@CancelledByRole, CancelledByRole),
            CancellationReason = CASE WHEN @ToStatus = 'CANCELLED' AND @Remarks IS NOT NULL THEN @Remarks ELSE CancellationReason END,
            UpdatedAtUtc = SYSUTCDATETIME()
        WHERE OrderId = @OrderId
      `);

    if (row.Status !== params.toStatus) {
      await new sql.Request(tx)
        .input("OrderId", sql.BigInt, params.orderId)
        .input("FromStatus", sql.VarChar(35), row.Status)
        .input("ToStatus", sql.VarChar(35), params.toStatus)
        .input("UserId", sql.BigInt, params.actorUserId)
        .input("Remarks", sql.NVarChar(500), params.remarks ?? null).query(`
          INSERT INTO dbo.OrderStatusHistory (OrderId, FromStatus, ToStatus, ChangedByUserId, Remarks)
          VALUES (@OrderId, @FromStatus, @ToStatus, @UserId, @Remarks)
        `);
    }

    if (params.toStatus === "CANCELLED" && row.Status !== "CANCELLED") {
      if (row.CouponId) {
        await new sql.Request(tx)
          .input("CouponId", sql.Int, row.CouponId)
          .query(
            "UPDATE dbo.Coupons SET UsedCount = CASE WHEN UsedCount > 0 THEN UsedCount - 1 ELSE 0 END WHERE CouponId = @CouponId",
          );
      }

      await new sql.Request(tx)
        .input("OrderId", sql.BigInt, params.orderId)
        .input("PerformedByUserId", sql.BigInt, params.actorUserId)
        .execute("dbo.sp_ReleaseInventoryForOrder");
    }

    return { ok: true as const, fromStatus: row.Status, toStatus: params.toStatus };
  }, "SERIALIZABLE");
}

export async function listInventoryAdmin(itemType?: "READY_MADE" | "FABRIC" | "MATERIAL") {
  const pool = await getDbPool();
  const res = await pool.request().input("ItemType", sql.VarChar(20), itemType ?? null).query(`
      SELECT
        iv.InventoryVariantId, ii.InventoryItemId, ii.ItemType, ii.Sku, iv.VariantCode,
        ii.NameEn, ii.NameHi, ii.Unit, iv.ColorNameEn, iv.SizeLabel,
        iv.UnitCost, iv.SellingPrice, iv.OnHandQuantity, iv.ReservedQuantity, iv.AvailableQuantity,
        ii.ReorderThreshold, s.CompanyName AS SupplierName
      FROM dbo.InventoryVariants iv
      INNER JOIN dbo.InventoryItems ii ON ii.InventoryItemId = iv.InventoryItemId
      LEFT JOIN dbo.Suppliers s ON s.SupplierId = ii.SupplierId
      WHERE ii.IsActive = 1 AND (@ItemType IS NULL OR ii.ItemType = @ItemType)
      ORDER BY iv.AvailableQuantity ASC, ii.NameEn ASC
    `);
  return res.recordset;
}

export async function adjustInventoryStock(params: {
  inventoryVariantId: number;
  staffProfileId: number;
  staffUserId: number;
  quantityDelta: number;
  reason: string;
}) {
  return withTransaction(async (tx) => {
    const cur = await new sql.Request(tx).input("VarId", sql.BigInt, params.inventoryVariantId)
      .query<{ OnHandQuantity: number; ReservedQuantity: number; AvailableQuantity: number }>(`
        SELECT OnHandQuantity, ReservedQuantity, AvailableQuantity
        FROM dbo.InventoryVariants WITH (UPDLOCK, HOLDLOCK)
        WHERE InventoryVariantId = @VarId
      `);
    const v = cur.recordset[0];
    if (!v) return { ok: false as const, message: "Inventory variant not found." };

    const nextOnHand = Number(v.OnHandQuantity) + params.quantityDelta;
    if (nextOnHand < Number(v.ReservedQuantity)) {
      return {
        ok: false as const,
        message: `Cannot reduce stock below currently reserved quantity (${v.ReservedQuantity}).`,
      };
    }

    await new sql.Request(tx)
      .input("VarId", sql.BigInt, params.inventoryVariantId)
      .input("Delta", sql.Decimal(12, 3), params.quantityDelta)
      .query(
        "UPDATE dbo.InventoryVariants SET OnHandQuantity = OnHandQuantity + @Delta WHERE InventoryVariantId = @VarId",
      );

    await new sql.Request(tx)
      .input("VarId", sql.BigInt, params.inventoryVariantId)
      .input("StaffId", sql.BigInt, params.staffProfileId)
      .input("Delta", sql.Decimal(12, 3), params.quantityDelta)
      .input("Reason", sql.NVarChar(500), params.reason).query(`
        INSERT INTO dbo.InventoryAdjustments (InventoryVariantId, AdjustedByStaffId, QuantityDelta, Reason)
        VALUES (@VarId, @StaffId, @Delta, @Reason)
      `);

    await new sql.Request(tx)
      .input("VarId", sql.BigInt, params.inventoryVariantId)
      .input("Delta", sql.Decimal(12, 3), params.quantityDelta)
      .input("UserId", sql.BigInt, params.staffUserId)
      .input("Notes", sql.NVarChar(500), params.reason).query(`
        INSERT INTO dbo.StockMovements (InventoryVariantId, MovementType, QuantityDelta, ReferenceType, PerformedByUserId, Notes)
        VALUES (@VarId, 'ADJUSTMENT', @Delta, 'MANUAL', @UserId, @Notes)
      `);

    return { ok: true as const, newOnHand: nextOnHand };
  }, "SERIALIZABLE");
}

export async function listDesignRequestsAdmin() {
  const pool = await getDbPool();
  const res = await pool.request().query(`
    SELECT TOP 50
      dr.DesignRequestId, dr.RequestCode, dr.GarmentCategory, dr.OutfitStyle, dr.Occasion,
      dr.BudgetMin, dr.BudgetMax, dr.EventDate, dr.Status, dr.CreatedAtUtc,
      cp.FullName AS CustomerName,
      q.QuotationCode, q.TotalAmount AS QuotedTotal, q.Status AS QuotationStatus
    FROM dbo.DesignRequests dr
    INNER JOIN dbo.CustomerProfiles cp ON cp.CustomerProfileId = dr.CustomerProfileId
    OUTER APPLY (
      SELECT TOP 1 QuotationCode, TotalAmount, Status FROM dbo.Quotations q2
      WHERE q2.DesignRequestId = dr.DesignRequestId ORDER BY q2.VersionNumber DESC
    ) q
    ORDER BY dr.CreatedAtUtc DESC
  `);
  return res.recordset;
}

export async function listAppointmentsAdmin() {
  const pool = await getDbPool();
  const res = await pool.request().query(`
    SELECT TOP 60
      a.AppointmentId, a.AppointmentCode, a.ConsultationMode,
      CONVERT(VARCHAR(10), a.AppointmentDate, 23) AS AppointmentDate,
      CONVERT(VARCHAR(5), a.StartTime, 108) AS StartTime,
      CONVERT(VARCHAR(5), a.EndTime, 108) AS EndTime,
      a.Status, a.VideoProvider, a.MeetingJoinUrl, a.CustomerNotes,
      cp.FullName AS CustomerName, u.MobileE164,
      sp.FullName AS AssignedStaffName
    FROM dbo.Appointments a
    INNER JOIN dbo.CustomerProfiles cp ON cp.CustomerProfileId = a.CustomerProfileId
    INNER JOIN dbo.Users u ON u.UserId = cp.UserId
    LEFT JOIN dbo.StaffProfiles sp ON sp.StaffProfileId = a.AssignedStaffId
    ORDER BY a.AppointmentDate DESC, a.StartTime DESC
  `);
  return res.recordset;
}

export async function updateBusinessSettingsAdmin(input: {
  brandNameEn: string;
  brandNameHi: string;
  addressEn: string;
  addressHi: string;
  phone: string;
  supportEmail: string;
  gstin?: string | null;
  defaultAdvancePercent: number;
  readyMadeAdvancePercent: number;
  fabricAdvancePercent: number;
  gstMode: "INCLUSIVE" | "EXCLUSIVE";
  announcementBarEn?: string | null;
  announcementBarHi?: string | null;
}) {
  const pool = await getDbPool();
  await pool
    .request()
    .input("BrandEn", sql.NVarChar(150), input.brandNameEn)
    .input("BrandHi", sql.NVarChar(150), input.brandNameHi)
    .input("AddrEn", sql.NVarChar(400), input.addressEn)
    .input("AddrHi", sql.NVarChar(400), input.addressHi)
    .input("Phone", sql.VarChar(30), input.phone)
    .input("Email", sql.NVarChar(254), input.supportEmail)
    .input("Gstin", sql.VarChar(20), input.gstin ?? null)
    .input("DefAdv", sql.Decimal(5, 2), input.defaultAdvancePercent)
    .input("RmAdv", sql.Decimal(5, 2), input.readyMadeAdvancePercent)
    .input("FabAdv", sql.Decimal(5, 2), input.fabricAdvancePercent)
    .input("GstMode", sql.VarChar(15), input.gstMode)
    .input("AnnEn", sql.NVarChar(300), input.announcementBarEn ?? null)
    .input("AnnHi", sql.NVarChar(300), input.announcementBarHi ?? null).query(`
      UPDATE dbo.BusinessSettings
      SET BrandNameEn = @BrandEn, BrandNameHi = @BrandHi,
          AddressEn = @AddrEn, AddressHi = @AddrHi,
          Phone = @Phone, SupportEmail = @Email, Gstin = @Gstin,
          DefaultAdvancePercent = @DefAdv, ReadyMadeAdvancePercent = @RmAdv,
          FabricAdvancePercent = @FabAdv, GstMode = @GstMode,
          AnnouncementBarEn = @AnnEn, AnnouncementBarHi = @AnnHi,
          UpdatedAtUtc = SYSUTCDATETIME()
      WHERE SettingId = 1
    `);
  revalidateTag("business-settings", { expire: 0 });
}

export async function createStaffAccountAdmin(params: {
  email: string;
  fullName: string;
  employeeCode: string;
  titleEn: string;
  department: "MANAGEMENT" | "DESIGN" | "TAILORING" | "ACCOUNTS" | "OPERATIONS";
  roleCode: string;
  temporaryPassword: string;
  assignedByUserId: number;
}) {
  return withTransaction(async (tx) => {
    const pwHash = hashPasswordScrypt(params.temporaryPassword);
    const insUser = await new sql.Request(tx)
      .input("Email", sql.NVarChar(254), params.email.trim().toLowerCase())
      .input("PwHash", sql.NVarChar(512), pwHash).query<{ UserId: number }>(`
        INSERT INTO dbo.Users (UserType, Email, EmailVerified, PasswordHash, Status)
        OUTPUT INSERTED.UserId
        VALUES ('STAFF', @Email, 1, @PwHash, 'ACTIVE')
      `);
    const userId = insUser.recordset[0]!.UserId;

    await new sql.Request(tx)
      .input("UserId", sql.BigInt, userId)
      .input("Code", sql.VarChar(30), params.employeeCode)
      .input("FullName", sql.NVarChar(150), params.fullName)
      .input("TitleEn", sql.NVarChar(100), params.titleEn)
      .input("Dept", sql.VarChar(40), params.department).query(`
        INSERT INTO dbo.StaffProfiles (UserId, EmployeeCode, FullName, TitleEn, Department, IsActive)
        VALUES (@UserId, @Code, @FullName, @TitleEn, @Dept, 1)
      `);

    await new sql.Request(tx)
      .input("UserId", sql.BigInt, userId)
      .input("RoleCode", sql.VarChar(40), params.roleCode)
      .input("AssignedBy", sql.BigInt, params.assignedByUserId).query(`
        INSERT INTO dbo.UserRoles (UserId, RoleId, AssignedByUserId)
        SELECT @UserId, RoleId, @AssignedBy FROM dbo.Roles WHERE Code = @RoleCode
      `);

    return userId;
  });
}

export type StaffRoleCode = "SUPER_ADMIN" | "MANAGER" | "DESIGNER" | "TAILOR" | "ACCOUNTANT";

export class StaffGovernanceError extends Error {
  public readonly preserveDomainError = true;
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

interface StaffGovernanceTarget {
  userId: number;
  email: string;
  userStatus: string;
  staffActive: boolean;
  mfaEnabled: boolean;
  department: string;
  titleEn: string;
  roles: string[];
}

async function loadStaffTargetTx(
  tx: sql.Transaction,
  targetUserId: number,
): Promise<StaffGovernanceTarget | null> {
  const userRes = await new sql.Request(tx).input("Uid", sql.BigInt, targetUserId).query<{
    UserId: number;
    Email: string;
    UserStatus: string;
    StaffActive: boolean;
    MfaEnabled: boolean;
    Department: string;
    TitleEn: string;
  }>(`
      SELECT TOP 1
        u.UserId, u.Email, u.Status AS UserStatus,
        sp.IsActive AS StaffActive, sp.MfaEnabled, sp.Department, sp.TitleEn
      FROM dbo.Users u WITH (UPDLOCK, HOLDLOCK)
      INNER JOIN dbo.StaffProfiles sp WITH (UPDLOCK, HOLDLOCK) ON sp.UserId = u.UserId
      WHERE u.UserId = @Uid AND u.UserType = 'STAFF'
    `);
  const row = userRes.recordset[0];
  if (!row) return null;

  const rolesRes = await new sql.Request(tx).input("Uid", sql.BigInt, targetUserId).query<{
    Code: string;
  }>(`
      SELECT r.Code
      FROM dbo.UserRoles ur WITH (HOLDLOCK)
      INNER JOIN dbo.Roles r ON r.RoleId = ur.RoleId
      WHERE ur.UserId = @Uid
    `);

  return {
    userId: row.UserId,
    email: row.Email,
    userStatus: row.UserStatus,
    staffActive: Boolean(row.StaffActive),
    mfaEnabled: Boolean(row.MfaEnabled),
    department: row.Department,
    titleEn: row.TitleEn,
    roles: rolesRes.recordset.map((r) => r.Code),
  };
}

async function countActiveSuperAdminsTx(
  tx: sql.Transaction,
  excludeUserId: number,
  requireMfaEnabled: boolean,
): Promise<number> {
  const res = await new sql.Request(tx)
    .input("ExcludeUid", sql.BigInt, excludeUserId)
    .input("RequireMfa", sql.Bit, requireMfaEnabled ? 1 : 0).query<{ Cnt: number }>(`
      SELECT COUNT(DISTINCT u.UserId) AS Cnt
      FROM dbo.Users u WITH (HOLDLOCK)
      INNER JOIN dbo.StaffProfiles sp WITH (HOLDLOCK) ON sp.UserId = u.UserId
      INNER JOIN dbo.UserRoles ur WITH (HOLDLOCK) ON ur.UserId = u.UserId
      INNER JOIN dbo.Roles r ON r.RoleId = ur.RoleId
      WHERE u.UserType = 'STAFF'
        AND u.Status = 'ACTIVE'
        AND sp.IsActive = 1
        AND r.Code = 'SUPER_ADMIN'
        AND u.UserId <> @ExcludeUid
        AND (@RequireMfa = 0 OR sp.MfaEnabled = 1)
    `);
  return Number(res.recordset[0]?.Cnt ?? 0);
}

function assertStaffGovernancePermission(params: {
  actorUserId: number;
  actorRoles: string[];
  actorHasRolesManage: boolean;
  target: StaffGovernanceTarget;
  action: "DEACTIVATE" | "ACTIVATE" | "REVOKE_SESSIONS" | "UPDATE_ROLE" | "RESET_PASSWORD";
  roleCode?: StaffRoleCode;
}) {
  const actorIsSuperAdmin = params.actorHasRolesManage && params.actorRoles.includes("SUPER_ADMIN");
  const targetIsSuperAdmin = params.target.roles.includes("SUPER_ADMIN");
  const targetIsManager = params.target.roles.includes("MANAGER");
  const targetIsAccountant = params.target.roles.includes("ACCOUNTANT");

  if (
    params.target.userId === params.actorUserId &&
    (params.action === "DEACTIVATE" ||
      params.action === "UPDATE_ROLE" ||
      params.action === "RESET_PASSWORD")
  ) {
    throw new StaffGovernanceError(
      "SELF_ACTION_BLOCKED",
      "You cannot deactivate, change the role of, or reset the password of your own active admin account here.",
      400,
    );
  }

  if (targetIsSuperAdmin && !actorIsSuperAdmin) {
    throw new StaffGovernanceError(
      "FORBIDDEN",
      "Only a Super Admin with roles.manage can administer another Super Admin.",
      403,
    );
  }

  if (
    (targetIsManager || targetIsAccountant) &&
    params.target.userId !== params.actorUserId &&
    !actorIsSuperAdmin
  ) {
    throw new StaffGovernanceError(
      "FORBIDDEN",
      "Privileged Manager and Accountant accounts can only be modified by a Super Admin.",
      403,
    );
  }

  if (params.action === "UPDATE_ROLE" || params.roleCode === "SUPER_ADMIN") {
    if (!actorIsSuperAdmin) {
      throw new StaffGovernanceError(
        "FORBIDDEN",
        "Only Super Admin with roles.manage can modify staff roles.",
        403,
      );
    }
  }
}

export async function mutateStaffGovernanceAdmin(params: {
  actorUserId: number;
  actorRoles: string[];
  actorHasRolesManage: boolean;
  targetUserId: number;
  action: "DEACTIVATE" | "ACTIVATE" | "REVOKE_SESSIONS" | "UPDATE_ROLE" | "RESET_PASSWORD";
  roleCode?: StaffRoleCode;
  newPassword?: string;
  department?: "MANAGEMENT" | "DESIGN" | "TAILORING" | "ACCOUNTS" | "OPERATIONS";
  titleEn?: string;
}) {
  return withTransaction(async (tx) => {
    const target = await loadStaffTargetTx(tx, params.targetUserId);
    if (!target) {
      throw new StaffGovernanceError("STAFF_NOT_FOUND", "Staff account not found.", 404);
    }

    assertStaffGovernancePermission({
      actorUserId: params.actorUserId,
      actorRoles: params.actorRoles,
      actorHasRolesManage: params.actorHasRolesManage,
      target,
      action: params.action,
      roleCode: params.roleCode,
    });

    const targetIsSuperAdmin = target.roles.includes("SUPER_ADMIN");
    const dropsSuperAdmin =
      params.action === "DEACTIVATE" ||
      (params.action === "UPDATE_ROLE" && params.roleCode !== "SUPER_ADMIN");

    if (targetIsSuperAdmin && dropsSuperAdmin) {
      const remaining = await countActiveSuperAdminsTx(tx, target.userId, false);
      if (remaining < 1) {
        throw new StaffGovernanceError(
          "LAST_SUPER_ADMIN_PROTECTED",
          "Cannot deactivate or demote the last active Super Admin account.",
          409,
        );
      }
    }

    const revokeSessionsTx = async () => {
      await new sql.Request(tx)
        .input("Uid", sql.BigInt, target.userId)
        .query(
          "UPDATE dbo.Sessions SET RevokedAtUtc = SYSUTCDATETIME() WHERE UserId = @Uid AND RevokedAtUtc IS NULL",
        );
    };

    let afterSummary: Record<string, unknown> = {};

    if (params.action === "DEACTIVATE") {
      await new sql.Request(tx).input("Uid", sql.BigInt, target.userId).query(`
          UPDATE dbo.Users SET Status = 'DEACTIVATED', UpdatedAtUtc = SYSUTCDATETIME() WHERE UserId = @Uid;
          UPDATE dbo.StaffProfiles SET IsActive = 0, UpdatedAtUtc = SYSUTCDATETIME() WHERE UserId = @Uid;
        `);
      await revokeSessionsTx();
      afterSummary = { userStatus: "DEACTIVATED", staffActive: false, sessionsRevoked: true };
    } else if (params.action === "ACTIVATE") {
      await new sql.Request(tx).input("Uid", sql.BigInt, target.userId).query(`
          UPDATE dbo.Users
          SET Status = 'ACTIVE', FailedLoginAttempts = 0, LockedUntilUtc = NULL, UpdatedAtUtc = SYSUTCDATETIME()
          WHERE UserId = @Uid;
          UPDATE dbo.StaffProfiles SET IsActive = 1, UpdatedAtUtc = SYSUTCDATETIME() WHERE UserId = @Uid;
        `);
      afterSummary = { userStatus: "ACTIVE", staffActive: true };
    } else if (params.action === "REVOKE_SESSIONS") {
      await revokeSessionsTx();
      afterSummary = { sessionsRevoked: true };
    } else if (params.action === "UPDATE_ROLE") {
      if (!params.roleCode) {
        throw new StaffGovernanceError("VALIDATION_ERROR", "roleCode is required.", 400);
      }
      await new sql.Request(tx)
        .input("Uid", sql.BigInt, target.userId)
        .query("DELETE FROM dbo.UserRoles WHERE UserId = @Uid");
      await new sql.Request(tx)
        .input("Uid", sql.BigInt, target.userId)
        .input("RoleCode", sql.VarChar(40), params.roleCode)
        .input("AssignedBy", sql.BigInt, params.actorUserId).query(`
          INSERT INTO dbo.UserRoles (UserId, RoleId, AssignedByUserId)
          SELECT @Uid, RoleId, @AssignedBy FROM dbo.Roles WHERE Code = @RoleCode
        `);
      if (params.department || params.titleEn) {
        await new sql.Request(tx)
          .input("Uid", sql.BigInt, target.userId)
          .input("Dept", sql.VarChar(40), params.department ?? target.department)
          .input("TitleEn", sql.NVarChar(100), params.titleEn ?? target.titleEn).query(`
            UPDATE dbo.StaffProfiles
            SET Department = @Dept, TitleEn = @TitleEn, UpdatedAtUtc = SYSUTCDATETIME()
            WHERE UserId = @Uid
          `);
      }
      await revokeSessionsTx();
      afterSummary = {
        roles: [params.roleCode],
        department: params.department ?? target.department,
        titleEn: params.titleEn ?? target.titleEn,
        sessionsRevoked: true,
      };
    } else if (params.action === "RESET_PASSWORD") {
      if (!params.newPassword || params.newPassword.length < 12) {
        throw new StaffGovernanceError(
          "VALIDATION_ERROR",
          "Temporary password must be at least 12 characters.",
          400,
        );
      }
      const pwHash = hashPasswordScrypt(params.newPassword);
      await new sql.Request(tx)
        .input("Uid", sql.BigInt, target.userId)
        .input("PwHash", sql.NVarChar(512), pwHash).query(`
          UPDATE dbo.Users
          SET PasswordHash = @PwHash, FailedLoginAttempts = 0, LockedUntilUtc = NULL, UpdatedAtUtc = SYSUTCDATETIME()
          WHERE UserId = @Uid
        `);
      await revokeSessionsTx();
      afterSummary = { passwordReset: true, sessionsRevoked: true };
    }

    return {
      targetUserId: target.userId,
      email: target.email,
      before: {
        userStatus: target.userStatus,
        staffActive: target.staffActive,
        roles: target.roles,
        department: target.department,
        titleEn: target.titleEn,
      },
      after: afterSummary,
    };
  }, "SERIALIZABLE");
}

export async function resetStaffMfaProtectedAdmin(params: {
  actorUserId: number;
  actorRoles: string[];
  targetUserId: number;
}) {
  return withTransaction(async (tx) => {
    if (!params.actorRoles.includes("SUPER_ADMIN")) {
      throw new StaffGovernanceError("FORBIDDEN", "Only Super Admin may reset staff MFA.", 403);
    }
    if (params.targetUserId === params.actorUserId) {
      throw new StaffGovernanceError(
        "SELF_MFA_RESET_BLOCKED",
        "You cannot reset your own MFA configuration. Rotate TOTP from Account Security or coordinate with another Super Admin.",
        400,
      );
    }

    const target = await loadStaffTargetTx(tx, params.targetUserId);
    if (!target) {
      throw new StaffGovernanceError("STAFF_NOT_FOUND", "Staff account not found.", 404);
    }

    if (target.roles.includes("SUPER_ADMIN") && target.mfaEnabled) {
      const remainingMfaSuperAdmins = await countActiveSuperAdminsTx(tx, target.userId, true);
      if (remainingMfaSuperAdmins < 1) {
        throw new StaffGovernanceError(
          "LAST_SUPER_ADMIN_MFA_PROTECTED",
          "Cannot reset MFA on the last MFA-enrolled active Super Admin.",
          409,
        );
      }
    }

    await new sql.Request(tx).input("Uid", sql.BigInt, target.userId).query(`
      UPDATE dbo.StaffProfiles
      SET MfaEnabled = 0, MfaSecretEncrypted = NULL, UpdatedAtUtc = SYSUTCDATETIME()
      WHERE UserId = @Uid;
      UPDATE dbo.Sessions
      SET RevokedAtUtc = SYSUTCDATETIME()
      WHERE UserId = @Uid AND RevokedAtUtc IS NULL;
    `);

    return {
      targetUserId: target.userId,
      before: { mfaEnabled: target.mfaEnabled, roles: target.roles },
      after: { mfaEnabled: false, sessionsRevoked: true },
    };
  }, "SERIALIZABLE");
}

export async function rotateOwnStaffPasswordAdmin(params: {
  userId: number;
  currentSessionId: string;
  currentPassword: string;
  newPassword: string;
}) {
  if (params.currentPassword === params.newPassword) {
    throw new StaffGovernanceError(
      "PASSWORD_UNCHANGED",
      "New password must differ from your current password.",
      400,
    );
  }
  const pool = await getDbPool();
  const res = await pool
    .request()
    .input("Uid", sql.BigInt, params.userId)
    .query<{ PasswordHash: string | null }>(
      "SELECT TOP 1 PasswordHash FROM dbo.Users WHERE UserId = @Uid AND UserType = 'STAFF' AND Status = 'ACTIVE'",
    );
  const pwHash = res.recordset[0]?.PasswordHash;
  if (!pwHash || !(await verifyPasswordScryptAsync(params.currentPassword, pwHash))) {
    throw new StaffGovernanceError("INVALID_CREDENTIALS", "Current password is incorrect.", 401);
  }

  const nextHash = hashPasswordScrypt(params.newPassword);
  await pool
    .request()
    .input("Uid", sql.BigInt, params.userId)
    .input("NextHash", sql.NVarChar(512), nextHash)
    .input("CurSid", sql.UniqueIdentifier, params.currentSessionId).query(`
      UPDATE dbo.Users
      SET PasswordHash = @NextHash, FailedLoginAttempts = 0, LockedUntilUtc = NULL, UpdatedAtUtc = SYSUTCDATETIME()
      WHERE UserId = @Uid;
      UPDATE dbo.Sessions
      SET RevokedAtUtc = SYSUTCDATETIME()
      WHERE UserId = @Uid AND SessionScope = 'ADMIN' AND SessionId <> @CurSid AND RevokedAtUtc IS NULL;
    `);
}

export async function listAuditLogsAdmin(limit = 50) {
  const pool = await getDbPool();
  const res = await pool.request().input("Limit", sql.Int, Math.min(200, limit)).query(`
      SELECT TOP (@Limit)
        al.AuditLogId, al.ActorUserId, u.Email AS ActorEmail, al.ActorRole,
        al.Action, al.EntityType, al.EntityId, al.IpAddress, al.CreatedAtUtc
      FROM dbo.AuditLogs al
      LEFT JOIN dbo.Users u ON u.UserId = al.ActorUserId
      ORDER BY al.CreatedAtUtc DESC
    `);
  return res.recordset;
}
