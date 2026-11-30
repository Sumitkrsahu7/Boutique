import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getEnv } from "@/backend/config/env";
import { logger } from "@/backend/config/logger";
import { getDbPool, sql } from "@/database/connection/pool";
import type { ApiErrorEnvelope, ApiSuccessEnvelope, PaginationMeta } from "@/shared/types/api";
import { sha256Hex } from "./crypto";
import {
  AdminSessionContext,
  CustomerSessionContext,
  getAdminSession,
  getCustomerSession,
} from "./session";

// Bounded in-memory fallback limiter (single-process / unit test fallback)
const MAX_MEMORY_RATE_KEYS = 10_000;
const rateBuckets = new Map<string, { timestamps: number[]; expiresAt: number }>();

const PRIVILEGED_MFA_ROLES = new Set(["SUPER_ADMIN", "MANAGER", "ACCOUNTANT"]);

function pruneMemoryBuckets(now: number): void {
  if (rateBuckets.size < MAX_MEMORY_RATE_KEYS) return;
  for (const [k, entry] of rateBuckets.entries()) {
    if (entry.expiresAt <= now) {
      rateBuckets.delete(k);
    }
  }
  while (rateBuckets.size >= MAX_MEMORY_RATE_KEYS) {
    const oldestKey = rateBuckets.keys().next().value;
    if (oldestKey === undefined) break;
    rateBuckets.delete(oldestKey);
  }
}

export function enforceRateLimit(key: string, maxRequests: number, windowSeconds: number): boolean {
  const now = Date.now();
  const windowMs = windowSeconds * 1000;
  const windowStart = now - windowMs;
  const current = rateBuckets.get(key);
  const existing = (current?.timestamps ?? []).filter((ts) => ts > windowStart);

  if (existing.length >= maxRequests) {
    rateBuckets.set(key, { timestamps: existing, expiresAt: now + windowMs });
    return false;
  }

  pruneMemoryBuckets(now);
  existing.push(now);
  rateBuckets.set(key, { timestamps: existing, expiresAt: now + windowMs });
  return true;
}

function normalizeRateLimitKey(key: string): string {
  if (key.length <= 180) return key;
  const colonIdx = key.lastIndexOf(":");
  const prefix = colonIdx > 0 ? key.slice(0, Math.min(colonIdx + 1, 100)) : "rl:";
  return `${prefix}h:${sha256Hex(key).slice(0, 48)}`;
}

/**
 * Shared SQL Server rate limiter across horizontally scaled app instances,
 * falling back to the bounded in-memory sliding window only if DB is unavailable.
 */
export async function enforceSharedRateLimit(
  key: string,
  maxRequests: number,
  windowSeconds: number,
): Promise<boolean> {
  const safeKey = normalizeRateLimitKey(key);
  try {
    const pool = await getDbPool();
    const res = await pool
      .request()
      .input("BucketKey", sql.VarChar(180), safeKey)
      .input("MaxRequests", sql.Int, maxRequests)
      .input("WindowSeconds", sql.Int, windowSeconds)
      .execute<{ Allowed: boolean }>("dbo.usp_ConsumeRateLimit");

    const row = res.recordset[0];
    if (row !== undefined) {
      return Boolean(row.Allowed);
    }
  } catch (err) {
    logger.warn("shared_rate_limit_fallback", {
      keyPrefix: safeKey.slice(0, 40),
      error: (err as Error).message,
    });
  }
  return enforceRateLimit(safeKey, maxRequests, windowSeconds);
}

function normalizeIpCandidate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let value = raw.trim();
  if (!value) return null;
  if (value.startsWith("[")) {
    const closeBracket = value.indexOf("]");
    if (closeBracket <= 1) return null;
    value = value.slice(1, closeBracket);
  } else if ((value.match(/:/g) ?? []).length === 1 && /^\d+\.\d+\.\d+\.\d+:\d+$/.test(value)) {
    value = value.slice(0, value.indexOf(":"));
  }
  const lowered = value.toLowerCase();
  const unmapped = lowered.startsWith("::ffff:") ? lowered.slice(7) : lowered;
  if (unmapped.length > 45) return null;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(unmapped)) {
    const octets = unmapped.split(".").map(Number);
    return octets.every((n) => n >= 0 && n <= 255) ? unmapped : null;
  }
  if (/^[0-9a-f:]+$/.test(unmapped) && unmapped.includes(":")) {
    const doubleColonCount = unmapped.split("::").length - 1;
    if (doubleColonCount > 1) return null;
    const segments = unmapped.split(":");
    if (segments.length > 8) return null;
    if (segments.every((seg) => seg.length <= 4)) {
      return unmapped;
    }
  }
  return null;
}

export interface ClientIpResolutionInput {
  headers: Pick<Headers, "get">;
  remoteAddress?: string | null;
  trustProxyHeaders?: boolean;
  trustedProxyIps?: string[];
}

export function resolveClientIp({
  headers,
  remoteAddress,
  trustProxyHeaders = false,
  trustedProxyIps = ["127.0.0.1", "::1"],
}: ClientIpResolutionInput): string {
  const normalizedRemote = normalizeIpCandidate(remoteAddress);
  const trustedSet = new Set(
    trustedProxyIps
      .map((item) => normalizeIpCandidate(item))
      .filter((item): item is string => Boolean(item)),
  );
  const remoteIsTrusted = !normalizedRemote || trustedSet.has(normalizedRemote);

  if (trustProxyHeaders && remoteIsTrusted) {
    const cfIp = normalizeIpCandidate(headers.get("cf-connecting-ip"));
    if (cfIp && !trustedSet.has(cfIp)) {
      return cfIp;
    }
    const xff = headers.get("x-forwarded-for");
    if (xff) {
      const chain = xff
        .split(",")
        .map((entry) => normalizeIpCandidate(entry))
        .filter((entry): entry is string => Boolean(entry));
      for (let i = chain.length - 1; i >= 0; i -= 1) {
        const candidate = chain[i];
        if (candidate && !trustedSet.has(candidate)) {
          return candidate;
        }
      }
    }
    const realIp = normalizeIpCandidate(headers.get("x-real-ip"));
    if (realIp && !trustedSet.has(realIp)) {
      return realIp;
    }
  }

  return normalizedRemote ?? "127.0.0.1";
}

let warnedMissingProxyConfig = false;

export function getClientIp(req: NextRequest): string {
  const env = getEnv();
  const trustedProxyIps = env.TRUSTED_PROXY_IPS.split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  const nextReqIp = (req as NextRequest & { ip?: string }).ip ?? null;
  if (
    !nextReqIp &&
    env.NODE_ENV === "production" &&
    env.TRUSTED_PROXY_HEADERS !== "true" &&
    !warnedMissingProxyConfig
  ) {
    warnedMissingProxyConfig = true;
    logger.warn("proxy_headers_disabled_no_socket_ip", {
      note: "NextRequest.ip is unavailable in Node runtime; enable TRUSTED_PROXY_HEADERS=true behind a sanitizing reverse proxy.",
    });
  }
  return resolveClientIp({
    headers: req.headers,
    remoteAddress: nextReqIp,
    trustProxyHeaders: env.TRUSTED_PROXY_HEADERS === "true",
    trustedProxyIps,
  });
}

export function apiOk<T>(data: T, status = 200, meta?: PaginationMeta) {
  const body: ApiSuccessEnvelope<T> = { ok: true, data, ...(meta ? { meta } : {}) };
  return NextResponse.json(body, { status });
}

export function apiError(code: string, message: string, status = 400, details?: unknown) {
  const body: ApiErrorEnvelope = {
    ok: false,
    error: { code, message, ...(details !== undefined ? { details } : {}) },
  };
  return NextResponse.json(body, { status });
}

export async function requireCustomer(): Promise<
  { ok: true; session: CustomerSessionContext } | { ok: false; response: NextResponse }
> {
  const session = await getCustomerSession();
  if (!session) {
    return {
      ok: false,
      response: apiError("UNAUTHORIZED", "Authentication required.", 401),
    };
  }
  return { ok: true, session };
}

export async function requireAdminAllowUnenrolled(): Promise<
  { ok: true; session: AdminSessionContext } | { ok: false; response: NextResponse }
> {
  const session = await getAdminSession();
  if (!session) {
    return {
      ok: false,
      response: apiError("UNAUTHORIZED", "Admin session required.", 401),
    };
  }
  return { ok: true, session };
}

export function requiresPrivilegedMfa(roles: string[]): boolean {
  return roles.some((role) => PRIVILEGED_MFA_ROLES.has(role));
}

export function isAdminMfaSatisfied(session: { roles: string[]; mfaVerified: boolean }): boolean {
  if (getEnv().REQUIRE_PRIVILEGED_MFA !== "true") {
    return true;
  }
  return !requiresPrivilegedMfa(session.roles) || session.mfaVerified;
}

export async function requireAdmin(
  permission?: string,
): Promise<{ ok: true; session: AdminSessionContext } | { ok: false; response: NextResponse }> {
  const session = await getAdminSession();
  if (!session) {
    return {
      ok: false,
      response: apiError("UNAUTHORIZED", "Admin session required.", 401),
    };
  }
  if (!isAdminMfaSatisfied(session)) {
    return {
      ok: false,
      response: apiError(
        "MFA_ENROLLMENT_REQUIRED",
        "Privileged staff accounts must complete TOTP MFA enrollment and verification before performing operations.",
        403,
      ),
    };
  }
  if (permission && !session.permissions.has(permission)) {
    return {
      ok: false,
      response: apiError("FORBIDDEN", `Missing required permission: ${permission}`, 403),
    };
  }
  return { ok: true, session };
}

export async function recordAuditLog(params: {
  actorUserId?: number | null;
  actorRole?: string | null;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  before?: unknown;
  after?: unknown;
  ipAddress?: string | null;
}): Promise<void> {
  try {
    const pool = await getDbPool();
    await pool
      .request()
      .input("ActorUserId", sql.BigInt, params.actorUserId ?? null)
      .input("ActorRole", sql.VarChar(40), params.actorRole ?? null)
      .input("Action", sql.VarChar(80), params.action)
      .input("EntityType", sql.VarChar(60), params.entityType)
      .input(
        "EntityId",
        sql.NVarChar(80),
        params.entityId !== undefined && params.entityId !== null ? String(params.entityId) : null,
      )
      .input(
        "BeforeJson",
        sql.NVarChar(sql.MAX),
        params.before !== undefined ? JSON.stringify(params.before) : null,
      )
      .input(
        "AfterJson",
        sql.NVarChar(sql.MAX),
        params.after !== undefined ? JSON.stringify(params.after) : null,
      )
      .input("IpAddress", sql.VarChar(45), params.ipAddress ?? null)
      .input("CorrelationId", sql.UniqueIdentifier, crypto.randomUUID()).query(`
        INSERT INTO dbo.AuditLogs (ActorUserId, ActorRole, Action, EntityType, EntityId, BeforeJson, AfterJson, IpAddress, CorrelationId)
        VALUES (@ActorUserId, @ActorRole, @Action, @EntityType, @EntityId, @BeforeJson, @AfterJson, @IpAddress, @CorrelationId)
      `);
  } catch {
    // Audit helper never throws raw SQL details upstream
  }
}
