import { NextRequest } from "next/server";
import { z } from "zod";
import { getDbPool } from "@/database/connection/pool";
import {
  apiError,
  apiOk,
  enforceSharedRateLimit,
  getClientIp,
  recordAuditLog,
  requireAdmin,
} from "@/backend/auth/guards";
import {
  StaffGovernanceError,
  createStaffAccountAdmin,
  mutateStaffGovernanceAdmin,
} from "@/database/repositories/admin.repository";

const STAFF_ROLE_CODES = ["SUPER_ADMIN", "MANAGER", "DESIGNER", "TAILOR", "ACCOUNTANT"] as const;
const STAFF_DEPARTMENTS = ["MANAGEMENT", "DESIGN", "TAILORING", "ACCOUNTS", "OPERATIONS"] as const;

const CreateStaffSchema = z.object({
  email: z.string().email().max(254),
  fullName: z.string().min(2).max(150),
  employeeCode: z.string().min(3).max(30),
  titleEn: z.string().min(2).max(100),
  department: z.enum(STAFF_DEPARTMENTS),
  roleCode: z.enum(STAFF_ROLE_CODES),
  temporaryPassword: z.string().min(12).max(128),
});

const StaffActionSchema = z.discriminatedUnion("action", [
  z.object({
    targetUserId: z.number().int().positive(),
    action: z.enum(["DEACTIVATE", "ACTIVATE", "REVOKE_SESSIONS"]),
  }),
  z.object({
    targetUserId: z.number().int().positive(),
    action: z.literal("UPDATE_ROLE"),
    roleCode: z.enum(STAFF_ROLE_CODES),
    department: z.enum(STAFF_DEPARTMENTS).optional(),
    titleEn: z.string().min(2).max(100).optional(),
  }),
  z.object({
    targetUserId: z.number().int().positive(),
    action: z.literal("RESET_PASSWORD"),
    newPassword: z.string().min(12).max(128),
  }),
]);

export async function GET() {
  const auth = await requireAdmin("staff.manage");
  if (!auth.ok) return auth.response;

  const pool = await getDbPool();
  const res = await pool.request().query(`
    SELECT
      u.UserId, u.Email, u.Status, u.FailedLoginAttempts, u.LockedUntilUtc, u.LastLoginAtUtc,
      sp.StaffProfileId, sp.EmployeeCode, sp.FullName, sp.TitleEn, sp.Department, sp.MfaEnabled, sp.IsActive,
      STRING_AGG(r.Code, ',') AS Roles
    FROM dbo.Users u
    INNER JOIN dbo.StaffProfiles sp ON sp.UserId = u.UserId
    LEFT JOIN dbo.UserRoles ur ON ur.UserId = u.UserId
    LEFT JOIN dbo.Roles r ON r.RoleId = ur.RoleId
    WHERE u.UserType = 'STAFF'
    GROUP BY u.UserId, u.Email, u.Status, u.FailedLoginAttempts, u.LockedUntilUtc, u.LastLoginAtUtc, sp.StaffProfileId, sp.EmployeeCode, sp.FullName, sp.TitleEn, sp.Department, sp.MfaEnabled, sp.IsActive
    ORDER BY sp.StaffProfileId ASC
  `);
  return apiOk(res.recordset);
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin("staff.manage");
  if (!auth.ok) return auth.response;

  const ip = getClientIp(req);
  if (!(await enforceSharedRateLimit(`admin-staff-create:${auth.session.userId}:${ip}`, 20, 300))) {
    return apiError("RATE_LIMITED", "Too many staff provisioning requests.", 429);
  }

  if (
    !auth.session.permissions.has("roles.manage") ||
    !auth.session.roles.includes("SUPER_ADMIN")
  ) {
    return apiError(
      "FORBIDDEN",
      "Only Super Admin with roles.manage can provision staff roles.",
      403,
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = CreateStaffSchema.safeParse(body);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", "Invalid staff payload.", 400, parsed.error.flatten());
  }

  try {
    const newUserId = await createStaffAccountAdmin({
      ...parsed.data,
      assignedByUserId: auth.session.userId,
    });

    await recordAuditLog({
      actorUserId: auth.session.userId,
      actorRole: auth.session.roles[0],
      action: "STAFF_CREATED",
      entityType: "USER",
      entityId: newUserId,
      after: { email: parsed.data.email, roleCode: parsed.data.roleCode },
      ipAddress: getClientIp(req),
    });

    return apiOk({ userId: newUserId }, 201);
  } catch {
    return apiError(
      "STAFF_CREATE_FAILED",
      "Could not create staff user (check duplicate email or code).",
      409,
    );
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdmin("staff.manage");
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = StaffActionSchema.safeParse(body);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", "Invalid staff action.", 400, parsed.error.flatten());
  }

  try {
    const result = await mutateStaffGovernanceAdmin({
      actorUserId: auth.session.userId,
      actorRoles: auth.session.roles,
      actorHasRolesManage: auth.session.permissions.has("roles.manage"),
      targetUserId: parsed.data.targetUserId,
      action: parsed.data.action,
      roleCode: parsed.data.action === "UPDATE_ROLE" ? parsed.data.roleCode : undefined,
      department: parsed.data.action === "UPDATE_ROLE" ? parsed.data.department : undefined,
      titleEn: parsed.data.action === "UPDATE_ROLE" ? parsed.data.titleEn : undefined,
      newPassword: parsed.data.action === "RESET_PASSWORD" ? parsed.data.newPassword : undefined,
    });

    await recordAuditLog({
      actorUserId: auth.session.userId,
      actorRole: auth.session.roles[0],
      action: `STAFF_${parsed.data.action}`,
      entityType: "USER",
      entityId: result.targetUserId,
      before: result.before,
      after: result.after,
      ipAddress: getClientIp(req),
    });

    return apiOk({ applied: parsed.data.action, after: result.after });
  } catch (err) {
    if (err instanceof StaffGovernanceError) {
      return apiError(err.code, err.message, err.status);
    }
    throw err;
  }
}
