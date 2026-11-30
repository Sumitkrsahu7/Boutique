import { NextRequest } from "next/server";
import { z } from "zod";
import {
  apiError,
  apiOk,
  enforceSharedRateLimit,
  getClientIp,
  recordAuditLog,
  requireAdminAllowUnenrolled,
} from "@/backend/auth/guards";
import { rotateCurrentSessionToken } from "@/backend/auth/session";
import {
  StaffGovernanceError,
  rotateOwnStaffPasswordAdmin,
} from "@/database/repositories/admin.repository";

const ChangePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(12).max(128),
});

export async function POST(req: NextRequest) {
  const auth = await requireAdminAllowUnenrolled();
  if (!auth.ok) return auth.response;

  const ip = getClientIp(req);
  if (
    !(await enforceSharedRateLimit(`admin-pw-change:${auth.session.userId}`, 5, 300)) ||
    !(await enforceSharedRateLimit(`admin-pw-change:${auth.session.userId}:${ip}`, 5, 300))
  ) {
    return apiError("RATE_LIMITED", "Too many password change attempts. Please wait.", 429);
  }

  const body = await req.json().catch(() => null);
  const parsed = ChangePasswordSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(
      "VALIDATION_ERROR",
      "Provide currentPassword and a newPassword of at least 12 characters.",
      400,
      parsed.error.flatten(),
    );
  }

  try {
    await rotateOwnStaffPasswordAdmin({
      userId: auth.session.userId,
      currentSessionId: auth.session.sessionId,
      currentPassword: parsed.data.currentPassword,
      newPassword: parsed.data.newPassword,
    });

    await rotateCurrentSessionToken("ADMIN", auth.session.sessionId);

    await recordAuditLog({
      actorUserId: auth.session.userId,
      actorRole: auth.session.roles[0],
      action: "STAFF_SELF_PASSWORD_CHANGED",
      entityType: "USER",
      entityId: auth.session.userId,
      after: { otherSessionsRevoked: true, currentSessionRotated: true },
      ipAddress: ip,
    });

    return apiOk({ passwordUpdated: true });
  } catch (err) {
    if (err instanceof StaffGovernanceError) {
      await recordAuditLog({
        actorUserId: auth.session.userId,
        actorRole: auth.session.roles[0],
        action: "STAFF_SELF_PASSWORD_CHANGE_FAILED",
        entityType: "USER",
        entityId: auth.session.userId,
        after: { code: err.code },
        ipAddress: ip,
      });
      return apiError(err.code, err.message, err.status);
    }
    throw err;
  }
}
