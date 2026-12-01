import { getDbPool, sql } from "@/database/connection/pool";
import { AppDatabaseError, withTransaction } from "@/database/connection/tx";
import {
  DUMMY_SCRYPT_HASH,
  constantTimeEqualHex,
  decryptMfaSecret,
  generateNumericOtp,
  hmacOtpCode,
  verifyPasswordScryptAsync,
  verifyTotpCodeWithStep,
} from "@/backend/auth/crypto";

export async function requestOtpChallenge(params: {
  identifier: string;
  purpose: "LOGIN_OTP" | "REGISTER_OTP" | "EMAIL_VERIFY" | "ACCOUNT_RECOVERY";
  requestIp: string;
}): Promise<
  { ok: true; otpCode: string; cooldownSeconds: number } | { ok: false; retryAfterSeconds: number }
> {
  const normalized = params.identifier.trim().toLowerCase();

  return withTransaction(async (tx) => {
    const recentRes = await new sql.Request(tx).input("Identifier", sql.NVarChar(254), normalized)
      .query<{ ResendCooldownUntilUtc: Date }>(`
        SELECT TOP 1 ResendCooldownUntilUtc
        FROM dbo.AuthChallenges WITH (UPDLOCK, HOLDLOCK)
        WHERE Identifier = @Identifier
        ORDER BY CreatedAtUtc DESC
      `);

    const latest = recentRes.recordset[0];
    if (latest && latest.ResendCooldownUntilUtc.getTime() > Date.now()) {
      const waitSec = Math.ceil((latest.ResendCooldownUntilUtc.getTime() - Date.now()) / 1000);
      return { ok: false, retryAfterSeconds: waitSec };
    }

    const otpCode = generateNumericOtp(6);
    const codeHash = hmacOtpCode(normalized, params.purpose, otpCode);
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes
    const cooldownUntil = new Date(Date.now() + 60 * 1000); // 60 seconds

    const userRes = await new sql.Request(tx)
      .input("Identifier", sql.NVarChar(254), normalized)
      .query<{ UserId: number }>(
        "SELECT TOP 1 UserId FROM dbo.Users WHERE MobileE164 = @Identifier OR Email = @Identifier",
      );

    await new sql.Request(tx)
      .input("UserId", sql.BigInt, userRes.recordset[0]?.UserId ?? null)
      .input("Purpose", sql.VarChar(30), params.purpose)
      .input("Identifier", sql.NVarChar(254), normalized)
      .input("CodeHash", sql.Char(64), codeHash)
      .input("ResendCooldownUntilUtc", sql.DateTime2(3), cooldownUntil)
      .input("ExpiresAtUtc", sql.DateTime2(3), expiresAt)
      .input("RequestIp", sql.VarChar(45), params.requestIp).query(`
        INSERT INTO dbo.AuthChallenges (UserId, Purpose, Identifier, CodeHash, ResendCooldownUntilUtc, ExpiresAtUtc, RequestIp)
        VALUES (@UserId, @Purpose, @Identifier, @CodeHash, @ResendCooldownUntilUtc, @ExpiresAtUtc, @RequestIp)
      `);

    return { ok: true, otpCode, cooldownSeconds: 60 };
  }, "SERIALIZABLE");
}

export async function verifyOtpChallenge(params: {
  identifier: string;
  purpose: "LOGIN_OTP" | "REGISTER_OTP" | "EMAIL_VERIFY" | "ACCOUNT_RECOVERY";
  code: string;
}): Promise<{ ok: true; userId: number | null } | { ok: false; code: string; message: string }> {
  const normalized = params.identifier.trim().toLowerCase();

  return withTransaction(async (tx) => {
    const res = await new sql.Request(tx)
      .input("Identifier", sql.NVarChar(254), normalized)
      .input("Purpose", sql.VarChar(30), params.purpose).query<{
      ChallengeId: number;
      UserId: number | null;
      CodeHash: string;
      Attempts: number;
      MaxAttempts: number;
      ExpiresAtUtc: Date;
      ConsumedAtUtc: Date | null;
    }>(`
        SELECT TOP 1 ChallengeId, UserId, CodeHash, Attempts, MaxAttempts, ExpiresAtUtc, ConsumedAtUtc
        FROM dbo.AuthChallenges WITH (UPDLOCK, HOLDLOCK)
        WHERE Identifier = @Identifier AND Purpose = @Purpose
        ORDER BY CreatedAtUtc DESC
      `);

    const ch = res.recordset[0];
    if (!ch || ch.ConsumedAtUtc !== null) {
      return { ok: false, code: "OTP_INVALID", message: "No active verification challenge found." };
    }
    if (ch.ExpiresAtUtc.getTime() < Date.now()) {
      return {
        ok: false,
        code: "OTP_EXPIRED",
        message: "Verification code expired. Request a new one.",
      };
    }
    if (ch.Attempts >= ch.MaxAttempts) {
      return {
        ok: false,
        code: "OTP_LOCKED",
        message: "Maximum verification attempts exceeded. Request a new code.",
      };
    }

    const candidateHash = hmacOtpCode(normalized, params.purpose, params.code);
    if (!constantTimeEqualHex(candidateHash, ch.CodeHash)) {
      await new sql.Request(tx)
        .input("ChallengeId", sql.BigInt, ch.ChallengeId)
        .query(
          "UPDATE dbo.AuthChallenges SET Attempts = Attempts + 1 WHERE ChallengeId = @ChallengeId",
        );
      return { ok: false, code: "OTP_MISMATCH", message: "Incorrect verification code." };
    }

    await new sql.Request(tx)
      .input("ChallengeId", sql.BigInt, ch.ChallengeId)
      .query(
        "UPDATE dbo.AuthChallenges SET ConsumedAtUtc = SYSUTCDATETIME() WHERE ChallengeId = @ChallengeId",
      );

    return { ok: true, userId: ch.UserId };
  }, "SERIALIZABLE");
}

export async function findOrCreateCustomerAccount(params: {
  channel: "MOBILE" | "EMAIL";
  identifier: string;
  fullName?: string;
  email?: string;
  consentAccepted?: boolean;
  preferredLocale?: "en" | "hi";
  requireNewUser?: boolean;
}): Promise<{ userId: number; customerProfileId: number; isNew: boolean }> {
  const normalized = params.identifier.trim().toLowerCase();

  return withTransaction(async (tx) => {
    // Only match on the verified channel column to prevent unverified-email pre-account takeover (AUD-005)
    const lookupSql =
      params.channel === "MOBILE"
        ? `
          SELECT TOP 1 u.UserId, cp.CustomerProfileId, u.Status
          FROM dbo.Users u WITH (UPDLOCK, HOLDLOCK)
          INNER JOIN dbo.CustomerProfiles cp ON cp.UserId = u.UserId
          WHERE u.UserType = 'CUSTOMER' AND u.MobileE164 = @Identifier
        `
        : `
          SELECT TOP 1 u.UserId, cp.CustomerProfileId, u.Status
          FROM dbo.Users u WITH (UPDLOCK, HOLDLOCK)
          INNER JOIN dbo.CustomerProfiles cp ON cp.UserId = u.UserId
          WHERE u.UserType = 'CUSTOMER' AND u.Email = @Identifier AND u.EmailVerified = 1
        `;

    const existing = await new sql.Request(tx)
      .input("Identifier", sql.NVarChar(254), normalized)
      .query<{ UserId: number; CustomerProfileId: number; Status: string }>(lookupSql);

    const row = existing.recordset[0];
    if (row) {
      if (params.requireNewUser) {
        throw new AppDatabaseError(
          "ONBOARDING_ALREADY_COMPLETED",
          "Account onboarding has already been completed. Please sign in normally.",
        );
      }
      if (row.Status !== "ACTIVE") {
        throw new AppDatabaseError("ACCOUNT_LOCKED", "Account is currently inactive or locked.");
      }
      await new sql.Request(tx)
        .input("UserId", sql.BigInt, row.UserId)
        .input("IsMobile", sql.Bit, params.channel === "MOBILE" ? 1 : 0).query(`
          UPDATE dbo.Users
          SET MobileVerified = CASE WHEN @IsMobile = 1 THEN 1 ELSE MobileVerified END,
              EmailVerified = CASE WHEN @IsMobile = 0 THEN 1 ELSE EmailVerified END,
              LastLoginAtUtc = SYSUTCDATETIME(),
              UpdatedAtUtc = SYSUTCDATETIME()
          WHERE UserId = @UserId
        `);
      return { userId: row.UserId, customerProfileId: row.CustomerProfileId, isNew: false };
    }

    if (!params.consentAccepted) {
      throw new AppDatabaseError("CONSENT_REQUIRED", "CONSENT_REQUIRED");
    }

    // Prevent staff/customer email collision (UX_Users_Email) or cross-linking staff accounts
    if (params.channel === "EMAIL") {
      const emailTaken = await new sql.Request(tx)
        .input("Identifier", sql.NVarChar(254), normalized)
        .query<{ UserId: number; UserType: string }>(
          "SELECT TOP 1 UserId, UserType FROM dbo.Users WITH (UPDLOCK, HOLDLOCK) WHERE Email = @Identifier",
        );
      if (emailTaken.recordset[0]) {
        throw new AppDatabaseError(
          "EMAIL_ACCOUNT_CONFLICT",
          "Unable to complete registration with this email address. Please sign in with mobile OTP or contact boutique support.",
        );
      }
    }

    const mobile = params.channel === "MOBILE" ? normalized : null;
    // Never bind an unverified email onto Users.Email during MOBILE signup (prevents pre-takeover & UX_Users_Email squatting)
    const email = params.channel === "EMAIL" ? normalized : null;
    const unverifiedContactNote =
      params.channel === "MOBILE" && params.email?.trim()
        ? `Unverified contact email provided at registration: ${params.email.trim().toLowerCase()}`
        : null;

    const insUser = await new sql.Request(tx)
      .input("Email", sql.NVarChar(254), email)
      .input("MobileE164", sql.VarChar(20), mobile)
      .input("EmailVerified", sql.Bit, params.channel === "EMAIL" ? 1 : 0)
      .input("MobileVerified", sql.Bit, params.channel === "MOBILE" ? 1 : 0)
      .input("PreferredLocale", sql.VarChar(5), params.preferredLocale ?? "en").query<{
      UserId: number;
    }>(`
        INSERT INTO dbo.Users (UserType, Email, EmailVerified, MobileE164, MobileVerified, PreferredLocale, ConsentAcceptedAtUtc, LastLoginAtUtc)
        OUTPUT INSERTED.UserId
        VALUES ('CUSTOMER', @Email, @EmailVerified, @MobileE164, @MobileVerified, @PreferredLocale, SYSUTCDATETIME(), SYSUTCDATETIME())
      `);
    const userId = insUser.recordset[0]!.UserId;

    const insProfile = await new sql.Request(tx)
      .input("UserId", sql.BigInt, userId)
      .input("FullName", sql.NVarChar(150), params.fullName?.trim() || "Valued Patron")
      .input("Notes", sql.NVarChar(1000), unverifiedContactNote).query<{
      CustomerProfileId: number;
    }>(`
        INSERT INTO dbo.CustomerProfiles (UserId, FullName, Notes)
        OUTPUT INSERTED.CustomerProfileId
        VALUES (@UserId, @FullName, @Notes)
      `);

    await new sql.Request(tx)
      .input("UserId", sql.BigInt, userId)
      .query("INSERT INTO dbo.NotificationPreferences (UserId) VALUES (@UserId)");

    return {
      userId,
      customerProfileId: insProfile.recordset[0]!.CustomerProfileId,
      isNew: true,
    };
  });
}

async function recordFailedStaffAttempt(
  pool: Awaited<ReturnType<typeof getDbPool>>,
  userId: number,
): Promise<void> {
  await pool.request().input("UserId", sql.BigInt, userId).query(`
      UPDATE dbo.Users
      SET FailedLoginAttempts = FailedLoginAttempts + 1,
          LockedUntilUtc = CASE
            WHEN FailedLoginAttempts + 1 >= 5 THEN DATEADD(MINUTE, 15, SYSUTCDATETIME())
            ELSE LockedUntilUtc
          END,
          UpdatedAtUtc = SYSUTCDATETIME()
      WHERE UserId = @UserId
    `);
}

export async function authenticateStaffLogin(params: {
  email: string;
  password: string;
  totpCode?: string;
}): Promise<
  | { ok: true; userId: number; mfaVerified: boolean; roles: string[] }
  | { ok: false; code: string; message: string; status: number }
> {
  const pool = await getDbPool();
  const email = params.email.trim().toLowerCase();

  const res = await pool.request().input("Email", sql.NVarChar(254), email).query<{
    UserId: number;
    PasswordHash: string | null;
    Status: string;
    FailedLoginAttempts: number;
    LockedUntilUtc: Date | null;
    MfaEnabled: boolean;
    MfaSecretEncrypted: string | null;
    LastUsedTotpStep: number | null;
    StaffActive: boolean;
  }>(`
      SELECT TOP 1
        u.UserId, u.PasswordHash, u.Status, u.FailedLoginAttempts, u.LockedUntilUtc,
        sp.MfaEnabled, sp.MfaSecretEncrypted, sp.LastUsedTotpStep, sp.IsActive AS StaffActive
      FROM dbo.Users u
      INNER JOIN dbo.StaffProfiles sp ON sp.UserId = u.UserId
      WHERE u.UserType = 'STAFF' AND u.Email = @Email
    `);

  const staff = res.recordset[0];
  const hashToVerify = staff?.PasswordHash ?? DUMMY_SCRYPT_HASH;
  const validPw = await verifyPasswordScryptAsync(params.password, hashToVerify);

  if (!staff || !staff.PasswordHash || !staff.StaffActive || staff.Status !== "ACTIVE") {
    return {
      ok: false,
      code: "INVALID_CREDENTIALS",
      message: "Invalid staff credentials.",
      status: 401,
    };
  }

  if (staff.LockedUntilUtc && staff.LockedUntilUtc.getTime() > Date.now()) {
    return {
      ok: false,
      code: "ACCOUNT_LOCKED",
      message: "Account temporarily locked due to failed attempts.",
      status: 423,
    };
  }

  if (!validPw) {
    await recordFailedStaffAttempt(pool, staff.UserId);
    return {
      ok: false,
      code: "INVALID_CREDENTIALS",
      message: "Invalid staff credentials.",
      status: 401,
    };
  }

  let mfaVerified = false;
  let acceptedTotpStep: number | null = null;
  if (staff.MfaEnabled) {
    if (!params.totpCode) {
      return {
        ok: false,
        code: "MFA_REQUIRED",
        message: "6-digit authenticator code required.",
        status: 401,
      };
    }
    if (!staff.MfaSecretEncrypted) {
      return {
        ok: false,
        code: "MFA_MISCONFIGURED",
        message: "MFA secret unavailable.",
        status: 500,
      };
    }
    const secret = decryptMfaSecret(staff.MfaSecretEncrypted);
    const totpCheck = verifyTotpCodeWithStep(secret, params.totpCode);
    if (!totpCheck.valid) {
      await recordFailedStaffAttempt(pool, staff.UserId);
      return {
        ok: false,
        code: "INVALID_MFA",
        message: "Invalid authenticator code.",
        status: 401,
      };
    }
    if (staff.LastUsedTotpStep !== null && totpCheck.step <= Number(staff.LastUsedTotpStep)) {
      return {
        ok: false,
        code: "MFA_CODE_REPLAYED",
        message: "This authenticator code was already used. Wait for the next 30-second code.",
        status: 401,
      };
    }
    acceptedTotpStep = totpCheck.step;
    mfaVerified = true;
  }

  await pool
    .request()
    .input("UserId", sql.BigInt, staff.UserId)
    .input("TotpStep", sql.BigInt, acceptedTotpStep).query(`
      UPDATE dbo.Users
      SET FailedLoginAttempts = 0, LockedUntilUtc = NULL, LastLoginAtUtc = SYSUTCDATETIME()
      WHERE UserId = @UserId;
      IF @TotpStep IS NOT NULL
        UPDATE dbo.StaffProfiles SET LastUsedTotpStep = @TotpStep WHERE UserId = @UserId;
    `);

  const rolesRes = await pool
    .request()
    .input("UserId", sql.BigInt, staff.UserId)
    .query<{ Code: string }>(
      "SELECT r.Code FROM dbo.UserRoles ur INNER JOIN dbo.Roles r ON r.RoleId = ur.RoleId WHERE ur.UserId = @UserId ORDER BY r.Code ASC",
    );

  return {
    ok: true,
    userId: staff.UserId,
    mfaVerified,
    roles: rolesRes.recordset.map((r) => r.Code),
  };
}
