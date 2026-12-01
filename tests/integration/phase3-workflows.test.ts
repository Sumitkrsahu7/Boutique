import crypto from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { closeDbPool, getDbPool, sql } from "@/database/connection/pool";
import { hashPasswordScrypt } from "@/backend/auth/crypto";
import { signOtpOnboardingToken, verifyOtpOnboardingToken } from "@/backend/auth/onboarding";
import {
  assertIsolatedTestDatabase,
  loadEnvLocalPreservingOverrides,
} from "@/database/connection/env-loader";
import { getAdminDashboardMetrics } from "@/database/repositories/admin.repository";
import {
  authenticateStaffLogin,
  findOrCreateCustomerAccount,
  requestOtpChallenge,
  verifyOtpChallenge,
} from "@/database/repositories/auth.repository";

loadEnvLocalPreservingOverrides();
const hasDbPassword = Boolean(process.env.DB_PASSWORD);
if (hasDbPassword) {
  assertIsolatedTestDatabase();
}

describe.skipIf(!hasDbPassword)("Phase 3 Auth, Lockout, Conflict & Admin Role Integrations", () => {
  const runId = crypto.randomBytes(4).toString("hex");
  const testMobile = `+9196${crypto.randomInt(10000000, 99999999)}`;
  const testStaffEmail = `phase3.lock.${runId}@example.invalid`;
  const testEmpCode = `P3-${runId}`.toUpperCase().slice(0, 20);

  let createdCustomerUserId = 0;
  let createdStaffUserId = 0;

  afterAll(async () => {
    try {
      const pool = await getDbPool();
      const uids = [createdCustomerUserId, createdStaffUserId].filter((id) => id > 0);
      for (const uid of uids) {
        for (const stmt of [
          "DELETE FROM dbo.Sessions WHERE UserId = @Uid",
          "DELETE FROM dbo.NotificationPreferences WHERE UserId = @Uid",
          "DELETE FROM dbo.CustomerProfiles WHERE UserId = @Uid",
          "DELETE FROM dbo.UserRoles WHERE UserId = @Uid",
          "DELETE FROM dbo.StaffProfiles WHERE UserId = @Uid",
          "DELETE FROM dbo.Users WHERE UserId = @Uid",
        ]) {
          try {
            await pool.request().input("Uid", sql.BigInt, uid).query(stmt);
          } catch {
            // Best-effort cleanup respecting boutique_app runtime grants
          }
        }
      }
      await pool
        .request()
        .input("Id", sql.NVarChar(254), testMobile)
        .query("DELETE FROM dbo.AuthChallenges WHERE Identifier = @Id")
        .catch(() => null);
    } finally {
      await closeDbPool();
    }
  });

  it("completes single-OTP customer registration cleanly without requiring a second OTP or email squatting", async () => {
    const reqRes = await requestOtpChallenge({
      identifier: testMobile,
      purpose: "LOGIN_OTP",
      requestIp: "127.0.0.1",
    });
    expect(reqRes.ok).toBe(true);
    if (!reqRes.ok) return;

    const verifyRes = await verifyOtpChallenge({
      identifier: testMobile,
      purpose: "LOGIN_OTP",
      code: reqRes.otpCode,
    });
    expect(verifyRes.ok).toBe(true);

    // First call without consent must throw CONSENT_REQUIRED
    await expect(
      findOrCreateCustomerAccount({
        channel: "MOBILE",
        identifier: testMobile,
      }),
    ).rejects.toThrow("CONSENT_REQUIRED");

    // Onboarding token lets customer complete DPDP consent + full name + optional email without second OTP
    const onboardingToken = signOtpOnboardingToken({
      channel: "MOBILE",
      identifier: testMobile,
      preferredLocale: "hi",
    });
    const verifiedClaims = verifyOtpOnboardingToken(onboardingToken);
    expect(verifiedClaims).not.toBeNull();

    const created = await findOrCreateCustomerAccount({
      channel: verifiedClaims!.channel,
      identifier: verifiedClaims!.identifier,
      fullName: `Phase3 Patron ${runId}`,
      email: `optional.${runId}@example.invalid`,
      consentAccepted: true,
      preferredLocale: "hi",
      requireNewUser: true,
    });
    expect(created.isNew).toBe(true);
    createdCustomerUserId = created.userId;

    // Optional unverified email stays off Users.Email (no squatting) and preserves audit note safely
    const pool = await getDbPool();
    const rowRes = await pool.request().input("Uid", sql.BigInt, created.userId).query<{
      Email: string | null;
      EmailVerified: boolean;
      Notes: string | null;
    }>(`
      SELECT u.Email, u.EmailVerified, cp.Notes
      FROM dbo.Users u
      INNER JOIN dbo.CustomerProfiles cp ON cp.UserId = u.UserId
      WHERE u.UserId = @Uid
    `);
    expect(rowRes.recordset[0]?.Email).toBeNull();
    expect(rowRes.recordset[0]?.EmailVerified).toBe(false);
    expect(rowRes.recordset[0]?.Notes).toContain(`optional.${runId}@example.invalid`);

    // Single-use enforcement: onboarding token replay rejects once customer exists
    await expect(
      findOrCreateCustomerAccount({
        channel: "MOBILE",
        identifier: testMobile,
        fullName: "Replay Attempt",
        consentAccepted: true,
        requireNewUser: true,
      }),
    ).rejects.toThrow(/already been completed/i);
  });

  it("blocks staff email collision safely and checks admin lockout before increment/password validation", async () => {
    const pool = await getDbPool();
    const pw = `StrongTestPass#${runId}`;
    const hash = hashPasswordScrypt(pw);

    const insUser = await pool
      .request()
      .input("Email", sql.NVarChar(254), testStaffEmail)
      .input("Hash", sql.NVarChar(512), hash).query<{ UserId: number }>(`
        INSERT INTO dbo.Users (UserType, Email, EmailVerified, PasswordHash, Status, FailedLoginAttempts, LockedUntilUtc)
        OUTPUT INSERTED.UserId
        VALUES ('STAFF', @Email, 1, @Hash, 'ACTIVE', 5, DATEADD(MINUTE, 15, SYSUTCDATETIME()))
      `);
    createdStaffUserId = insUser.recordset[0]!.UserId;

    await pool
      .request()
      .input("Uid", sql.BigInt, createdStaffUserId)
      .input("Code", sql.VarChar(30), testEmpCode).query(`
        INSERT INTO dbo.StaffProfiles (UserId, EmployeeCode, FullName, TitleEn, Department, IsActive)
        VALUES (@Uid, @Code, N'Phase3 Test Designer', N'Designer', 'DESIGN', 1)
      `);

    // 1. Customer OTP registration against existing staff email must fail cleanly without leaking/touching staff
    await expect(
      findOrCreateCustomerAccount({
        channel: "EMAIL",
        identifier: testStaffEmail,
        fullName: "Should Conflict",
        consentAccepted: true,
      }),
    ).rejects.toThrow(/Unable to complete registration with this email/i);

    // 2. Wrong password while already locked must return 423 ACCOUNT_LOCKED and NOT increment FailedLoginAttempts
    const wrongWhileLocked = await authenticateStaffLogin({
      email: testStaffEmail,
      password: "WrongPassword#999",
    });
    expect(wrongWhileLocked).toMatchObject({ ok: false, code: "ACCOUNT_LOCKED", status: 423 });

    const attemptsCheck = await pool
      .request()
      .input("Uid", sql.BigInt, createdStaffUserId)
      .query<{ FailedLoginAttempts: number }>(
        "SELECT FailedLoginAttempts FROM dbo.Users WHERE UserId = @Uid",
      );
    expect(attemptsCheck.recordset[0]?.FailedLoginAttempts).toBe(5);

    // 3. Correct password while still locked must ALSO return 423 ACCOUNT_LOCKED
    const validWhileLocked = await authenticateStaffLogin({
      email: testStaffEmail,
      password: pw,
    });
    expect(validWhileLocked).toMatchObject({ ok: false, code: "ACCOUNT_LOCKED", status: 423 });
  });

  it("returns null financial totals alongside valid production KPI counts for DESIGNER/TAILOR permissions", async () => {
    const designerPerms = new Set(["dashboard.view", "design_requests.read", "orders.read"]);
    const metrics = await getAdminDashboardMetrics({ permissions: designerPerms });
    expect(metrics.summary).not.toBeNull();
    expect(metrics.summary!.FilteredRevenue).toBeNull();
    expect(metrics.summary!.TotalCapturedRevenue).toBeNull();
    expect(typeof metrics.summary!.OrdersInProductionCount).toBe("number");
    expect(typeof metrics.summary!.PendingQuotationsCount).toBe("number");
    expect(typeof metrics.summary!.LowStockProductsCount).toBe("number");
  });
});
