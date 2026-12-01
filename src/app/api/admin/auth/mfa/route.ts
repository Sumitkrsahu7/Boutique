import { NextRequest } from "next/server";
import { z } from "zod";
import {
  decryptMfaSecret,
  encryptMfaSecret,
  generateTotpSecretBase32,
  verifyPasswordScryptAsync,
  verifyTotpCodeWithStep,
} from "@/backend/auth/crypto";
import {
  apiError,
  apiOk,
  enforceSharedRateLimit,
  getClientIp,
  recordAuditLog,
  requireAdmin,
  requireAdminAllowUnenrolled,
  requiresPrivilegedMfa,
} from "@/backend/auth/guards";
import { rotateCurrentSessionToken } from "@/backend/auth/session";
import { getDbPool, sql } from "@/database/connection/pool";
import {
  StaffGovernanceError,
  resetStaffMfaProtectedAdmin,
} from "@/database/repositories/admin.repository";

const InitMfaSchema = z
  .object({
    currentPassword: z.string().min(1).max(128).optional(),
    currentTotpCode: z
      .string()
      .regex(/^\d{6}$/)
      .optional(),
  })
  .optional();

const ConfirmMfaSchema = z.object({
  totpCode: z.string().regex(/^\d{6}$/, "6-digit authenticator code is required."),
});

const ResetMfaSchema = z.object({
  targetUserId: z.number().int().positive(),
});

export async function GET() {
  const auth = await requireAdminAllowUnenrolled();
  if (!auth.ok) return auth.response;

  return apiOk({
    mfaEnabled: auth.session.mfaEnabled,
    mfaVerified: auth.session.mfaVerified,
    mfaRequiredForRole: requiresPrivilegedMfa(auth.session.roles),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireAdminAllowUnenrolled();
  if (!auth.ok) return auth.response;

  const ip = getClientIp(req);
  if (!(await enforceSharedRateLimit(`admin-mfa-init:${auth.session.userId}:${ip}`, 5, 300))) {
    return apiError("RATE_LIMITED", "Too many MFA setup attempts. Please wait.", 429);
  }

  const rawBody = await req.json().catch(() => ({}));
  const parsed = InitMfaSchema.safeParse(rawBody);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", "Invalid MFA setup request.", 400);
  }

  const pool = await getDbPool();
  // If MFA is already enabled, require currentPassword + currentTotpCode before staging rotation
  if (auth.session.mfaEnabled) {
    if (!parsed.data?.currentPassword || !parsed.data?.currentTotpCode) {
      return apiError(
        "REAUTH_REQUIRED",
        "Current password and active 6-digit authenticator code are required to rotate MFA.",
        403,
      );
    }
    const staffRes = await pool.request().input("UserId", sql.BigInt, auth.session.userId).query<{
      PasswordHash: string | null;
      MfaSecretEncrypted: string | null;
    }>(`
        SELECT TOP 1 u.PasswordHash, sp.MfaSecretEncrypted
        FROM dbo.Users u
        INNER JOIN dbo.StaffProfiles sp ON sp.UserId = u.UserId
        WHERE u.UserId = @UserId
      `);
    const row = staffRes.recordset[0];
    if (
      !row?.PasswordHash ||
      !(await verifyPasswordScryptAsync(parsed.data.currentPassword, row.PasswordHash))
    ) {
      return apiError("INVALID_CREDENTIALS", "Current password is incorrect.", 401);
    }
    if (
      !row.MfaSecretEncrypted ||
      !verifyTotpCodeWithStep(decryptMfaSecret(row.MfaSecretEncrypted), parsed.data.currentTotpCode)
        .valid
    ) {
      return apiError("INVALID_MFA", "Current authenticator code is incorrect.", 401);
    }
  }

  const secretBase32 = generateTotpSecretBase32(20);
  const encrypted = encryptMfaSecret(secretBase32);

  await pool
    .request()
    .input("UserId", sql.BigInt, auth.session.userId)
    .input("PendingSecretEnc", sql.NVarChar(512), encrypted).query(`
      UPDATE dbo.StaffProfiles
      SET PendingMfaSecretEncrypted = @PendingSecretEnc,
          UpdatedAtUtc = SYSUTCDATETIME()
      WHERE UserId = @UserId
    `);

  const issuer = encodeURIComponent("AtelierBoutiqueStudio");
  const account = encodeURIComponent(auth.session.email);
  const otpauthUri = `otpauth://totp/${issuer}:${account}?secret=${secretBase32}&issuer=${issuer}&digits=6&period=30`;

  await recordAuditLog({
    actorUserId: auth.session.userId,
    actorRole: auth.session.roles[0],
    action: "STAFF_MFA_SETUP_INITIATED",
    entityType: "USER",
    entityId: auth.session.userId,
    ipAddress: ip,
  });

  return apiOk({
    secretBase32,
    otpauthUri,
  });
}

export async function PUT(req: NextRequest) {
  const auth = await requireAdminAllowUnenrolled();
  if (!auth.ok) return auth.response;

  const ip = getClientIp(req);
  if (!(await enforceSharedRateLimit(`admin-mfa-verify:${auth.session.userId}`, 6, 300))) {
    return apiError("RATE_LIMITED", "Too many MFA verification attempts. Please wait.", 429);
  }

  const body = await req.json().catch(() => null);
  const parsed = ConfirmMfaSchema.safeParse(body);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", "Invalid 6-digit authenticator code.", 400);
  }

  const pool = await getDbPool();
  const res = await pool
    .request()
    .input("UserId", sql.BigInt, auth.session.userId)
    .query<{ PendingMfaSecretEncrypted: string | null; MfaSecretEncrypted: string | null }>(
      "SELECT TOP 1 PendingMfaSecretEncrypted, MfaSecretEncrypted FROM dbo.StaffProfiles WHERE UserId = @UserId",
    );

  const enc = res.recordset[0]?.PendingMfaSecretEncrypted ?? res.recordset[0]?.MfaSecretEncrypted;
  if (!enc) {
    return apiError("MFA_NOT_INITIALIZED", "Generate a TOTP MFA setup key first.", 400);
  }

  let totpCheck: { valid: boolean; step: number | null };
  try {
    const secret = decryptMfaSecret(enc);
    totpCheck = verifyTotpCodeWithStep(secret, parsed.data.totpCode);
  } catch {
    return apiError("MFA_MISCONFIGURED", "Could not decrypt MFA configuration.", 500);
  }

  if (!totpCheck.valid) {
    await recordAuditLog({
      actorUserId: auth.session.userId,
      actorRole: auth.session.roles[0],
      action: "STAFF_MFA_VERIFY_FAILED",
      entityType: "USER",
      entityId: auth.session.userId,
      ipAddress: ip,
    });
    return apiError("INVALID_MFA", "Authenticator verification code is incorrect.", 401);
  }

  await pool
    .request()
    .input("UserId", sql.BigInt, auth.session.userId)
    .input("SessionId", sql.UniqueIdentifier, auth.session.sessionId)
    .input("ActiveSecret", sql.NVarChar(512), enc)
    .input("TotpStep", sql.BigInt, totpCheck.step).query(`
      UPDATE dbo.StaffProfiles
      SET MfaEnabled = 1,
          MfaSecretEncrypted = @ActiveSecret,
          PendingMfaSecretEncrypted = NULL,
          LastUsedTotpStep = @TotpStep,
          UpdatedAtUtc = SYSUTCDATETIME()
      WHERE UserId = @UserId;
      UPDATE dbo.Sessions
      SET MfaVerified = 1
      WHERE SessionId = @SessionId AND UserId = @UserId;
      UPDATE dbo.Sessions
      SET RevokedAtUtc = SYSUTCDATETIME()
      WHERE UserId = @UserId AND SessionScope = 'ADMIN' AND SessionId <> @SessionId AND RevokedAtUtc IS NULL;
    `);

  // Rotate the elevated admin session token to eliminate any pre-MFA session fixation risk
  await rotateCurrentSessionToken("ADMIN", auth.session.sessionId);

  await recordAuditLog({
    actorUserId: auth.session.userId,
    actorRole: auth.session.roles[0],
    action: "STAFF_MFA_ENABLED",
    entityType: "USER",
    entityId: auth.session.userId,
    ipAddress: ip,
  });

  return apiOk({ mfaEnabled: true, mfaVerified: true });
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAdmin("roles.manage");
  if (!auth.ok) return auth.response;

  const ip = getClientIp(req);
  if (!(await enforceSharedRateLimit(`admin-mfa-reset:${auth.session.userId}`, 10, 300))) {
    return apiError("RATE_LIMITED", "Too many MFA reset requests.", 429);
  }

  const body = await req.json().catch(() => null);
  const parsed = ResetMfaSchema.safeParse(body);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", "Valid targetUserId is required.", 400);
  }

  try {
    const result = await resetStaffMfaProtectedAdmin({
      actorUserId: auth.session.userId,
      actorRoles: auth.session.roles,
      targetUserId: parsed.data.targetUserId,
    });

    await recordAuditLog({
      actorUserId: auth.session.userId,
      actorRole: auth.session.roles[0],
      action: "STAFF_MFA_RESET",
      entityType: "USER",
      entityId: result.targetUserId,
      before: result.before,
      after: result.after,
      ipAddress: ip,
    });

    return apiOk({ reset: true });
  } catch (err) {
    if (err instanceof StaffGovernanceError) {
      return apiError(err.code, err.message, err.status);
    }
    throw err;
  }
}
