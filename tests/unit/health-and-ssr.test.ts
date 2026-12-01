import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearEnvCacheForTest } from "@/backend/config/env";
import {
  assertIsolatedTestDatabase,
  loadEnvLocalPreservingOverrides,
} from "@/database/connection/env-loader";

const healthMockState = {
  queries: [] as string[],
  failPool: false,
  opsRow: undefined as
    | {
        LastRunAtUtc: Date | null;
        Status: string | null;
        ProcessedCount: number | null;
        OpenReconciliations: number;
      }
    | undefined,
  recOnlyCount: 0,
};

vi.mock("@/database/connection/pool", () => ({
  getDbPool: vi.fn(async () => {
    if (healthMockState.failPool) {
      throw new Error("Simulated SQL connection failure");
    }
    return {
      request() {
        return {
          async query(sqlText: string) {
            healthMockState.queries.push(sqlText);
            if (sqlText.includes("SELECT 1 AS Ok")) {
              return { recordset: [{ Ok: 1 }] };
            }
            if (sqlText.includes("FROM dbo.ScheduledJobRuns")) {
              return { recordset: healthMockState.opsRow ? [healthMockState.opsRow] : [] };
            }
            if (sqlText.includes("FROM dbo.PaymentReconciliations")) {
              return { recordset: [{ OpenReconciliations: healthMockState.recOnlyCount }] };
            }
            return { recordset: [] };
          },
        };
      },
    };
  }),
}));

vi.mock("@/database/repositories/storefront.repository", () => ({
  getCachedBusinessSettings: vi.fn(),
  getCachedCategories: vi.fn(),
}));

describe("Health Endpoint, SSR Metadata & Env Isolation Unit Tests", () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...savedEnv };
    clearEnvCacheForTest();
    healthMockState.queries = [];
    healthMockState.failPool = false;
    healthMockState.opsRow = undefined;
    healthMockState.recOnlyCount = 0;
  });

  afterEach(() => {
    process.env = { ...savedEnv };
    clearEnvCacheForTest();
    vi.restoreAllMocks();
  });

  it("queries RESERVATION_AND_PAYMENT_MAINTENANCE and counts OPEN + UNDER_REVIEW reconciliations in GET /api/health", async () => {
    const startedAt = new Date("2026-11-30T10:15:00.000Z");
    healthMockState.opsRow = {
      LastRunAtUtc: startedAt,
      Status: "SUCCESS",
      ProcessedCount: 4,
      OpenReconciliations: 3,
    };

    const { GET } = await import("@/app/api/health/route");
    const response = await GET();
    expect(response.status).toBe(200);
    const body = await response.json();

    expect(body).toMatchObject({
      ok: true,
      status: "healthy",
      database: "connected",
      openReconciliationsCount: 3,
      maintenanceJob: {
        lastRunAtUtc: startedAt.toISOString(),
        status: "SUCCESS",
        processedCount: 4,
      },
    });
    expect(body.metrics).toBeTruthy();

    const opsQuery = healthMockState.queries.find((q) => q.includes("FROM dbo.ScheduledJobRuns"));
    expect(opsQuery).toBeDefined();
    expect(opsQuery).toContain("RESERVATION_AND_PAYMENT_MAINTENANCE");
    expect(opsQuery).toContain("'OPEN', 'UNDER_REVIEW'");
  });

  it("surfaces FAILED maintenance status and falls back to PaymentReconciliations count when no job runs exist", async () => {
    const { GET } = await import("@/app/api/health/route");

    healthMockState.opsRow = {
      LastRunAtUtc: new Date("2026-11-30T11:00:00.000Z"),
      Status: "FAILED",
      ProcessedCount: 0,
      OpenReconciliations: 2,
    };
    const failedRes = await GET();
    const failedBody = await failedRes.json();
    expect(failedRes.status).toBe(200);
    expect(failedBody.maintenanceJob.status).toBe("FAILED");
    expect(failedBody.openReconciliationsCount).toBe(2);

    healthMockState.opsRow = undefined;
    healthMockState.recOnlyCount = 5;
    const emptyRunsRes = await GET();
    const emptyRunsBody = await emptyRunsRes.json();
    expect(emptyRunsBody.maintenanceJob).toBeNull();
    expect(emptyRunsBody.openReconciliationsCount).toBe(5);
  });

  it("returns 503 degraded without leaking connection details when database fails", async () => {
    healthMockState.failPool = true;
    const { GET } = await import("@/app/api/health/route");
    const res = await GET();
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body).toEqual({
      ok: false,
      status: "degraded",
      database: "unavailable",
    });
  });

  it("never falls back to localhost:3000 in production when APP_URL is missing", async () => {
    const { getSafeAppUrl, formatPageMetadataAlternates } =
      await import("@/frontend/lib/storefront-data");

    vi.stubEnv("NODE_ENV", "production");
    delete process.env.APP_URL;
    delete process.env.RENDER_EXTERNAL_URL;
    clearEnvCacheForTest();

    const prodEmptyUrl = getSafeAppUrl();
    expect(prodEmptyUrl).toBe("");
    expect(formatPageMetadataAlternates(prodEmptyUrl, "/collections", "en")).toBeUndefined();

    process.env.RENDER_EXTERNAL_URL = "https://boutique.onrender.com/";
    clearEnvCacheForTest();
    const renderFallback = getSafeAppUrl();
    expect(renderFallback).toBe("https://boutique.onrender.com");
    expect(formatPageMetadataAlternates(renderFallback, "/collections", "hi")).toEqual({
      canonical: "https://boutique.onrender.com/hi/collections",
      languages: {
        "en-IN": "https://boutique.onrender.com/en/collections",
        "hi-IN": "https://boutique.onrender.com/hi/collections",
      },
    });

    vi.stubEnv("NODE_ENV", "development");
    delete process.env.RENDER_EXTERNAL_URL;
    clearEnvCacheForTest();
    expect(getSafeAppUrl()).toBe("http://localhost:3000");
  });

  it("preserves explicit DB_* env overrides over .env.local and blocks non-test DB targets", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "boutique-env-test-"));
    const fakeEnvFile = path.join(tmpDir, ".env.local");
    fs.writeFileSync(
      fakeEnvFile,
      [
        "DB_SERVER=db83994.public.databaseasp.net",
        "DB_NAME=db83994",
        "DB_USER=db83994",
        "APP_URL=https://example.com",
      ].join("\n"),
      "utf8",
    );

    try {
      process.env.DB_SERVER = "localhost";
      process.env.DB_NAME = "BoutiqueStudioDB_Test";
      process.env.DB_USER = "boutique_app";
      delete process.env.APP_URL;

      loadEnvLocalPreservingOverrides(fakeEnvFile);

      expect(process.env.DB_SERVER).toBe("localhost");
      expect(process.env.DB_NAME).toBe("BoutiqueStudioDB_Test");
      expect(process.env.DB_USER).toBe("boutique_app");
      expect(process.env.APP_URL).toBe("https://example.com");
      expect(() => assertIsolatedTestDatabase()).not.toThrow();

      process.env.DB_NAME = "BoutiqueStudioDB";
      expect(() => assertIsolatedTestDatabase()).toThrow(/BoutiqueStudioDB_Test/);

      process.env.DB_NAME = "BoutiqueStudioDB_Test";
      process.env.DB_SERVER = "db83994.public.databaseasp.net";
      expect(() => assertIsolatedTestDatabase()).toThrow(/REFUSED INTEGRATION RUN/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
