import { cookies } from "next/headers";
import { getEnv } from "@/backend/config/env";
import { getDbPool, sql } from "@/database/connection/pool";
import { generateOpaqueToken, sha256Hex } from "./crypto";

export const CUSTOMER_SESSION_COOKIE = "__boutique_cust_sid";
export const ADMIN_SESSION_COOKIE = "__boutique_admin_sid";

function getSessionCookieName(scope: "CUSTOMER" | "ADMIN"): string {
  const isProd = getEnv().NODE_ENV === "production";
  if (scope === "ADMIN") {
    return isProd ? "__Host-boutique_admin_sid" : ADMIN_SESSION_COOKIE;
  }
  return isProd ? "__Host-boutique_cust_sid" : CUSTOMER_SESSION_COOKIE;
}

const MAX_CONCURRENT_SESSIONS = 5;

export interface CustomerSessionContext {
  sessionId: string;
  userId: number;
  customerProfileId: number;
  fullName: string;
  email: string | null;
  mobileE164: string | null;
  preferredLocale: "en" | "hi";
}

export interface AdminSessionContext {
  sessionId: string;
  userId: number;
  staffProfileId: number;
  employeeCode: string;
  fullName: string;
  email: string;
  mfaEnabled: boolean;
  mfaVerified: boolean;
  roles: string[];
  permissions: Set<string>;
}

const SESSION_TTL_HOURS_CUSTOMER = 24 * 14; // 14 days
const SESSION_TTL_HOURS_ADMIN = 12; // 12 hours

export async function createSession(params: {
  userId: number;
  scope: "CUSTOMER" | "ADMIN";
  mfaVerified?: boolean;
  ipAddress?: string | null;
  userAgent?: string | null;
}): Promise<{ rawToken: string; expiresAt: Date }> {
  const rawToken = generateOpaqueToken(32);
  const tokenHash = sha256Hex(rawToken);
  const ttlHours = params.scope === "ADMIN" ? SESSION_TTL_HOURS_ADMIN : SESSION_TTL_HOURS_CUSTOMER;
  const expiresAt = new Date(Date.now() + ttlHours * 3600 * 1000);

  const pool = await getDbPool();
  await pool
    .request()
    .input("UserId", sql.BigInt, params.userId)
    .input("TokenHash", sql.Char(64), tokenHash)
    .input("SessionScope", sql.VarChar(15), params.scope)
    .input("MfaVerified", sql.Bit, params.mfaVerified ? 1 : 0)
    .input("IpAddress", sql.VarChar(45), params.ipAddress ?? null)
    .input("UserAgent", sql.NVarChar(500), params.userAgent?.slice(0, 500) ?? null)
    .input("ExpiresAtUtc", sql.DateTime2(3), expiresAt)
    .input("MaxSessions", sql.Int, MAX_CONCURRENT_SESSIONS).query(`
      INSERT INTO dbo.Sessions (UserId, TokenHash, SessionScope, MfaVerified, IpAddress, UserAgent, ExpiresAtUtc)
      VALUES (@UserId, @TokenHash, @SessionScope, @MfaVerified, @IpAddress, @UserAgent, @ExpiresAtUtc);

      ;WITH Ranked AS (
        SELECT SessionId, ROW_NUMBER() OVER (ORDER BY CreatedAtUtc DESC) AS rn
        FROM dbo.Sessions
        WHERE UserId = @UserId
          AND SessionScope = @SessionScope
          AND RevokedAtUtc IS NULL
          AND ExpiresAtUtc > SYSUTCDATETIME()
      )
      UPDATE s
      SET s.RevokedAtUtc = SYSUTCDATETIME()
      FROM dbo.Sessions s
      INNER JOIN Ranked r ON r.SessionId = s.SessionId
      WHERE r.rn > @MaxSessions;
    `);

  return { rawToken, expiresAt };
}

export async function setSessionCookie(
  scope: "CUSTOMER" | "ADMIN",
  rawToken: string,
  expiresAt: Date,
): Promise<void> {
  const cookieStore = await cookies();
  const isProd = getEnv().NODE_ENV === "production";
  const name = getSessionCookieName(scope);

  cookieStore.set(name, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: isProd,
    path: "/",
    expires: expiresAt,
  });
}

export async function rotateCurrentSessionToken(
  scope: "CUSTOMER" | "ADMIN",
  sessionId: string,
): Promise<void> {
  const rawToken = generateOpaqueToken(32);
  const tokenHash = sha256Hex(rawToken);
  const ttlHours = scope === "ADMIN" ? SESSION_TTL_HOURS_ADMIN : SESSION_TTL_HOURS_CUSTOMER;
  const expiresAt = new Date(Date.now() + ttlHours * 3600 * 1000);

  const pool = await getDbPool();
  await pool
    .request()
    .input("Sid", sql.UniqueIdentifier, sessionId)
    .input("TokenHash", sql.Char(64), tokenHash)
    .input("ExpiresAt", sql.DateTime2(3), expiresAt)
    .query(
      "UPDATE dbo.Sessions SET TokenHash = @TokenHash, ExpiresAtUtc = @ExpiresAt WHERE SessionId = @Sid AND RevokedAtUtc IS NULL",
    );

  await setSessionCookie(scope, rawToken, expiresAt);
}

export async function revokeCurrentSession(scope: "CUSTOMER" | "ADMIN"): Promise<void> {
  const cookieStore = await cookies();
  const name = getSessionCookieName(scope);
  const legacyName = scope === "ADMIN" ? ADMIN_SESSION_COOKIE : CUSTOMER_SESSION_COOKIE;
  const rawToken = cookieStore.get(name)?.value ?? cookieStore.get(legacyName)?.value;

  if (rawToken) {
    const pool = await getDbPool();
    await pool
      .request()
      .input("TokenHash", sql.Char(64), sha256Hex(rawToken))
      .query(
        "UPDATE dbo.Sessions SET RevokedAtUtc = SYSUTCDATETIME() WHERE TokenHash = @TokenHash AND RevokedAtUtc IS NULL",
      );
  }
  cookieStore.delete(name);
  if (name !== legacyName) {
    cookieStore.delete(legacyName);
  }
}

export async function revokeAllUserSessions(userId: number): Promise<void> {
  const pool = await getDbPool();
  await pool
    .request()
    .input("UserId", sql.BigInt, userId)
    .query(
      "UPDATE dbo.Sessions SET RevokedAtUtc = SYSUTCDATETIME() WHERE UserId = @UserId AND RevokedAtUtc IS NULL",
    );
}

export async function getCustomerSession(): Promise<CustomerSessionContext | null> {
  const cookieStore = await cookies();
  const rawToken =
    cookieStore.get(getSessionCookieName("CUSTOMER"))?.value ??
    cookieStore.get(CUSTOMER_SESSION_COOKIE)?.value;
  if (!rawToken) return null;

  const pool = await getDbPool();
  const res = await pool.request().input("TokenHash", sql.Char(64), sha256Hex(rawToken)).query<{
    SessionId: string;
    UserId: number;
    CustomerProfileId: number;
    FullName: string;
    Email: string | null;
    MobileE164: string | null;
    PreferredLocale: "en" | "hi";
  }>(`
      SELECT TOP 1
        CAST(s.SessionId AS VARCHAR(36)) AS SessionId,
        u.UserId,
        cp.CustomerProfileId,
        cp.FullName,
        u.Email,
        u.MobileE164,
        u.PreferredLocale
      FROM dbo.Sessions s
      INNER JOIN dbo.Users u ON u.UserId = s.UserId
      INNER JOIN dbo.CustomerProfiles cp ON cp.UserId = u.UserId
      WHERE s.TokenHash = @TokenHash
        AND s.SessionScope = 'CUSTOMER'
        AND s.RevokedAtUtc IS NULL
        AND s.ExpiresAtUtc > SYSUTCDATETIME()
        AND u.Status = 'ACTIVE'
    `);

  const row = res.recordset[0];
  if (!row) return null;

  return {
    sessionId: row.SessionId,
    userId: row.UserId,
    customerProfileId: row.CustomerProfileId,
    fullName: row.FullName,
    email: row.Email,
    mobileE164: row.MobileE164,
    preferredLocale: row.PreferredLocale,
  };
}

export async function getAdminSession(): Promise<AdminSessionContext | null> {
  const cookieStore = await cookies();
  const rawToken =
    cookieStore.get(getSessionCookieName("ADMIN"))?.value ??
    cookieStore.get(ADMIN_SESSION_COOKIE)?.value;
  if (!rawToken) return null;

  const pool = await getDbPool();
  const res = await pool.request().input("TokenHash", sql.Char(64), sha256Hex(rawToken)).query<{
    SessionId: string;
    UserId: number;
    StaffProfileId: number;
    EmployeeCode: string;
    FullName: string;
    Email: string;
    MfaEnabled: boolean;
    MfaVerified: boolean;
  }>(`
      SELECT TOP 1
        CAST(s.SessionId AS VARCHAR(36)) AS SessionId,
        u.UserId,
        sp.StaffProfileId,
        sp.EmployeeCode,
        sp.FullName,
        u.Email,
        sp.MfaEnabled,
        s.MfaVerified
      FROM dbo.Sessions s
      INNER JOIN dbo.Users u ON u.UserId = s.UserId
      INNER JOIN dbo.StaffProfiles sp ON sp.UserId = u.UserId
      WHERE s.TokenHash = @TokenHash
        AND s.SessionScope = 'ADMIN'
        AND s.RevokedAtUtc IS NULL
        AND s.ExpiresAtUtc > SYSUTCDATETIME()
        AND u.Status = 'ACTIVE'
        AND sp.IsActive = 1
    `);

  const staff = res.recordset[0];
  if (!staff) return null;

  // Enforce MFA completion when staff account has MFA enabled
  if (staff.MfaEnabled && !staff.MfaVerified) {
    return null;
  }

  const permsRes = await pool.request().input("UserId", sql.BigInt, staff.UserId).query<{
    RoleCode: string;
    PermissionCode: string;
  }>(`
      SELECT r.Code AS RoleCode, p.Code AS PermissionCode
      FROM dbo.UserRoles ur
      INNER JOIN dbo.Roles r ON r.RoleId = ur.RoleId
      INNER JOIN dbo.RolePermissions rp ON rp.RoleId = r.RoleId
      INNER JOIN dbo.Permissions p ON p.PermissionId = rp.PermissionId
      WHERE ur.UserId = @UserId
      ORDER BY r.Code ASC
    `);

  const rolesSet = new Set<string>();
  const permSet = new Set<string>();
  for (const row of permsRes.recordset) {
    rolesSet.add(row.RoleCode);
    permSet.add(row.PermissionCode);
  }

  return {
    sessionId: staff.SessionId,
    userId: staff.UserId,
    staffProfileId: staff.StaffProfileId,
    employeeCode: staff.EmployeeCode,
    fullName: staff.FullName,
    email: staff.Email,
    mfaEnabled: Boolean(staff.MfaEnabled),
    mfaVerified: Boolean(staff.MfaVerified),
    roles: [...rolesSet],
    permissions: permSet,
  };
}
