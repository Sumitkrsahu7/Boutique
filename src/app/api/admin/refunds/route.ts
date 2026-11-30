import { NextRequest } from "next/server";
import { z } from "zod";
import { getDbPool, sql } from "@/database/connection/pool";
import { withTransaction } from "@/database/connection/tx";
import {
  apiError,
  apiOk,
  enforceSharedRateLimit,
  getClientIp,
  recordAuditLog,
  requireAdmin,
} from "@/backend/auth/guards";
import {
  classifyGatewayError,
  createRazorpayRefund,
  fetchRazorpayPaymentRefunds,
  fetchRazorpayRefund,
  isRazorpayConfigured,
} from "@/backend/integrations/razorpay";
import { runWithCorrelation } from "@/backend/config/request-context";
import { incrementMetric, logger } from "@/backend/config/logger";
import {
  finalizeRefundSettlementTx,
  recordPaymentReconciliationTx,
} from "@/database/repositories/commerce.repository";
import {
  paiseToDecimalString,
  paiseToRazorpayInt,
  paiseToSqlNumber,
  parseInrToPaise,
} from "@/shared/utils/money";

const RefundCreateSchema = z.object({
  orderId: z.number().int().positive(),
  paymentId: z.number().int().positive().optional(),
  refundAmount: z.number().positive(),
  reasonCode: z.enum([
    "BOUTIQUE_CANCELLATION",
    "LEGAL_EXCEPTION",
    "DUPLICATE_CAPTURE",
    "QUALITY_REMEDY",
    "OTHER",
  ]),
  reasonNotes: z.string().min(3).max(1000),
});

const RefundDecideSchema = z.object({
  refundId: z.number().int().positive(),
  decision: z.enum(["APPROVED", "REJECTED"]),
  notes: z.string().min(3).max(500),
});

const RefundReconcileSchema = z.object({
  refundId: z.number().int().positive(),
  action: z.enum(["SYNC_GATEWAY", "RETRY_GATEWAY"]),
  notes: z.string().min(3).max(500).optional(),
});

export async function GET() {
  const auth = await requireAdmin("payments.read");
  if (!auth.ok) return auth.response;

  const pool = await getDbPool();
  const res = await pool.request().query(`
    SELECT r.RefundId, r.OrderId, r.PaymentId, o.OrderNumber, r.RefundAmount, r.ReasonCode, r.ReasonNotes, r.Status, r.GatewayRefundId, r.CreatedAtUtc, r.UpdatedAtUtc
    FROM dbo.Refunds r
    INNER JOIN dbo.Orders o ON o.OrderId = r.OrderId
    ORDER BY r.CreatedAtUtc DESC
  `);
  return apiOk(res.recordset);
}

/** Create a PENDING_APPROVAL refund request bounded by refundable payment headroom (AUD-011). */
export async function PUT(req: NextRequest) {
  return runWithCorrelation(
    {
      correlationId: req.headers.get("x-correlation-id") ?? undefined,
      route: "/api/admin/refunds",
    },
    async () => {
      const auth = await requireAdmin("refunds.request");
      if (!auth.ok) return auth.response;

      const body = await req.json().catch(() => null);
      const parsed = RefundCreateSchema.safeParse(body);
      if (!parsed.success) {
        return apiError("VALIDATION_ERROR", "Invalid refund request.", 400, parsed.error.flatten());
      }

      incrementMetric("refunds.requests");
      const reqPaise = parseInrToPaise(parsed.data.refundAmount);
      const outcome = await withTransaction(
        async (tx) => {
          const payRes = await new sql.Request(tx)
            .input("OrderId", sql.BigInt, parsed.data.orderId)
            .input("PayId", sql.BigInt, parsed.data.paymentId ?? null).query<{
            PaymentId: number;
            OrderId: number;
            OrderStatus: string;
            PaymentPaidAmount: number;
            PaymentStatus: string;
            OrderPaidAmount: number;
          }>(`
              SELECT TOP 1
                p.PaymentId, o.OrderId, o.Status AS OrderStatus, p.PaidAmount AS PaymentPaidAmount,
                p.Status AS PaymentStatus, o.PaidAmount AS OrderPaidAmount
              FROM dbo.Orders o WITH (UPDLOCK, HOLDLOCK)
              INNER JOIN dbo.Payments p WITH (UPDLOCK, HOLDLOCK) ON p.OrderId = o.OrderId
              WHERE o.OrderId = @OrderId
                AND (@PayId IS NULL OR p.PaymentId = @PayId)
                AND p.Status IN ('CAPTURED', 'PARTIALLY_REFUNDED')
              ORDER BY p.PaidAmount DESC, p.PaymentId ASC
            `);
          const pay = payRes.recordset[0];
          if (!pay) {
            return {
              ok: false as const,
              code: "NOT_FOUND",
              status: 404,
              message: "No refundable captured payment found for this order.",
            };
          }

          const existingRefRes = await new sql.Request(tx).input("PayId", sql.BigInt, pay.PaymentId)
            .query<{ TotalCommitted: number }>(`
              SELECT COALESCE(SUM(RefundAmount), 0) AS TotalCommitted
              FROM dbo.Refunds WITH (UPDLOCK, HOLDLOCK)
              WHERE PaymentId = @PayId AND Status IN ('PENDING_APPROVAL', 'APPROVED', 'PROCESSING', 'REFUNDED')
            `);
          const committedPaise = parseInrToPaise(existingRefRes.recordset[0]?.TotalCommitted ?? 0);
          const paidPaise = parseInrToPaise(pay.PaymentPaidAmount);
          const remainingRefundablePaise = paidPaise - committedPaise;

          if (reqPaise > remainingRefundablePaise) {
            return {
              ok: false as const,
              code: "REFUND_EXCEEDS_PAID",
              status: 409,
              message: `Requested refund exceeds remaining refundable balance (INR ${paiseToDecimalString(remainingRefundablePaise)}).`,
            };
          }

          const ins = await new sql.Request(tx)
            .input("PayId", sql.BigInt, pay.PaymentId)
            .input("OrderId", sql.BigInt, pay.OrderId)
            .input("ReqUserId", sql.BigInt, auth.session.userId)
            .input("Amt", sql.Decimal(12, 2), paiseToSqlNumber(reqPaise))
            .input("ReasonCode", sql.VarChar(40), parsed.data.reasonCode)
            .input("Notes", sql.NVarChar(1000), parsed.data.reasonNotes).query<{
            RefundId: number;
          }>(`
              INSERT INTO dbo.Refunds (PaymentId, OrderId, RequestedByUserId, RefundAmount, ReasonCode, ReasonNotes, Status)
              OUTPUT INSERTED.RefundId
              VALUES (@PayId, @OrderId, @ReqUserId, @Amt, @ReasonCode, @Notes, 'PENDING_APPROVAL')
            `);

          // Only transition order status to REFUND_PENDING for cancellations or full-order refund requests
          const isFullOrderCancellationRefund =
            parsed.data.reasonCode === "BOUTIQUE_CANCELLATION" ||
            reqPaise >= parseInrToPaise(pay.OrderPaidAmount);

          if (
            isFullOrderCancellationRefund &&
            !["CANCELLED", "REFUNDED", "REFUND_PENDING"].includes(pay.OrderStatus)
          ) {
            await new sql.Request(tx)
              .input("OrderId", sql.BigInt, pay.OrderId)
              .input("FromStatus", sql.VarChar(35), pay.OrderStatus)
              .input("UserId", sql.BigInt, auth.session.userId).query(`
                UPDATE dbo.Orders SET Status = 'REFUND_PENDING', UpdatedAtUtc = SYSUTCDATETIME() WHERE OrderId = @OrderId;
                INSERT INTO dbo.OrderStatusHistory (OrderId, FromStatus, ToStatus, ChangedByUserId, Remarks)
                VALUES (@OrderId, @FromStatus, 'REFUND_PENDING', @UserId, N'Refund request initiated');
              `);
          }

          return {
            ok: true as const,
            refundId: ins.recordset[0]!.RefundId,
            paymentId: pay.PaymentId,
          };
        },
        { isolation: "SERIALIZABLE", operationName: "refund_create_request" },
      );

      if (!outcome.ok) return apiError(outcome.code, outcome.message, outcome.status);

      await recordAuditLog({
        actorUserId: auth.session.userId,
        actorRole: auth.session.roles[0],
        action: "REFUND_REQUESTED",
        entityType: "REFUND",
        entityId: outcome.refundId,
        after: { orderId: parsed.data.orderId, refundAmount: parsed.data.refundAmount },
        ipAddress: getClientIp(req),
      });

      return apiOk(outcome, 201);
    },
  );
}

export async function POST(req: NextRequest) {
  return runWithCorrelation(
    {
      correlationId: req.headers.get("x-correlation-id") ?? undefined,
      route: "/api/admin/refunds",
    },
    async () => {
      const auth = await requireAdmin("refunds.approve");
      if (!auth.ok) return auth.response;

      const ip = getClientIp(req);
      if (!(await enforceSharedRateLimit(`admin-refund-decide:${auth.session.userId}`, 20, 300))) {
        return apiError("RATE_LIMITED", "Too many refund actions. Please wait.", 429);
      }

      const body = await req.json().catch(() => null);
      const parsed = RefundDecideSchema.safeParse(body);
      if (!parsed.success) {
        return apiError(
          "VALIDATION_ERROR",
          "Invalid refund decision.",
          400,
          parsed.error.flatten(),
        );
      }

      // Step 1: Lock Orders -> Payments -> Refunds, validate headroom, mark REJECTED or PROCESSING (no external HTTP inside TX)
      const step1 = await withTransaction(
        async (tx) => {
          const findRes = await new sql.Request(tx)
            .input("RefId", sql.BigInt, parsed.data.refundId)
            .query<{ OrderId: number }>(
              "SELECT TOP 1 OrderId FROM dbo.Refunds WHERE RefundId = @RefId",
            );
          const targetOrd = findRes.recordset[0]?.OrderId;
          if (!targetOrd) {
            return {
              ok: false as const,
              code: "NOT_FOUND",
              status: 404,
              message: "Refund request not found.",
            };
          }

          const rRes = await new sql.Request(tx)
            .input("OrderId", sql.BigInt, targetOrd)
            .input("RefId", sql.BigInt, parsed.data.refundId).query<{
            RefundId: number;
            PaymentId: number;
            OrderId: number;
            RefundAmount: number;
            Status: string;
            Gateway: string;
            GatewayPaymentId: string | null;
            PaymentPaidAmount: number;
          }>(`
              SELECT TOP 1
                r.RefundId, r.PaymentId, r.OrderId, r.RefundAmount, r.Status,
                p.Gateway, pt.GatewayPaymentId, p.PaidAmount AS PaymentPaidAmount
              FROM dbo.Orders o WITH (UPDLOCK, HOLDLOCK)
              INNER JOIN dbo.Payments p WITH (UPDLOCK, HOLDLOCK) ON p.OrderId = o.OrderId
              INNER JOIN dbo.Refunds r WITH (UPDLOCK, HOLDLOCK) ON r.PaymentId = p.PaymentId AND r.RefundId = @RefId
              LEFT JOIN dbo.PaymentTransactions pt ON pt.PaymentId = r.PaymentId AND pt.Status = 'CAPTURED'
              WHERE o.OrderId = @OrderId
            `);
          const ref = rRes.recordset[0];
          if (!ref) {
            return {
              ok: false as const,
              code: "NOT_FOUND",
              status: 404,
              message: "Refund request not found.",
            };
          }
          if (ref.Status !== "PENDING_APPROVAL") {
            incrementMetric("refunds.duplicate_blocked");
            return {
              ok: false as const,
              code: "INVALID_STATE",
              status: 409,
              message: `Refund is already in status ${ref.Status}.`,
            };
          }

          if (parsed.data.decision === "REJECTED") {
            await new sql.Request(tx)
              .input("RefId", sql.BigInt, ref.RefundId)
              .input("StaffId", sql.BigInt, auth.session.staffProfileId)
              .input("Notes", sql.NVarChar(1000), parsed.data.notes)
              .query(
                "UPDATE dbo.Refunds SET Status = 'REJECTED', ApprovedByStaffId = @StaffId, ReasonNotes = @Notes, UpdatedAtUtc = SYSUTCDATETIME() WHERE RefundId = @RefId",
              );
            return { ok: true as const, done: true as const, status: "REJECTED" as const };
          }

          const priorRefundsRes = await new sql.Request(tx)
            .input("PayId", sql.BigInt, ref.PaymentId)
            .input("RefId", sql.BigInt, ref.RefundId).query<{ TotalRefunded: number }>(`
              SELECT COALESCE(SUM(RefundAmount), 0) AS TotalRefunded
              FROM dbo.Refunds WITH (UPDLOCK, HOLDLOCK)
              WHERE PaymentId = @PayId AND RefundId <> @RefId AND Status IN ('APPROVED', 'PROCESSING', 'REFUNDED')
            `);
          const priorPaise = parseInrToPaise(priorRefundsRes.recordset[0]?.TotalRefunded ?? 0);
          const refPaise = parseInrToPaise(ref.RefundAmount);
          const payPaidPaise = parseInrToPaise(ref.PaymentPaidAmount);
          if (priorPaise + refPaise > payPaidPaise) {
            return {
              ok: false as const,
              code: "REFUND_EXCEEDS_PAID",
              status: 409,
              message: "Refund amount exceeds remaining captured payment.",
            };
          }

          await new sql.Request(tx)
            .input("RefId", sql.BigInt, ref.RefundId)
            .input("StaffId", sql.BigInt, auth.session.staffProfileId)
            .query(
              "UPDATE dbo.Refunds SET Status = 'PROCESSING', ApprovedByStaffId = @StaffId, UpdatedAtUtc = SYSUTCDATETIME() WHERE RefundId = @RefId",
            );

          return { ok: true as const, done: false as const, ref, refPaise };
        },
        { isolation: "SERIALIZABLE", operationName: "refund_approve_reserve" },
      );

      if (!step1.ok) return apiError(step1.code, step1.message, step1.status);
      if (step1.done) {
        await recordAuditLog({
          actorUserId: auth.session.userId,
          actorRole: auth.session.roles[0],
          action: "REFUND_REJECTED",
          entityType: "REFUND",
          entityId: parsed.data.refundId,
          after: { status: "REJECTED" },
          ipAddress: ip,
        });
        return apiOk({ status: "REJECTED" });
      }

      const { ref, refPaise } = step1;

      // Step 2: Execute Razorpay refund OUTSIDE DB transaction locks
      let gwRefundId: string | null = null;
      if (ref.Gateway === "RAZORPAY" && ref.GatewayPaymentId && isRazorpayConfigured()) {
        try {
          const gw = await createRazorpayRefund({
            gatewayPaymentId: ref.GatewayPaymentId,
            amountPaise: paiseToRazorpayInt(refPaise),
            notes: { refundId: String(ref.RefundId), reason: parsed.data.notes },
          });
          gwRefundId = gw.id;
        } catch (err) {
          const classified = classifyGatewayError(err);
          if (!classified.isAmbiguous) {
            // Definitive 4xx gateway rejection -> mark FAILED cleanly
            await withTransaction(
              (tx) =>
                finalizeRefundSettlementTx(tx, {
                  refundId: ref.RefundId,
                  targetStatus: "FAILED",
                  actorUserId: auth.session.userId,
                  remarks: classified.message,
                }),
              { isolation: "SERIALIZABLE", operationName: "refund_mark_failed" },
            );
            return apiError("GATEWAY_REFUND_FAILED", classified.message, 400);
          }

          // Ambiguous timeout / 5xx: keep Status = 'PROCESSING' and raise reconciliation alert!
          await withTransaction(
            async (tx) => {
              await recordPaymentReconciliationTx(tx, {
                issueType: "STUCK_REFUND",
                orderId: ref.OrderId,
                paymentId: ref.PaymentId,
                refundId: ref.RefundId,
                gatewayPaymentId: ref.GatewayPaymentId,
                expectedAmount: ref.RefundAmount,
                internalAmount: ref.RefundAmount,
                recommendedAction:
                  "Gateway call timed out/failed ambiguously. Run PATCH /api/admin/refunds with SYNC_GATEWAY before retrying.",
                notes: classified.message,
              });
            },
            { isolation: "READ_COMMITTED", operationName: "refund_flag_ambiguous" },
          );
          logger.error("razorpay_refund_ambiguous_timeout", err, { refundId: ref.RefundId });
          return apiError(
            "GATEWAY_REFUND_AMBIGUOUS",
            "Gateway timed out while processing refund. Refund remains PROCESSING and was queued for reconciliation so it is never issued twice.",
            504,
          );
        }
      }

      const targetStatus = ref.Gateway === "IN_STORE" || gwRefundId ? "REFUNDED" : "APPROVED";

      const finalOutcome = await withTransaction(
        (tx) =>
          finalizeRefundSettlementTx(tx, {
            refundId: ref.RefundId,
            gatewayRefundId: gwRefundId,
            targetStatus,
            actorUserId: auth.session.userId,
            remarks: parsed.data.notes,
          }),
        { isolation: "SERIALIZABLE", operationName: "refund_finalize_settlement" },
      );

      await recordAuditLog({
        actorUserId: auth.session.userId,
        actorRole: auth.session.roles[0],
        action: "REFUND_APPROVED",
        entityType: "REFUND",
        entityId: parsed.data.refundId,
        after: finalOutcome,
        ipAddress: ip,
      });

      return apiOk({
        status: finalOutcome.status,
        gatewayRefundId: gwRefundId,
        fullOrderRefunded: finalOutcome.fullOrderRefunded,
      });
    },
  );
}

/**
 * Safe recovery endpoint for PROCESSING / APPROVED refunds whose gateway state may be unknown after a timeout or crash.
 * Always queries Razorpay BEFORE deciding whether a refund already occurred.
 */
export async function PATCH(req: NextRequest) {
  return runWithCorrelation(
    {
      correlationId: req.headers.get("x-correlation-id") ?? undefined,
      route: "/api/admin/refunds",
    },
    async () => {
      const auth = await requireAdmin("refunds.approve");
      if (!auth.ok) return auth.response;

      const body = await req.json().catch(() => null);
      const parsed = RefundReconcileSchema.safeParse(body);
      if (!parsed.success) {
        return apiError("VALIDATION_ERROR", "Invalid reconciliation payload.", 400);
      }

      const pool = await getDbPool();
      const rowRes = await pool.request().input("RefId", sql.BigInt, parsed.data.refundId).query<{
        RefundId: number;
        PaymentId: number;
        OrderId: number;
        RefundAmount: number;
        Status: string;
        Gateway: string;
        GatewayRefundId: string | null;
        GatewayPaymentId: string | null;
      }>(`
          SELECT TOP 1 r.RefundId, r.PaymentId, r.OrderId, r.RefundAmount, r.Status, p.Gateway, r.GatewayRefundId, pt.GatewayPaymentId
          FROM dbo.Refunds r
          INNER JOIN dbo.Payments p ON p.PaymentId = r.PaymentId
          LEFT JOIN dbo.PaymentTransactions pt ON pt.PaymentId = p.PaymentId AND pt.Status = 'CAPTURED'
          WHERE r.RefundId = @RefId
        `);
      const ref = rowRes.recordset[0];
      if (!ref) return apiError("NOT_FOUND", "Refund request not found.", 404);
      if (ref.Status === "REFUNDED" || ref.Status === "REJECTED") {
        return apiOk({
          status: ref.Status,
          alreadyFinalized: true,
          gatewayRefundId: ref.GatewayRefundId,
        });
      }
      if (!["PROCESSING", "APPROVED", "FAILED"].includes(ref.Status)) {
        return apiError(
          "INVALID_STATE",
          `Refund in status ${ref.Status} cannot be reconciled here.`,
          409,
        );
      }

      if (ref.Gateway === "IN_STORE" || !isRazorpayConfigured()) {
        if (parsed.data.action === "RETRY_GATEWAY" && ref.Gateway === "IN_STORE") {
          const res = await withTransaction(
            (tx) =>
              finalizeRefundSettlementTx(tx, {
                refundId: ref.RefundId,
                targetStatus: "REFUNDED",
                actorUserId: auth.session.userId,
                remarks: parsed.data.notes ?? "In-store refund reconciled",
              }),
            { isolation: "SERIALIZABLE", operationName: "refund_reconcile_instore" },
          );
          return apiOk(res);
        }
        return apiError(
          "GATEWAY_UNCONFIGURED",
          "Razorpay gateway credentials are not configured.",
          503,
        );
      }

      // Query Razorpay BEFORE initiating any retry refund!
      let matchedGwRefund: { id: string; status: string } | null = null;
      if (ref.GatewayRefundId) {
        const fetched = await fetchRazorpayRefund(ref.GatewayRefundId).catch(() => null);
        if (fetched) matchedGwRefund = { id: fetched.id, status: fetched.status };
      } else if (ref.GatewayPaymentId) {
        const existingGwList = await fetchRazorpayPaymentRefunds(ref.GatewayPaymentId).catch(
          () => [],
        );
        const refPaise = paiseToRazorpayInt(parseInrToPaise(ref.RefundAmount));
        const matchByNote = existingGwList.find((g) => g.notes?.refundId === String(ref.RefundId));
        const matchByAmt =
          matchByNote ?? existingGwList.find((g) => g.amount === refPaise && g.status !== "failed");
        if (matchByAmt) matchedGwRefund = { id: matchByAmt.id, status: matchByAmt.status };
      }

      if (matchedGwRefund) {
        if (matchedGwRefund.status === "processed") {
          const settled = await withTransaction(
            (tx) =>
              finalizeRefundSettlementTx(tx, {
                refundId: ref.RefundId,
                gatewayRefundId: matchedGwRefund.id,
                targetStatus: "REFUNDED",
                actorUserId: auth.session.userId,
                remarks: parsed.data.notes ?? "Synced existing processed Razorpay refund",
              }),
            { isolation: "SERIALIZABLE", operationName: "refund_sync_processed" },
          );
          return apiOk({ ...settled, gatewayRefundId: matchedGwRefund.id });
        }
        if (matchedGwRefund.status === "failed") {
          const settled = await withTransaction(
            (tx) =>
              finalizeRefundSettlementTx(tx, {
                refundId: ref.RefundId,
                gatewayRefundId: matchedGwRefund.id,
                targetStatus: "FAILED",
                actorUserId: auth.session.userId,
                remarks: "Razorpay reported refund failed during reconciliation",
              }),
            { isolation: "SERIALIZABLE", operationName: "refund_sync_failed" },
          );
          return apiOk({ ...settled, gatewayRefundId: matchedGwRefund.id });
        }
        return apiOk({
          status: ref.Status,
          gatewayStatus: matchedGwRefund.status,
          gatewayRefundId: matchedGwRefund.id,
        });
      }

      if (parsed.data.action === "SYNC_GATEWAY") {
        return apiOk({
          status: ref.Status,
          gatewayFound: false,
          message: "No matching Razorpay refund found yet for this payment.",
        });
      }

      // RETRY_GATEWAY only when Gateway lookup confirmed no refund exists yet
      if (!ref.GatewayPaymentId) {
        return apiError("MISSING_GATEWAY_PAYMENT", "Captured Razorpay payment ID not found.", 409);
      }

      const gw = await createRazorpayRefund({
        gatewayPaymentId: ref.GatewayPaymentId,
        amountPaise: paiseToRazorpayInt(parseInrToPaise(ref.RefundAmount)),
        notes: { refundId: String(ref.RefundId), reason: parsed.data.notes ?? "Reconciled retry" },
      });

      const settled = await withTransaction(
        (tx) =>
          finalizeRefundSettlementTx(tx, {
            refundId: ref.RefundId,
            gatewayRefundId: gw.id,
            targetStatus: "REFUNDED",
            actorUserId: auth.session.userId,
            remarks: parsed.data.notes ?? "Retried refund completed after gateway verification",
          }),
        { isolation: "SERIALIZABLE", operationName: "refund_retry_complete" },
      );

      await recordAuditLog({
        actorUserId: auth.session.userId,
        actorRole: auth.session.roles[0],
        action: "REFUND_RECONCILED_AND_COMPLETED",
        entityType: "REFUND",
        entityId: ref.RefundId,
        after: { gatewayRefundId: gw.id, ...settled },
        ipAddress: getClientIp(req),
      });

      return apiOk({ ...settled, gatewayRefundId: gw.id });
    },
  );
}
