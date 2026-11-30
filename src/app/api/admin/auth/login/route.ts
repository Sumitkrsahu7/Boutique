import { NextRequest } from "next/server";
import { AdminLoginSchema } from "@/shared/schemas/auth";
import {
  apiError,
  apiOk,
  enforceSharedRateLimit,
  getClientIp,
  recordAuditLog,
} from "@/backend/auth/guards";
import { authenticateStaffLogin } from "@/database/repositories/auth.repository";
import { createSession, setSessionCookie } from "@/backend/auth/session";

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  if (!(await enforceSharedRateLimit(`admin-login:${ip}`, 10, 300))) {
    return apiError("RATE_LIMITED", "Too many login attempts. Please wait.", 429);
  }

  const body = await req.json().catch(() => null);
  const parsed = AdminLoginSchema.safeParse(body);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", "Invalid login payload.", 400, parsed.error.flatten());
  }

  const normalizedEmail = parsed.data.email.trim().toLowerCase();
  if (!(await enforceSharedRateLimit(`admin-login:email:${normalizedEmail}`, 8, 300))) {
    return apiError("RATE_LIMITED", "Too many login attempts for this account. Please wait.", 429);
  }

  const auth = await authenticateStaffLogin({
    email: parsed.data.email,
    password: parsed.data.password,
    totpCode: parsed.data.totpCode,
  });

  if (!auth.ok) {
    await recordAuditLog({
      actorRole: "STAFF",
      action: "STAFF_LOGIN_FAILED",
      entityType: "USER",
      entityId: parsed.data.email,
      after: { code: auth.code },
      ipAddress: ip,
    });
    return apiError(auth.code, auth.message, auth.status);
  }

  const session = await createSession({
    userId: auth.userId,
    scope: "ADMIN",
    mfaVerified: auth.mfaVerified,
    ipAddress: ip,
    userAgent: req.headers.get("user-agent"),
  });

  await setSessionCookie("ADMIN", session.rawToken, session.expiresAt);
  await recordAuditLog({
    actorUserId: auth.userId,
    actorRole: auth.roles[0] ?? "STAFF",
    action: "STAFF_LOGIN_SUCCESS",
    entityType: "USER",
    entityId: auth.userId,
    ipAddress: ip,
  });

  return apiOk({ userId: auth.userId, roles: auth.roles });
}
