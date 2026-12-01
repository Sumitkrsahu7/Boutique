import { NextResponse } from "next/server";
import { getDbPool } from "@/database/connection/pool";
import { getMetricsSnapshot } from "@/backend/config/logger";

export async function GET() {
  try {
    const pool = await getDbPool();
    await pool.request().query("SELECT 1 AS Ok");

    let maintenanceJob: {
      lastRunAtUtc: string | null;
      status: string;
      processedCount: number | null;
    } | null = null;

    let openReconciliationsCount: number | null = null;

    try {
      const opsRes = await pool.request().query<{
        LastRunAtUtc: Date | null;
        Status: string | null;
        ProcessedCount: number | null;
        OpenReconciliations: number;
      }>(`
        SELECT TOP 1
          j.StartedAtUtc AS LastRunAtUtc,
          j.Status,
          j.ProcessedCount,
          (SELECT COUNT(1) FROM dbo.PaymentReconciliations WHERE Status IN ('OPEN', 'UNDER_REVIEW')) AS OpenReconciliations
        FROM dbo.ScheduledJobRuns j
        WHERE j.JobName = 'RESERVATION_AND_PAYMENT_MAINTENANCE'
        ORDER BY j.JobRunId DESC
      `);

      const row = opsRes.recordset[0];
      if (row) {
        maintenanceJob = {
          lastRunAtUtc: row.LastRunAtUtc ? new Date(row.LastRunAtUtc).toISOString() : null,
          status: row.Status ?? "UNKNOWN",
          processedCount: row.ProcessedCount ?? 0,
        };
        openReconciliationsCount = row.OpenReconciliations;
      } else {
        const recOnly = await pool
          .request()
          .query<{ OpenReconciliations: number }>(
            "SELECT COUNT(1) AS OpenReconciliations FROM dbo.PaymentReconciliations WHERE Status IN ('OPEN', 'UNDER_REVIEW')",
          );
        openReconciliationsCount = recOnly.recordset[0]?.OpenReconciliations ?? 0;
      }
    } catch {
      // Migration 006 tables may not yet exist on an unmigrated database.
    }

    return NextResponse.json(
      {
        ok: true,
        status: "healthy",
        database: "connected",
        openReconciliationsCount,
        maintenanceJob,
        metrics: getMetricsSnapshot(),
      },
      { status: 200 },
    );
  } catch {
    return NextResponse.json(
      { ok: false, status: "degraded", database: "unavailable" },
      { status: 503 },
    );
  }
}
