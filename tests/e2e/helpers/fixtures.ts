import crypto from "node:crypto";
import { closeDbPool, getDbPool, sql } from "../../../src/database/connection/pool";
import {
  assertIsolatedTestDatabase,
  loadEnvLocalPreservingOverrides,
} from "../../../src/database/connection/env-loader";
import {
  encryptMfaSecret,
  generateOpaqueToken,
  generateTotpSecretBase32,
  hashPasswordScrypt,
  hmacOtpCode,
  sha256Hex,
} from "../../../src/backend/auth/crypto";

export function ensureTestDbEnv(): void {
  process.env.DB_SERVER = "localhost";
  process.env.DB_PORT = process.env.DB_PORT || "1433";
  process.env.DB_NAME = "BoutiqueStudioDB_Test";
  process.env.DB_ENCRYPT = "true";
  process.env.DB_TRUST_SERVER_CERT = "true";
  loadEnvLocalPreservingOverrides();
  assertIsolatedTestDatabase();
}

export function generateTotpCode(secretBase32: string, nowMs = Date.now()): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = secretBase32.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = "";
  for (const ch of clean) {
    const idx = alphabet.indexOf(ch);
    if (idx >= 0) bits += idx.toString(2).padStart(5, "0");
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  const step = Math.floor(nowMs / 1000 / 30);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(step));
  const hmac = crypto.createHmac("sha1", Buffer.from(bytes)).update(counterBuf).digest();
  const offset = (hmac[hmac.length - 1] ?? 0) & 0x0f;
  const codeInt =
    (((hmac[offset] ?? 0) & 0x7f) << 24) |
    (((hmac[offset + 1] ?? 0) & 0xff) << 16) |
    (((hmac[offset + 2] ?? 0) & 0xff) << 8) |
    ((hmac[offset + 3] ?? 0) & 0xff);
  return String(codeInt % 1_000_000).padStart(6, "0");
}

export interface E2ECustomerFixture {
  userId: number;
  customerProfileId: number;
  mobileE164: string;
  fullName: string;
  measurementProfileId: number;
  designRequestId: number;
  sessionToken: string;
}

export interface E2EStaffRoleFixture {
  role: "SUPER_ADMIN" | "MANAGER" | "ACCOUNTANT" | "DESIGNER" | "TAILOR";
  userId: number;
  staffProfileId: number;
  email: string;
  password: string;
  totpSecret?: string;
}

export interface E2EFixtureTracker {
  userIds: number[];
  customerIds: number[];
  slotIds: number[];
  orderIds: number[];
  identifiers: string[];
}

export function createFixtureTracker(): E2EFixtureTracker {
  return { userIds: [], customerIds: [], slotIds: [], orderIds: [], identifiers: [] };
}

export async function createCustomerE2EFixture(
  tracker: E2EFixtureTracker,
  suffix: string,
): Promise<E2ECustomerFixture> {
  ensureTestDbEnv();
  const pool = await getDbPool();
  const rand8 = String(crypto.randomInt(10000000, 99999999));
  const mobileE164 = `+9195${rand8}`;
  const fullName = `E2E Patron ${suffix}`;

  const uRes = await pool.request().input("Mobile", sql.VarChar(20), mobileE164).query<{
    UserId: number;
  }>(`
      INSERT INTO dbo.Users (UserType, MobileE164, MobileVerified, PreferredLocale, Status, ConsentAcceptedAtUtc)
      OUTPUT INSERTED.UserId
      VALUES ('CUSTOMER', @Mobile, 1, 'en', 'ACTIVE', SYSUTCDATETIME())
    `);
  const userId = uRes.recordset[0]!.UserId;
  tracker.userIds.push(userId);
  tracker.identifiers.push(mobileE164);

  await pool
    .request()
    .input("Uid", sql.BigInt, userId)
    .query("INSERT INTO dbo.NotificationPreferences (UserId) VALUES (@Uid)");

  const cRes = await pool
    .request()
    .input("Uid", sql.BigInt, userId)
    .input("Name", sql.NVarChar(150), fullName).query<{ CustomerProfileId: number }>(`
      INSERT INTO dbo.CustomerProfiles (UserId, FullName, PreferredCommunication)
      OUTPUT INSERTED.CustomerProfileId
      VALUES (@Uid, @Name, 'WHATSAPP')
    `);
  const customerProfileId = cRes.recordset[0]!.CustomerProfileId;
  tracker.customerIds.push(customerProfileId);

  const mpRes = await pool
    .request()
    .input("Cid", sql.BigInt, customerProfileId)
    .input("Label", sql.NVarChar(80), `E2E Bridal Blouse ${suffix}`).query<{
    MeasurementProfileId: number;
  }>(`
      INSERT INTO dbo.MeasurementProfiles (CustomerProfileId, GarmentType, ProfileLabel, Unit, CurrentVersion)
      OUTPUT INSERTED.MeasurementProfileId
      VALUES (@Cid, 'BLOUSE', @Label, 'INCH', 1)
    `);
  const measurementProfileId = mpRes.recordset[0]!.MeasurementProfileId;

  await pool
    .request()
    .input("MpId", sql.BigInt, measurementProfileId)
    .input("Uid", sql.BigInt, userId).query(`
      INSERT INTO dbo.MeasurementEntries (MeasurementProfileId, FieldKey, FieldLabelEn, NumericValue)
      VALUES (@MpId, 'bust', N'Bust', 34.0), (@MpId, 'waist', N'Waist', 28.0);
      INSERT INTO dbo.MeasurementHistory (MeasurementProfileId, VersionNumber, SnapshotJson, ChangeReason, ChangedByUserId)
      VALUES (@MpId, 1, N'{"bust":34,"waist":28}', N'Initial E2E fixture', @Uid);
    `);

  const drRes = await pool
    .request()
    .input("Cid", sql.BigInt, customerProfileId)
    .input("MpId", sql.BigInt, measurementProfileId)
    .input("Code", sql.VarChar(30), `E2E-DR-${suffix.slice(0, 12).toUpperCase()}`).query<{
    DesignRequestId: number;
  }>(`
      INSERT INTO dbo.DesignRequests (RequestCode, CustomerProfileId, MeasurementProfileId, GarmentCategory, Status, SpecialInstructions)
      OUTPUT INSERTED.DesignRequestId
      VALUES (@Code, @Cid, @MpId, N'Bridal Lehenga', 'SUBMITTED', N'E2E test brief')
    `);
  const designRequestId = drRes.recordset[0]!.DesignRequestId;

  const rawToken = generateOpaqueToken(32);
  const expiresAt = new Date(Date.now() + 3600 * 1000);
  await pool
    .request()
    .input("Uid", sql.BigInt, userId)
    .input("Hash", sql.Char(64), sha256Hex(rawToken))
    .input("Exp", sql.DateTime2(3), expiresAt).query(`
      INSERT INTO dbo.Sessions (UserId, TokenHash, SessionScope, MfaVerified, IpAddress, ExpiresAtUtc)
      VALUES (@Uid, @Hash, 'CUSTOMER', 0, '127.0.0.1', @Exp)
    `);

  return {
    userId,
    customerProfileId,
    mobileE164,
    fullName,
    measurementProfileId,
    designRequestId,
    sessionToken: rawToken,
  };
}

export async function seedKnownOtpChallenge(params: {
  tracker: E2EFixtureTracker;
  identifier: string;
  purpose: "LOGIN_OTP" | "REGISTER_OTP";
  otpCode: string;
}): Promise<void> {
  ensureTestDbEnv();
  const pool = await getDbPool();
  const norm = params.identifier.trim().toLowerCase();
  params.tracker.identifiers.push(norm);
  const codeHash = hmacOtpCode(norm, params.purpose, params.otpCode);
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
  const cooldownUntil = new Date(Date.now() + 60 * 1000);

  await pool
    .request()
    .input("Purpose", sql.VarChar(30), params.purpose)
    .input("Id", sql.NVarChar(254), norm)
    .input("Hash", sql.Char(64), codeHash)
    .input("Cool", sql.DateTime2(3), cooldownUntil)
    .input("Exp", sql.DateTime2(3), expiresAt).query(`
      INSERT INTO dbo.AuthChallenges (UserId, Purpose, Identifier, CodeHash, ResendCooldownUntilUtc, ExpiresAtUtc, RequestIp)
      VALUES (NULL, @Purpose, @Id, @Hash, @Cool, @Exp, '127.0.0.1')
    `);
}

export async function ensureFutureAppointmentSlot(tracker: E2EFixtureTracker): Promise<string> {
  ensureTestDbEnv();
  const pool = await getDbPool();
  // Pick a unique distant test date to avoid pool slot UX collision
  const offsetDays = 180 + crypto.randomInt(1, 300);
  const slotDate = new Date(Date.now() + offsetDays * 86400 * 1000).toISOString().slice(0, 10);
  const ins = await pool.request().input("D", sql.Date, slotDate).query<{
    AvailabilitySlotId: number;
  }>(`
    INSERT INTO dbo.AvailabilitySlots (SlotDate, StartTime, EndTime, ConsultationMode, MaxCapacity, BookedCount, IsBlocked)
    OUTPUT INSERTED.AvailabilitySlotId
    VALUES (@D, '15:00:00', '15:45:00', 'IN_STORE', 3, 0, 0)
  `);
  tracker.slotIds.push(ins.recordset[0]!.AvailabilitySlotId);
  return slotDate;
}

export async function createStaffRoleFixture(
  tracker: E2EFixtureTracker,
  role: E2EStaffRoleFixture["role"],
  runSuffix: string,
): Promise<E2EStaffRoleFixture> {
  ensureTestDbEnv();
  const pool = await getDbPool();
  const uniqueHex = crypto.randomBytes(3).toString("hex");
  const email = `e2e.${role.toLowerCase()}.${runSuffix}.${uniqueHex}@example.invalid`;
  const password = `E2eStaff#${runSuffix}99!`;
  const empCode = `E2E-${role.slice(0, 4)}-${uniqueHex}`.toUpperCase();
  const requiresMfa = ["SUPER_ADMIN", "MANAGER", "ACCOUNTANT"].includes(role);
  const totpSecret = requiresMfa ? generateTotpSecretBase32(20) : undefined;
  const dept =
    role === "DESIGNER"
      ? "DESIGN"
      : role === "TAILOR"
        ? "TAILORING"
        : role === "ACCOUNTANT"
          ? "ACCOUNTS"
          : "MANAGEMENT";

  const uRes = await pool
    .request()
    .input("Email", sql.NVarChar(254), email)
    .input("Hash", sql.NVarChar(512), hashPasswordScrypt(password)).query<{ UserId: number }>(`
      INSERT INTO dbo.Users (UserType, Email, EmailVerified, PasswordHash, PreferredLocale, Status)
      OUTPUT INSERTED.UserId
      VALUES ('STAFF', @Email, 1, @Hash, 'en', 'ACTIVE')
    `);
  const userId = uRes.recordset[0]!.UserId;
  tracker.userIds.push(userId);

  const spRes = await pool
    .request()
    .input("Uid", sql.BigInt, userId)
    .input("Code", sql.VarChar(30), empCode)
    .input("Name", sql.NVarChar(150), `E2E ${role}`)
    .input("Dept", sql.VarChar(40), dept)
    .input("MfaOn", sql.Bit, requiresMfa ? 1 : 0)
    .input("MfaEnc", sql.NVarChar(512), totpSecret ? encryptMfaSecret(totpSecret) : null).query<{
    StaffProfileId: number;
  }>(`
      INSERT INTO dbo.StaffProfiles (UserId, EmployeeCode, FullName, TitleEn, Department, MfaEnabled, MfaSecretEncrypted, IsActive)
      OUTPUT INSERTED.StaffProfileId
      VALUES (@Uid, @Code, @Name, @Name, @Dept, @MfaOn, @MfaEnc, 1)
    `);
  const staffProfileId = spRes.recordset[0]!.StaffProfileId;

  await pool.request().input("Uid", sql.BigInt, userId).input("Role", sql.VarChar(40), role).query(`
    INSERT INTO dbo.UserRoles (UserId, RoleId)
    SELECT @Uid, RoleId FROM dbo.Roles WHERE Code = @Role
  `);

  return { role, userId, staffProfileId, email, password, totpSecret };
}

export async function createStaffSessionTokenForTest(
  userId: number,
  mfaVerified = true,
): Promise<string> {
  ensureTestDbEnv();
  const pool = await getDbPool();
  const rawToken = generateOpaqueToken(32);
  const expiresAt = new Date(Date.now() + 3600 * 1000);
  await pool
    .request()
    .input("Uid", sql.BigInt, userId)
    .input("Hash", sql.Char(64), sha256Hex(rawToken))
    .input("Mfa", sql.Bit, mfaVerified ? 1 : 0)
    .input("Exp", sql.DateTime2(3), expiresAt).query(`
      INSERT INTO dbo.Sessions (UserId, TokenHash, SessionScope, MfaVerified, IpAddress, ExpiresAtUtc)
      VALUES (@Uid, @Hash, 'ADMIN', @Mfa, '127.0.0.1', @Exp)
    `);
  return rawToken;
}

export async function createIsolatedAdminOrderFixture(
  tracker: E2EFixtureTracker,
  customerProfileId: number,
  suffix: string,
  options?: { paidAmount?: number; requiredAdvanceAmount?: number; status?: string },
): Promise<{ orderId: number; orderNumber: string }> {
  ensureTestDbEnv();
  const pool = await getDbPool();
  const orderNumber = `E2E-ORD-${suffix.toUpperCase()}`.slice(0, 30);
  const status = options?.status ?? "AWAITING_ADVANCE";
  const paidAmount = options?.paidAmount ?? 0;
  const requiredAdvance = options?.requiredAdvanceAmount ?? 15000;
  const res = await pool
    .request()
    .input("OrdNum", sql.VarChar(30), orderNumber)
    .input("Cid", sql.BigInt, customerProfileId)
    .input("Status", sql.VarChar(30), status)
    .input("Paid", sql.Decimal(12, 2), paidAmount)
    .input("Adv", sql.Decimal(12, 2), requiredAdvance).query<{ OrderId: number }>(`
      INSERT INTO dbo.Orders (
        OrderNumber, CustomerProfileId, OrderChannel, FulfillmentMethod, Status,
        SubtotalAmount, DiscountAmount, TaxAmount, TotalAmount,
        AdvancePolicyPercent, RequiredAdvanceAmount, PaidAmount
      )
      OUTPUT INSERTED.OrderId
      VALUES (
        @OrdNum, @Cid, 'READY_MADE_CART', 'IN_STORE_PICKUP', @Status,
        100000.00, 0.00, 0.00, 100000.00,
        15.00, @Adv, @Paid
      )
    `);
  const orderId = res.recordset[0]!.OrderId;
  tracker.orderIds.push(orderId);
  return { orderId, orderNumber };
}

export async function cleanupE2EFixtures(tracker: E2EFixtureTracker): Promise<void> {
  try {
    ensureTestDbEnv();
    const pool = await getDbPool();

    for (const oid of tracker.orderIds) {
      await pool
        .request()
        .input("Oid", sql.BigInt, oid)
        .query(
          "UPDATE dbo.Orders SET Status = 'CANCELLED', UpdatedAtUtc = SYSUTCDATETIME() WHERE OrderId = @Oid",
        )
        .catch(() => null);
    }

    for (const ident of tracker.identifiers) {
      await pool
        .request()
        .input("Id", sql.NVarChar(254), ident)
        .query(
          `
          UPDATE dbo.Users SET Status = 'DEACTIVATED', UpdatedAtUtc = SYSUTCDATETIME()
          WHERE MobileE164 = @Id OR LOWER(Email) = LOWER(@Id);
          DELETE FROM dbo.AuthChallenges WHERE LOWER(Identifier) = LOWER(@Id);
        `,
        )
        .catch(() => null);
    }

    for (const cid of tracker.customerIds) {
      await pool
        .request()
        .input("Cid", sql.BigInt, cid)
        .query(
          "UPDATE dbo.Appointments SET Status = 'CANCELLED' WHERE CustomerProfileId = @Cid AND Status IN ('PENDING', 'CONFIRMED')",
        )
        .catch(() => null);
      await pool
        .request()
        .input("Cid", sql.BigInt, cid)
        .query(
          "DELETE FROM dbo.CartItems WHERE CartId IN (SELECT CartId FROM dbo.Carts WHERE CustomerProfileId = @Cid)",
        )
        .catch(() => null);
      await pool
        .request()
        .input("Cid", sql.BigInt, cid)
        .query("DELETE FROM dbo.Wishlists WHERE CustomerProfileId = @Cid")
        .catch(() => null);
    }

    for (const sid of tracker.slotIds) {
      await pool
        .request()
        .input("Sid", sql.BigInt, sid)
        .query("UPDATE dbo.AvailabilitySlots SET IsBlocked = 1 WHERE AvailabilitySlotId = @Sid")
        .catch(() => null);
    }

    for (const uid of tracker.userIds) {
      await pool
        .request()
        .input("Uid", sql.BigInt, uid)
        .query(
          "UPDATE dbo.Users SET Status = 'DEACTIVATED', UpdatedAtUtc = SYSUTCDATETIME() WHERE UserId = @Uid; UPDATE dbo.Sessions SET RevokedAtUtc = SYSUTCDATETIME() WHERE UserId = @Uid AND RevokedAtUtc IS NULL;",
        )
        .catch(() => null);
    }
  } finally {
    await closeDbPool();
  }
}
