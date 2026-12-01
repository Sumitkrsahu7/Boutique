import { getDbPool, sql } from "@/database/connection/pool";
import { withTransaction } from "@/database/connection/tx";
import type { OAuthProvider } from "@/backend/auth/oauth";

export type OAuthAccountOutcome =
  | { ok: true; userId: number; customerProfileId: number; isNew: boolean }
  | {
      ok: false;
      code:
        | "OAUTH_SCHEMA_PENDING"
        | "STAFF_OAUTH_FORBIDDEN"
        | "ACCOUNT_LOCKED"
        | "CONSENT_REQUIRED"
        | "ONBOARDING_ALREADY_COMPLETED"
        | "UNVERIFIED_EXISTING_EMAIL"
        | "MISSING_VERIFIED_EMAIL"
        | "PROVIDER_SUBJECT_CONFLICT";
      message: string;
    };

async function isOAuthTableReady(): Promise<boolean> {
  const pool = await getDbPool();
  const res = await pool
    .request()
    .query<{ ObjId: number | null }>("SELECT OBJECT_ID(N'dbo.UserExternalLogins', N'U') AS ObjId");
  return res.recordset[0]?.ObjId !== null && res.recordset[0]?.ObjId !== undefined;
}

export async function findOrLinkCustomerByOAuth(params: {
  provider: OAuthProvider;
  providerSubject: string;
  providerEmail: string | null;
  providerEmailVerified: boolean;
  fullName: string;
  preferredLocale?: "en" | "hi";
  consentAccepted?: boolean;
  contactEmailFallback?: string | null;
  requireNewUser?: boolean;
}): Promise<OAuthAccountOutcome> {
  if (!(await isOAuthTableReady())) {
    return {
      ok: false,
      code: "OAUTH_SCHEMA_PENDING",
      message:
        "External login database schema migration (007_oauth_external_logins.sql) has not been applied yet.",
    };
  }

  const cleanEmail = params.providerEmail ? params.providerEmail.trim().toLowerCase() : null;
  const fallbackNote = params.contactEmailFallback?.trim()
    ? `Unverified contact email provided during ${params.provider} signup: ${params.contactEmailFallback.trim().toLowerCase()}`
    : null;

  return withTransaction(async (tx) => {
    // 1. Existing external link lookup by (Provider, ProviderSubject)
    const linkedRes = await new sql.Request(tx)
      .input("Provider", sql.VarChar(20), params.provider)
      .input("Subject", sql.VarChar(255), params.providerSubject).query<{
      ExternalLoginId: number;
      UserId: number;
      UserType: string;
      Status: string;
      CustomerProfileId: number | null;
    }>(`
        SELECT TOP 1
          uel.ExternalLoginId,
          u.UserId,
          u.UserType,
          u.Status,
          cp.CustomerProfileId
        FROM dbo.UserExternalLogins uel WITH (UPDLOCK, HOLDLOCK)
        INNER JOIN dbo.Users u WITH (UPDLOCK, HOLDLOCK) ON u.UserId = uel.UserId
        LEFT JOIN dbo.CustomerProfiles cp ON cp.UserId = u.UserId
        WHERE uel.Provider = @Provider
          AND uel.ProviderSubject = @Subject
          AND uel.RevokedAtUtc IS NULL
      `);

    const linked = linkedRes.recordset[0];
    if (linked) {
      if (params.requireNewUser) {
        return {
          ok: false,
          code: "ONBOARDING_ALREADY_COMPLETED",
          message: "Social sign-in onboarding is already completed. Please sign in normally.",
        };
      }
      if (linked.UserType !== "CUSTOMER" || !linked.CustomerProfileId) {
        return {
          ok: false,
          code: "STAFF_OAUTH_FORBIDDEN",
          message: "Staff accounts cannot sign in with customer social login.",
        };
      }
      if (linked.Status !== "ACTIVE") {
        return {
          ok: false,
          code: "ACCOUNT_LOCKED",
          message: "Account is currently inactive or locked.",
        };
      }
      await new sql.Request(tx)
        .input("ExtId", sql.BigInt, linked.ExternalLoginId)
        .input("UserId", sql.BigInt, linked.UserId)
        .input("Email", sql.NVarChar(254), cleanEmail)
        .input("EmailVerified", sql.Bit, params.providerEmailVerified ? 1 : 0).query(`
          UPDATE dbo.UserExternalLogins
          SET LastUsedAtUtc = SYSUTCDATETIME(),
              ProviderEmail = COALESCE(@Email, ProviderEmail),
              ProviderEmailVerified = CASE WHEN @EmailVerified = 1 THEN 1 ELSE ProviderEmailVerified END,
              UpdatedAtUtc = SYSUTCDATETIME()
          WHERE ExternalLoginId = @ExtId;

          UPDATE dbo.Users
          SET LastLoginAtUtc = SYSUTCDATETIME(),
              UpdatedAtUtc = SYSUTCDATETIME()
          WHERE UserId = @UserId;
        `);
      return {
        ok: true,
        userId: linked.UserId,
        customerProfileId: linked.CustomerProfileId,
        isNew: false,
      };
    }

    // 2. Safe matching by verified email only
    if (cleanEmail) {
      const emailUserRes = await new sql.Request(tx).input("Email", sql.NVarChar(254), cleanEmail)
        .query<{
        UserId: number;
        UserType: string;
        Status: string;
        EmailVerified: boolean;
        CustomerProfileId: number | null;
      }>(`
          SELECT TOP 1
            u.UserId, u.UserType, u.Status, u.EmailVerified, cp.CustomerProfileId
          FROM dbo.Users u WITH (UPDLOCK, HOLDLOCK)
          LEFT JOIN dbo.CustomerProfiles cp ON cp.UserId = u.UserId
          WHERE u.Email = @Email
        `);

      const matched = emailUserRes.recordset[0];
      if (matched) {
        if (matched.UserType !== "CUSTOMER" || !matched.CustomerProfileId) {
          return {
            ok: false,
            code: "STAFF_OAUTH_FORBIDDEN",
            message: "Staff accounts cannot be linked or accessed through customer social login.",
          };
        }
        if (matched.Status !== "ACTIVE") {
          return {
            ok: false,
            code: "ACCOUNT_LOCKED",
            message: "Account is currently inactive or locked.",
          };
        }
        if (!params.providerEmailVerified || !matched.EmailVerified) {
          return {
            ok: false,
            code: "UNVERIFIED_EXISTING_EMAIL",
            message:
              "Please sign in using Mobile or Email OTP first, then link your social account safely from My Account.",
          };
        }

        // Verify this customer doesn't already hold a different active subject for this provider
        const existingProviderForUser = await new sql.Request(tx)
          .input("UserId", sql.BigInt, matched.UserId)
          .input("Provider", sql.VarChar(20), params.provider).query<{ ExternalLoginId: number }>(`
            SELECT TOP 1 ExternalLoginId
            FROM dbo.UserExternalLogins WITH (UPDLOCK, HOLDLOCK)
            WHERE UserId = @UserId AND Provider = @Provider AND RevokedAtUtc IS NULL
          `);
        if (existingProviderForUser.recordset[0]) {
          return {
            ok: false,
            code: "PROVIDER_SUBJECT_CONFLICT",
            message: `Another ${params.provider} account is already linked to this profile.`,
          };
        }

        await new sql.Request(tx)
          .input("UserId", sql.BigInt, matched.UserId)
          .input("Provider", sql.VarChar(20), params.provider)
          .input("Subject", sql.VarChar(255), params.providerSubject)
          .input("Email", sql.NVarChar(254), cleanEmail)
          .input("EmailVerified", sql.Bit, params.providerEmailVerified ? 1 : 0).query(`
            INSERT INTO dbo.UserExternalLogins
              (UserId, Provider, ProviderSubject, ProviderEmail, ProviderEmailVerified, LastUsedAtUtc)
            VALUES
              (@UserId, @Provider, @Subject, @Email, @EmailVerified, SYSUTCDATETIME());

            UPDATE dbo.Users
            SET LastLoginAtUtc = SYSUTCDATETIME(),
                UpdatedAtUtc = SYSUTCDATETIME()
            WHERE UserId = @UserId;
          `);

        return {
          ok: true,
          userId: matched.UserId,
          customerProfileId: matched.CustomerProfileId,
          isNew: false,
        };
      }
    }

    // 3. Brand-new customer onboarding requires explicit DPDP consent (and safe handling if email missing)
    if (!params.consentAccepted) {
      return {
        ok: false,
        code: "CONSENT_REQUIRED",
        message: "DPDP Privacy Policy consent is required before creating your account.",
      };
    }

    // Only bind Users.Email if provider verified the email; Facebook phone-only accounts stay NULL on Users.Email
    const trustedEmail = cleanEmail && params.providerEmailVerified ? cleanEmail : null;
    if (!trustedEmail && params.provider === "GOOGLE") {
      return {
        ok: false,
        code: "MISSING_VERIFIED_EMAIL",
        message: "Google sign-in requires a verified email address.",
      };
    }

    const insUser = await new sql.Request(tx)
      .input("Email", sql.NVarChar(254), trustedEmail)
      .input("EmailVerified", sql.Bit, trustedEmail ? 1 : 0)
      .input("Locale", sql.VarChar(5), params.preferredLocale ?? "en").query<{ UserId: number }>(`
        INSERT INTO dbo.Users
          (UserType, Email, EmailVerified, MobileVerified, PreferredLocale, ConsentAcceptedAtUtc, LastLoginAtUtc)
        OUTPUT INSERTED.UserId
        VALUES
          ('CUSTOMER', @Email, @EmailVerified, 0, @Locale, SYSUTCDATETIME(), SYSUTCDATETIME())
      `);
    const userId = insUser.recordset[0]!.UserId;

    const insProfile = await new sql.Request(tx)
      .input("UserId", sql.BigInt, userId)
      .input("FullName", sql.NVarChar(150), params.fullName.trim() || "Valued Patron")
      .input("Notes", sql.NVarChar(1000), fallbackNote).query<{ CustomerProfileId: number }>(`
        INSERT INTO dbo.CustomerProfiles (UserId, FullName, PreferredCommunication, Notes)
        OUTPUT INSERTED.CustomerProfileId
        VALUES (@UserId, @FullName, 'EMAIL', @Notes)
      `);

    await new sql.Request(tx)
      .input("UserId", sql.BigInt, userId)
      .query("INSERT INTO dbo.NotificationPreferences (UserId) VALUES (@UserId)");

    await new sql.Request(tx)
      .input("UserId", sql.BigInt, userId)
      .input("Provider", sql.VarChar(20), params.provider)
      .input("Subject", sql.VarChar(255), params.providerSubject)
      .input("Email", sql.NVarChar(254), cleanEmail)
      .input("EmailVerified", sql.Bit, params.providerEmailVerified ? 1 : 0).query(`
        INSERT INTO dbo.UserExternalLogins
          (UserId, Provider, ProviderSubject, ProviderEmail, ProviderEmailVerified, LastUsedAtUtc)
        VALUES
          (@UserId, @Provider, @Subject, @Email, @EmailVerified, SYSUTCDATETIME())
      `);

    return {
      ok: true,
      userId,
      customerProfileId: insProfile.recordset[0]!.CustomerProfileId,
      isNew: true,
    };
  }, "SERIALIZABLE");
}

export async function linkExternalLoginForCustomer(params: {
  userId: number;
  provider: OAuthProvider;
  providerSubject: string;
  providerEmail: string | null;
  providerEmailVerified: boolean;
}): Promise<{ ok: true } | { ok: false; code: string; message: string }> {
  if (!(await isOAuthTableReady())) {
    return {
      ok: false,
      code: "OAUTH_SCHEMA_PENDING",
      message: "External login schema migration (007) has not been applied yet.",
    };
  }

  return withTransaction(async (tx) => {
    const userRes = await new sql.Request(tx)
      .input("UserId", sql.BigInt, params.userId)
      .query<{ UserType: string; Status: string }>(
        "SELECT TOP 1 UserType, Status FROM dbo.Users WITH (UPDLOCK, HOLDLOCK) WHERE UserId = @UserId",
      );
    const user = userRes.recordset[0];
    if (!user || user.UserType !== "CUSTOMER" || user.Status !== "ACTIVE") {
      return { ok: false, code: "FORBIDDEN", message: "Only active customers can link logins." };
    }

    const dupSub = await new sql.Request(tx)
      .input("Provider", sql.VarChar(20), params.provider)
      .input("Subject", sql.VarChar(255), params.providerSubject)
      .query<{ UserId: number }>(
        "SELECT TOP 1 UserId FROM dbo.UserExternalLogins WITH (UPDLOCK, HOLDLOCK) WHERE Provider = @Provider AND ProviderSubject = @Subject AND RevokedAtUtc IS NULL",
      );
    if (dupSub.recordset[0] && dupSub.recordset[0].UserId !== params.userId) {
      return {
        ok: false,
        code: "PROVIDER_SUBJECT_CONFLICT",
        message: "This social account is already linked to a different customer profile.",
      };
    }

    const existingOwn = await new sql.Request(tx)
      .input("UserId", sql.BigInt, params.userId)
      .input("Provider", sql.VarChar(20), params.provider)
      .query<{ ExternalLoginId: number }>(
        "SELECT TOP 1 ExternalLoginId FROM dbo.UserExternalLogins WITH (UPDLOCK, HOLDLOCK) WHERE UserId = @UserId AND Provider = @Provider AND RevokedAtUtc IS NULL",
      );

    if (existingOwn.recordset[0]) {
      return { ok: true };
    }

    await new sql.Request(tx)
      .input("UserId", sql.BigInt, params.userId)
      .input("Provider", sql.VarChar(20), params.provider)
      .input("Subject", sql.VarChar(255), params.providerSubject)
      .input(
        "Email",
        sql.NVarChar(254),
        params.providerEmail ? params.providerEmail.trim().toLowerCase() : null,
      )
      .input("EmailVerified", sql.Bit, params.providerEmailVerified ? 1 : 0).query(`
        INSERT INTO dbo.UserExternalLogins
          (UserId, Provider, ProviderSubject, ProviderEmail, ProviderEmailVerified, LastUsedAtUtc)
        VALUES
          (@UserId, @Provider, @Subject, @Email, @EmailVerified, SYSUTCDATETIME())
      `);

    return { ok: true };
  }, "SERIALIZABLE");
}

export async function listCustomerExternalLogins(userId: number): Promise<
  Array<{
    ExternalLoginId: number;
    Provider: OAuthProvider;
    ProviderEmail: string | null;
    LinkedAtUtc: string;
    LastUsedAtUtc: string | null;
  }>
> {
  if (!(await isOAuthTableReady())) {
    return [];
  }
  const pool = await getDbPool();
  const res = await pool.request().input("UserId", sql.BigInt, userId).query<{
    ExternalLoginId: number;
    Provider: OAuthProvider;
    ProviderEmail: string | null;
    LinkedAtUtc: Date;
    LastUsedAtUtc: Date | null;
  }>(`
      SELECT ExternalLoginId, Provider, ProviderEmail, LinkedAtUtc, LastUsedAtUtc
      FROM dbo.UserExternalLogins
      WHERE UserId = @UserId AND RevokedAtUtc IS NULL
      ORDER BY LinkedAtUtc DESC
    `);

  return res.recordset.map((r) => ({
    ExternalLoginId: r.ExternalLoginId,
    Provider: r.Provider,
    ProviderEmail: r.ProviderEmail,
    LinkedAtUtc: r.LinkedAtUtc.toISOString(),
    LastUsedAtUtc: r.LastUsedAtUtc ? r.LastUsedAtUtc.toISOString() : null,
  }));
}

export async function unlinkCustomerExternalLogin(params: {
  userId: number;
  provider: OAuthProvider;
}): Promise<{ ok: true } | { ok: false; code: string; status: number; message: string }> {
  if (!(await isOAuthTableReady())) {
    return {
      ok: false,
      code: "OAUTH_SCHEMA_PENDING",
      status: 503,
      message: "External login schema is not enabled in this database.",
    };
  }

  return withTransaction(async (tx) => {
    const stateRes = await new sql.Request(tx)
      .input("UserId", sql.BigInt, params.userId)
      .input("Provider", sql.VarChar(20), params.provider).query<{
      MobileVerified: boolean;
      EmailVerified: boolean;
      OtherExternalCount: number;
      TargetCount: number;
    }>(`
        SELECT TOP 1
          u.MobileVerified,
          u.EmailVerified,
          (SELECT COUNT(*) FROM dbo.UserExternalLogins x WITH (UPDLOCK, HOLDLOCK)
           WHERE x.UserId = u.UserId AND x.RevokedAtUtc IS NULL AND x.Provider <> @Provider) AS OtherExternalCount,
          (SELECT COUNT(*) FROM dbo.UserExternalLogins y WITH (UPDLOCK, HOLDLOCK)
           WHERE y.UserId = u.UserId AND y.RevokedAtUtc IS NULL AND y.Provider = @Provider) AS TargetCount
        FROM dbo.Users u WITH (UPDLOCK, HOLDLOCK)
        WHERE u.UserId = @UserId
      `);

    const st = stateRes.recordset[0];
    if (!st || st.TargetCount === 0) {
      return {
        ok: false,
        code: "NOT_FOUND",
        status: 404,
        message: "This login method is not currently linked.",
      };
    }

    if (!st.MobileVerified && !st.EmailVerified && st.OtherExternalCount === 0) {
      return {
        ok: false,
        code: "LAST_AUTH_METHOD",
        status: 409,
        message:
          "Cannot unlink your only remaining sign-in method. Link another sign-in option or verified contact method first.",
      };
    }

    await new sql.Request(tx)
      .input("UserId", sql.BigInt, params.userId)
      .input("Provider", sql.VarChar(20), params.provider).query(`
        UPDATE dbo.UserExternalLogins
        SET RevokedAtUtc = SYSUTCDATETIME(),
            UpdatedAtUtc = SYSUTCDATETIME()
        WHERE UserId = @UserId AND Provider = @Provider AND RevokedAtUtc IS NULL
      `);

    return { ok: true };
  }, "SERIALIZABLE");
}
