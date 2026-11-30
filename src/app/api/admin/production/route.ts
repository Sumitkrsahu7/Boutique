import { NextRequest } from "next/server";
import { z } from "zod";
import { getDbPool, sql } from "@/database/connection/pool";
import { withTransaction } from "@/database/connection/tx";
import {
  apiError,
  apiOk,
  enforceSharedRateLimit,
  getClientIp,
  recordAuditLog,
  requireAdmin,
} from "@/backend/auth/guards";
import { isValidIsoDate } from "@/shared/utils/date-ist";

const PRODUCTION_STAGES = [
  "DESIGN_REVIEW",
  "MATERIAL_PREP",
  "CUTTING",
  "STITCHING",
  "EMBROIDERY",
  "FINISHING",
  "QUALITY_CHECK",
] as const;

const ASSIGNMENT_STATUSES = ["ASSIGNED", "IN_PROGRESS", "BLOCKED", "COMPLETED"] as const;

const IsoDueDateField = z
  .string()
  .refine(isValidIsoDate, "Due date must be a valid calendar date in YYYY-MM-DD format.");

const CreateAssignmentSchema = z.object({
  orderId: z.number().int().positive(),
  orderItemId: z.number().int().positive().nullable().optional(),
  assignedStaffId: z.number().int().positive(),
  stage: z.enum(PRODUCTION_STAGES),
  dueDate: IsoDueDateField.nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
});

const UpdateAssignmentSchema = z.object({
  productionAssignmentId: z.number().int().positive(),
  stage: z.enum(PRODUCTION_STAGES).optional(),
  status: z.enum(ASSIGNMENT_STATUSES).optional(),
  assignedStaffId: z.number().int().positive().optional(),
  dueDate: IsoDueDateField.nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
});

export async function GET() {
  const auth = await requireAdmin("orders.read");
  if (!auth.ok) return auth.response;

  const pool = await getDbPool();
  const canAssign = auth.session.permissions.has("orders.assign_production");

  const assignmentsRes = await pool
    .request()
    .input("MyStaffId", sql.BigInt, auth.session.staffProfileId)
    .input("CanViewAll", sql.Bit, canAssign ? 1 : 0).query(`
      SELECT TOP 80
        pa.ProductionAssignmentId, pa.OrderId, pa.OrderItemId, pa.AssignedStaffId,
        pa.Stage, pa.Status,
        CONVERT(VARCHAR(10), pa.DueDate, 23) AS DueDate,
        pa.Notes, pa.CompletedAtUtc,
        o.OrderNumber, o.Status AS OrderStatus,
        cp.FullName AS CustomerName,
        sp.FullName AS AssignedStaffName, sp.EmployeeCode AS AssignedEmployeeCode, sp.Department AS AssignedDepartment,
        oi.TitleEn AS ItemTitle
      FROM dbo.ProductionAssignments pa
      INNER JOIN dbo.Orders o ON o.OrderId = pa.OrderId
      INNER JOIN dbo.CustomerProfiles cp ON cp.CustomerProfileId = o.CustomerProfileId
      INNER JOIN dbo.StaffProfiles sp ON sp.StaffProfileId = pa.AssignedStaffId
      LEFT JOIN dbo.OrderItems oi ON oi.OrderItemId = pa.OrderItemId
      WHERE @CanViewAll = 1 OR pa.AssignedStaffId = @MyStaffId
      ORDER BY CASE WHEN pa.Status = 'COMPLETED' THEN 1 ELSE 0 END ASC,
               COALESCE(pa.DueDate, CAST('2099-12-31' AS DATE)) ASC,
               pa.ProductionAssignmentId DESC
    `);

  let assignableStaff: unknown[] = [];
  let assignableOrders: unknown[] = [];
  if (canAssign) {
    const [staffRes, ordersRes] = await Promise.all([
      pool.request().query(`
        SELECT DISTINCT sp.StaffProfileId, sp.EmployeeCode, sp.FullName, sp.Department, sp.TitleEn
        FROM dbo.StaffProfiles sp
        INNER JOIN dbo.Users u ON u.UserId = sp.UserId
        WHERE sp.IsActive = 1 AND u.Status = 'ACTIVE'
        ORDER BY sp.Department ASC, sp.FullName ASC
      `),
      pool.request().query(`
        SELECT TOP 40 o.OrderId, o.OrderNumber, o.Status, cp.FullName AS CustomerName
        FROM dbo.Orders o
        INNER JOIN dbo.CustomerProfiles cp ON cp.CustomerProfileId = o.CustomerProfileId
        WHERE o.Status NOT IN ('CANCELLED', 'REFUNDED', 'COMPLETED')
        ORDER BY o.CreatedAtUtc DESC
      `),
    ]);
    assignableStaff = staffRes.recordset;
    assignableOrders = ordersRes.recordset;
  }

  return apiOk({
    assignments: assignmentsRes.recordset,
    assignableStaff,
    assignableOrders,
    canAssign,
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin("orders.assign_production");
  if (!auth.ok) return auth.response;

  if (!(await enforceSharedRateLimit(`admin-prod:${auth.session.userId}`, 60, 300))) {
    return apiError("RATE_LIMITED", "Too many production assignment requests.", 429);
  }

  const body = await req.json().catch(() => null);
  const parsed = CreateAssignmentSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(
      "VALIDATION_ERROR",
      "Invalid production assignment payload.",
      400,
      parsed.error.flatten(),
    );
  }

  const d = parsed.data;
  const pool = await getDbPool();

  const [ordRes, staffRes, itemRes] = await Promise.all([
    pool
      .request()
      .input("OrderId", sql.BigInt, d.orderId)
      .query<{ OrderId: number; Status: string }>(
        "SELECT TOP 1 OrderId, Status FROM dbo.Orders WHERE OrderId = @OrderId",
      ),
    pool
      .request()
      .input("StaffId", sql.BigInt, d.assignedStaffId)
      .query<{ StaffProfileId: number }>(
        "SELECT TOP 1 sp.StaffProfileId FROM dbo.StaffProfiles sp INNER JOIN dbo.Users u ON u.UserId = sp.UserId WHERE sp.StaffProfileId = @StaffId AND sp.IsActive = 1 AND u.Status = 'ACTIVE'",
      ),
    d.orderItemId
      ? pool
          .request()
          .input("OrderId", sql.BigInt, d.orderId)
          .input("OrderItemId", sql.BigInt, d.orderItemId)
          .query<{ OrderItemId: number }>(
            "SELECT TOP 1 OrderItemId FROM dbo.OrderItems WHERE OrderItemId = @OrderItemId AND OrderId = @OrderId",
          )
      : Promise.resolve(null),
  ]);

  if (!ordRes.recordset[0]) {
    return apiError("NOT_FOUND", "Order not found.", 404);
  }
  if (["CANCELLED", "REFUNDED", "COMPLETED"].includes(ordRes.recordset[0].Status)) {
    return apiError(
      "ORDER_CLOSED",
      "Cannot assign production tasks to a closed, cancelled, or refunded order.",
      409,
    );
  }
  if (!staffRes.recordset[0]) {
    return apiError("STAFF_NOT_FOUND", "Selected staff member is not active.", 404);
  }
  if (d.orderItemId && !itemRes?.recordset[0]) {
    return apiError(
      "INVALID_ORDER_ITEM",
      "Specified order item does not belong to this order.",
      400,
    );
  }

  const ins = await pool
    .request()
    .input("OrderId", sql.BigInt, d.orderId)
    .input("OrderItemId", sql.BigInt, d.orderItemId ?? null)
    .input("StaffId", sql.BigInt, d.assignedStaffId)
    .input("Stage", sql.VarChar(35), d.stage)
    .input("DueDate", sql.Date, d.dueDate ?? null)
    .input("Notes", sql.NVarChar(1000), d.notes ?? null).query<{ ProductionAssignmentId: number }>(`
      INSERT INTO dbo.ProductionAssignments (OrderId, OrderItemId, AssignedStaffId, Stage, Status, DueDate, Notes)
      OUTPUT INSERTED.ProductionAssignmentId
      VALUES (@OrderId, @OrderItemId, @StaffId, @Stage, 'ASSIGNED', @DueDate, @Notes)
    `);

  const assignmentId = ins.recordset[0]!.ProductionAssignmentId;

  await recordAuditLog({
    actorUserId: auth.session.userId,
    actorRole: auth.session.roles[0],
    action: "PRODUCTION_ASSIGNED",
    entityType: "PRODUCTION_ASSIGNMENT",
    entityId: assignmentId,
    after: {
      orderId: d.orderId,
      assignedStaffId: d.assignedStaffId,
      stage: d.stage,
      dueDate: d.dueDate ?? null,
    },
    ipAddress: getClientIp(req),
  });

  return apiOk({ productionAssignmentId: assignmentId }, 201);
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdmin("orders.update_status");
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = UpdateAssignmentSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(
      "VALIDATION_ERROR",
      "Invalid production update payload.",
      400,
      parsed.error.flatten(),
    );
  }

  const d = parsed.data;
  const canAssign = auth.session.permissions.has("orders.assign_production");

  const updated = await withTransaction(async (tx) => {
    const curRes = await new sql.Request(tx).input("Aid", sql.BigInt, d.productionAssignmentId)
      .query<{
      ProductionAssignmentId: number;
      AssignedStaffId: number;
      Stage: string;
      Status: string;
      DueDate: string | null;
      Notes: string | null;
    }>(`
        SELECT TOP 1
          ProductionAssignmentId, AssignedStaffId, Stage, Status,
          CONVERT(VARCHAR(10), DueDate, 23) AS DueDate, Notes
        FROM dbo.ProductionAssignments WITH (UPDLOCK, HOLDLOCK)
        WHERE ProductionAssignmentId = @Aid
      `);
    const cur = curRes.recordset[0];
    if (!cur)
      return {
        ok: false as const,
        code: "NOT_FOUND",
        status: 404,
        message: "Assignment not found.",
      };

    if (!canAssign && cur.AssignedStaffId !== auth.session.staffProfileId) {
      return {
        ok: false as const,
        code: "FORBIDDEN",
        status: 403,
        message: "Tailors may only update production assignments assigned to them.",
      };
    }

    if (
      d.assignedStaffId !== undefined &&
      d.assignedStaffId !== cur.AssignedStaffId &&
      !canAssign
    ) {
      return {
        ok: false as const,
        code: "FORBIDDEN",
        status: 403,
        message: "orders.assign_production permission is required to reassign work.",
      };
    }

    if (canAssign && d.assignedStaffId !== undefined && d.assignedStaffId !== cur.AssignedStaffId) {
      const targetStaffRes = await new sql.Request(tx)
        .input("StaffId", sql.BigInt, d.assignedStaffId)
        .query<{ StaffProfileId: number }>(
          "SELECT TOP 1 sp.StaffProfileId FROM dbo.StaffProfiles sp INNER JOIN dbo.Users u ON u.UserId = sp.UserId WHERE sp.StaffProfileId = @StaffId AND sp.IsActive = 1 AND u.Status = 'ACTIVE'",
        );
      if (!targetStaffRes.recordset[0]) {
        return {
          ok: false as const,
          code: "STAFF_NOT_FOUND",
          status: 404,
          message: "Selected staff member is not active.",
        };
      }
    }

    const nextStage = d.stage ?? cur.Stage;
    const nextStatus = d.status ?? cur.Status;
    const nextStaffId = canAssign && d.assignedStaffId ? d.assignedStaffId : cur.AssignedStaffId;
    const nextDue = d.dueDate !== undefined ? d.dueDate : cur.DueDate;
    const nextNotes = d.notes !== undefined ? d.notes : cur.Notes;

    await new sql.Request(tx)
      .input("Aid", sql.BigInt, cur.ProductionAssignmentId)
      .input("StaffId", sql.BigInt, nextStaffId)
      .input("Stage", sql.VarChar(35), nextStage)
      .input("Status", sql.VarChar(25), nextStatus)
      .input("DueDate", sql.Date, nextDue)
      .input("Notes", sql.NVarChar(1000), nextNotes).query(`
        UPDATE dbo.ProductionAssignments
        SET AssignedStaffId = @StaffId,
            Stage = @Stage,
            Status = @Status,
            DueDate = @DueDate,
            Notes = @Notes,
            CompletedAtUtc = CASE
              WHEN @Status = 'COMPLETED' THEN COALESCE(CompletedAtUtc, SYSUTCDATETIME())
              ELSE NULL
            END
        WHERE ProductionAssignmentId = @Aid
      `);

    return {
      ok: true as const,
      before: { stage: cur.Stage, status: cur.Status, assignedStaffId: cur.AssignedStaffId },
      after: { stage: nextStage, status: nextStatus, assignedStaffId: nextStaffId },
    };
  });

  if (!updated.ok) {
    return apiError(updated.code, updated.message, updated.status);
  }

  await recordAuditLog({
    actorUserId: auth.session.userId,
    actorRole: auth.session.roles[0],
    action: "PRODUCTION_ASSIGNMENT_UPDATED",
    entityType: "PRODUCTION_ASSIGNMENT",
    entityId: d.productionAssignmentId,
    before: updated.before,
    after: updated.after,
    ipAddress: getClientIp(req),
  });

  return apiOk({ updated: true, ...updated.after });
}
