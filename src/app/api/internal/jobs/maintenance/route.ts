import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { z } from "zod";
import { getEnv } from "@/backend/config/env";
import { apiError, apiOk, getClientIp, recordAuditLog, requireAdmin } from "@/backend/auth/guards";
import { runWithCorrelation } from "@/backend/config/request-context";
import { runReservationMaintenanceJob } from "@/database/repositories/commerce.repository";

const JobTriggerSchema = z
  .object({
    batchSize: z.number().int().min(10).max(500).optional(),
  })
  .optional();

function verifyCronSecret(req: NextRequest): boolean {
  const configured = getEnv().CRON_JOB_SECRET.trim();
  if (!configured || configured.length < 16) return false;
  const authHeader = req.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  const provided = match?.[1]?.trim() ?? "";
  if (!provided) return false;
  const a = Buffer.from(configured, "utf8");
  const b = Buffer.from(provided, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Protected scheduled maintenance endpoint (for Azure Container Apps Jobs, cron, Task Scheduler, or Super Admin manual run).
 * Never publicly accessible: requires valid CRON_JOB_SECRET bearer token OR authenticated Admin with settings.manage.
 */
export async function POST(req: NextRequest) {
  return runWithCorrelation(
    {
      correlationId: req.headers.get("x-correlation-id") ?? undefined,
      route: "/api/internal/jobs/maintenance",
    },
    async () => {
      const hasValidCronSecret = verifyCronSecret(req);
      let triggerSource = "CRON_BEARER";
      let adminUserId: number | null = null;
      let adminRole = "SYSTEM";

      if (!hasValidCronSecret) {
        const auth = await requireAdmin("settings.manage");
        if (!auth.ok) {
          return apiError(
            "UNAUTHORIZED",
            "Scheduled job endpoint requires CRON_JOB_SECRET or authenticated administrator session.",
            401,
          );
        }
        triggerSource = "ADMIN_MANUAL";
        adminUserId = auth.session.userId;
        adminRole = auth.session.roles[0] ?? "SUPER_ADMIN";
      }

      const rawBody = await req.json().catch(() => ({}));
      const parsed = JobTriggerSchema.safeParse(rawBody);
      if (!parsed.success) {
        return apiError("VALIDATION_ERROR", "Invalid maintenance job parameters.", 400);
      }

      const summary = await runReservationMaintenanceJob({
        batchSize: parsed.data?.batchSize,
        triggerSource,
      });

      if (adminUserId) {
        await recordAuditLog({
          actorUserId: adminUserId,
          actorRole: adminRole,
          action: "MAINTENANCE_JOB_TRIGGERED",
          entityType: "SCHEDULED_JOB",
          entityId: summary.jobRunId ?? "manual",
          after: summary,
          ipAddress: getClientIp(req),
        });
      }

      return apiOk(summary);
    },
  );
}
