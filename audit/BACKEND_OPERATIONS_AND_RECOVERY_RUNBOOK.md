# Backend Operations & Recovery Runbook (`audit/BACKEND_OPERATIONS_AND_RECOVERY_RUNBOOK.md`)

**Date:** 2026-11-30  
**Audience:** DBA, DevOps, Store Operations / Finance Administrators

---

## 1. SQL Server Migration & Login Deployment Order

Run migrations against target SQL Server database (`BoutiqueStudioDB` in dev/prod) as `sysadmin` / DDL-privileged operator (never as `boutique_app`):

```powershell
# 1. Verify current schema state before applying:
sqlcmd -S "tcp:localhost,1433" -E -C -d BoutiqueStudioDB -Q "SELECT MigrationId, AppliedAtUtc FROM dbo.SchemaMigrations ORDER BY AppliedAtUtc;"

# 2. Apply missing migrations (ensure 005 then 006 if upgrading from 004):
sqlcmd -S "tcp:localhost,1433" -E -C -b -d BoutiqueStudioDB -i database\migrations\005_security_integrity_remediation.sql
sqlcmd -S "tcp:localhost,1433" -E -C -b -d BoutiqueStudioDB -i database\migrations\006_backend_reliability_hardening.sql

# 3. Sync boutique_app login/user permissions:
sqlcmd -S "tcp:localhost,1433" -E -C -b -v APP_DB_PASSWORD="<STRONG_PASSWORD>" -i database\setup\01_create_app_login.sql
```

Rollback (`006` only, if ever required):
```powershell
sqlcmd -S "tcp:localhost,1433" -E -C -b -d BoutiqueStudioDB -i database\rollbacks\006_rollback_backend_reliability_hardening.sql
```

---

## 2. Scheduled Maintenance Job Setup (Every 2–5 Minutes)

The reservation & operational sweep (`runReservationMaintenanceJob`) is protected by SQL `sp_getapplock`, so running across multiple app instances or overlapping timers is safe.

### Option A — HTTP Endpoint (External Cron / Azure Container Apps / Vercel / EventBridge)
Set `CRON_JOB_SECRET` (>= 32 random chars) in environment variables, then schedule every 2 minutes:
```bash
curl -fsS -X POST "https://<your-domain>/api/internal/jobs/maintenance" \
  -H "Authorization: Bearer $CRON_JOB_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"batchSize":100}'
```

### Option B — CLI Worker (Windows Task Scheduler / systemd / cron)
```powershell
npm run job:maintenance
```
Inspect run history:
```sql
SELECT TOP 20 JobRunId, JobName, TriggerSource, Status, ProcessedCount, StartedAtUtc, FinishedAtUtc, ErrorMessage
FROM dbo.ScheduledJobRuns
ORDER BY JobRunId DESC;
```

---

## 3. Operational Monitoring & Triage Procedures

### A. Health Endpoint (`/api/health`)
Returns `{ ok, status, database, openReconciliationsCount, maintenanceJob, metrics }`:
- Alert if `ok !== true` (`HTTP 503`).
- Alert if `openReconciliationsCount > 0`.
- Alert if `maintenanceJob.lastRunAtUtc` is older than `15` minutes or `maintenanceJob.status = 'FAILED'`.

### B. Handling Payment & Refund Anomalies (`/api/admin/reconciliations`)
Admins (`payments.read` / `refunds.approve` / `MANAGER` / `SUPER_ADMIN`) inspect and resolve `dbo.PaymentReconciliations`:

| `IssueType` | What Happened | Safe Operator Recovery |
|---|---|---|
| `LATE_CAPTURE_AFTER_EXPIRY` / `LATE_CAPTURE_AFTER_CANCEL` | Customer paid after stock reservation expired/cancelled (`Orders.PaidAmount` untouched; auto `PENDING_APPROVAL` refund created) | Verify if stock is still available; otherwise approve and execute linked `RefundId` via `/api/admin/refunds`, then `PATCH /api/admin/reconciliations` -> `RESOLVED`. |
| `DUPLICATE_OR_EXCESS_CAPTURE` | Second capture would push `PaidAmount > TotalAmount` | Approve/execute auto `DUPLICATE_CAPTURE` `RefundId`, then mark reconciliation `RESOLVED`. |
| `AMOUNT_MISMATCH` | Gateway paise/currency != `Payments.ExpectedAmount` | Compare Razorpay dashboard payment ID (`GatewayPaymentId`), refund or adjust manually, resolve reconciliation. |
| `STUCK_REFUND` | Gateway refund timed out (`5xx`/`ETIMEDOUT`); `Refunds.Status = 'PROCESSING'` | **NEVER** issue a manual dashboard refund before running `PATCH /api/admin/refunds` `{ refundId, action: "SYNC_GATEWAY" }`. It queries Razorpay first (`fetchRazorpayRefund` / `fetchRazorpayPaymentRefunds`) and finalizes if already settled. Only use `RETRY_GATEWAY` when Razorpay confirms no refund exists. |
| `UNKNOWN_GATEWAY_REFERENCE` | Webhook referenced an unmapped `GatewayOrderId` / `GatewayRefundId` | Inspect raw metadata/logs using `correlationId` or Razorpay dashboard and reconcile/refund if unowned. |

---

## 4. Failed Webhook Triage
Inspect failed webhook deliveries safely:
```sql
SELECT TOP 50 WebhookEventId, Provider, EventType, ExternalEventId, AttemptCount, LastError, ReceivedAtUtc
FROM dbo.PaymentWebhookEvents
WHERE ProcessingStatus = 'FAILED'
ORDER BY WebhookEventId DESC;
```
Retrying a webhook event from Razorpay Dashboard will automatically re-process any `FAILED` row (and skip `PROCESSED` rows cleanly).
