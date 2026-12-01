import { NextRequest } from "next/server";
import { z } from "zod";
import { getDbPool, sql } from "@/database/connection/pool";
import { apiError, apiOk, getClientIp, recordAuditLog, requireAdmin } from "@/backend/auth/guards";
import { isRazorpayConfigured } from "@/backend/integrations/razorpay";
import { runWithCorrelation } from "@/backend/config/request-context";

const ResolveReconciliationSchema = z.object({
  reconciliationId: z.number().int().positive(),
  status: z.enum(["UNDER_REVIEW", "RESOLVED_REFUNDED", "RESOLVED_ADJUSTED", "DISMISSED"]),
  notes: z.string().min(3).max(1000),
});

/**
 * Admin financial reconciliation report & diagnostic queue (Phase 5.4 / AUD-011 / P2-INV-003).
 */
export async function GET(req: NextRequest) {
  return runWithCorrelation(
    {
      correlationId: req.headers.get("x-correlation-id") ?? undefined,
      route: "/api/admin/reconciliations",
    },
    async () => {
      const auth = await requireAdmin("payments.read");
      if (!auth.ok) return auth.response;

      const pool = await getDbPool();
      const [
        issuesRes,
        stuckRefundsRes,
        failedWebhooksRes,
        stuckCreatedPaymentsRes,
        recentJobRunsRes,
      ] = await Promise.all([
        pool.request().query(`
          SELECT TOP 60
            pr.ReconciliationId, pr.IssueType, pr.OrderId, o.OrderNumber, pr.PaymentId, pr.RefundId,
            pr.GatewayOrderId, pr.GatewayPaymentId, pr.GatewayRefundId,
            pr.ExpectedAmount, pr.GatewayAmount, pr.InternalAmount,
            (COALESCE(pr.GatewayAmount, 0) - COALESCE(pr.InternalAmount, 0)) AS DifferenceAmount,
            pr.Status, pr.RecommendedAction, pr.Notes, pr.CreatedAtUtc, pr.UpdatedAtUtc
          FROM dbo.PaymentReconciliations pr
          LEFT JOIN dbo.Orders o ON o.OrderId = pr.OrderId
          ORDER BY CASE WHEN pr.Status IN ('OPEN', 'UNDER_REVIEW') THEN 0 ELSE 1 END ASC, pr.CreatedAtUtc DESC
        `),
        pool.request().query(`
          SELECT TOP 30
            r.RefundId, r.OrderId, o.OrderNumber, r.PaymentId, r.RefundAmount, r.Status,
            r.GatewayRefundId, r.UpdatedAtUtc
          FROM dbo.Refunds r
          INNER JOIN dbo.Orders o ON o.OrderId = r.OrderId
          WHERE r.Status IN ('PROCESSING', 'FAILED')
          ORDER BY r.UpdatedAtUtc DESC
        `),
        pool.request().query(`
          SELECT TOP 30
            WebhookEventId, ExternalEventId, EventType, AttemptCount, LastError,
            GatewayOrderId, GatewayPaymentId, GatewayRefundId, ReceivedAtUtc
          FROM dbo.PaymentWebhookEvents
          WHERE ProcessingStatus = 'FAILED'
          ORDER BY ReceivedAtUtc DESC
        `),
        pool.request().query(`
          SELECT TOP 30
            p.PaymentId, p.OrderId, o.OrderNumber, p.Status, p.ExpectedAmount, p.PaidAmount,
            p.CreatedAtUtc, p.UpdatedAtUtc, pt.GatewayOrderId
          FROM dbo.Payments p
          INNER JOIN dbo.Orders o ON o.OrderId = p.OrderId
          LEFT JOIN dbo.PaymentTransactions pt ON pt.PaymentId = p.PaymentId
          WHERE p.Status = 'PENDING' AND p.UpdatedAtUtc < DATEADD(MINUTE, -5, SYSUTCDATETIME())
          ORDER BY p.UpdatedAtUtc ASC
        `),
        pool.request().query(`
          SELECT TOP 15 JobRunId, JobName, TriggerSource, Status, ProcessedCount, DurationMs, ErrorMessage, StartedAtUtc, CompletedAtUtc
          FROM dbo.ScheduledJobRuns
          ORDER BY StartedAtUtc DESC
        `),
      ]);

      return apiOk({
        razorpayConfigured: isRazorpayConfigured(),
        reconciliations: issuesRes.recordset,
        stuckRefunds: stuckRefundsRes.recordset,
        failedWebhooks: failedWebhooksRes.recordset,
        stuckPendingPayments: stuckCreatedPaymentsRes.recordset,
        recentMaintenanceRuns: recentJobRunsRes.recordset,
      });
    },
  );
}

export async function PATCH(req: NextRequest) {
  return runWithCorrelation(
    {
      correlationId: req.headers.get("x-correlation-id") ?? undefined,
      route: "/api/admin/reconciliations",
    },
    async () => {
      const auth = await requireAdmin("refunds.approve");
      if (!auth.ok) return auth.response;

      const body = await req.json().catch(() => null);
      const parsed = ResolveReconciliationSchema.safeParse(body);
      if (!parsed.success) {
        return apiError("VALIDATION_ERROR", "Invalid reconciliation update.", 400);
      }

      const pool = await getDbPool();
      const isClosed = ["RESOLVED_REFUNDED", "RESOLVED_ADJUSTED", "DISMISSED"].includes(
        parsed.data.status,
      );

      const res = await pool
        .request()
        .input("Id", sql.BigInt, parsed.data.reconciliationId)
        .input("Status", sql.VarChar(25), parsed.data.status)
        .input("Notes", sql.NVarChar(1000), parsed.data.notes)
        .input("StaffId", sql.BigInt, auth.session.staffProfileId)
        .input("Closed", sql.Bit, isClosed ? 1 : 0).query<{ ReconciliationId: number }>(`
          UPDATE dbo.PaymentReconciliations
          SET Status = @Status,
              Notes = @Notes,
              ResolvedByStaffId = @StaffId,
              UpdatedAtUtc = SYSUTCDATETIME(),
              ResolvedAtUtc = CASE WHEN @Closed = 1 THEN SYSUTCDATETIME() ELSE ResolvedAtUtc END
          OUTPUT INSERTED.ReconciliationId
          WHERE ReconciliationId = @Id
        `);

      if (!res.recordset[0]) {
        return apiError("NOT_FOUND", "Reconciliation record not found.", 404);
      }

      await recordAuditLog({
        actorUserId: auth.session.userId,
        actorRole: auth.session.roles[0],
        action: "PAYMENT_RECONCILIATION_UPDATED",
        entityType: "PAYMENT_RECONCILIATION",
        entityId: parsed.data.reconciliationId,
        after: { status: parsed.data.status },
        ipAddress: getClientIp(req),
      });

      return apiOk({ updated: true, status: parsed.data.status });
    },
  );
}
