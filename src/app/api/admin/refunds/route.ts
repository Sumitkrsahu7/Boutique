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
import { createRazorpayRefund, isRazorpayConfigured } from "@/backend/integrations/razorpay";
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

export async function GET() {
  const auth = await requireAdmin("payments.read");
  if (!auth.ok) return auth.response;

  const pool = await getDbPool();
  const res = await pool.request().query(`
    SELECT r.RefundId, r.OrderId, r.PaymentId, o.OrderNumber, r.RefundAmount, r.ReasonCode, r.ReasonNotes, r.Status, r.GatewayRefundId, r.CreatedAtUtc
    FROM dbo.Refunds r
    INNER JOIN dbo.Orders o ON o.OrderId = r.OrderId
    ORDER BY r.CreatedAtUtc DESC
  `);
  return apiOk(res.recordset);
}

/** Create a PENDING_APPROVAL refund request bounded by refundable payment headroom (AUD-011). */
export async function PUT(req: NextRequest) {
  const auth = await requireAdmin("refunds.request");
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = RefundCreateSchema.safeParse(body);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", "Invalid refund request.", 400, parsed.error.flatten());
  }

  const reqPaise = parseInrToPaise(parsed.data.refundAmount);
  const outcome = await withTransaction(async (tx) => {
    const payRes = await new sql.Request(tx)
      .input("OrderId", sql.BigInt, parsed.data.orderId)
      .input("PayId", sql.BigInt, parsed.data.paymentId ?? null).query<{
      PaymentId: number;
      OrderId: number;
      OrderStatus: string;
      PaymentPaidAmount: number;
      PaymentStatus: string;
    }>(`
        SELECT TOP 1
          p.PaymentId, o.OrderId, o.Status AS OrderStatus, p.PaidAmount AS PaymentPaidAmount, p.Status AS PaymentStatus
        FROM dbo.Payments p WITH (UPDLOCK, HOLDLOCK)
        INNER JOIN dbo.Orders o WITH (UPDLOCK, HOLDLOCK) ON o.OrderId = p.OrderId
        WHERE p.OrderId = @OrderId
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
      .input("Notes", sql.NVarChar(1000), parsed.data.reasonNotes).query<{ RefundId: number }>(`
        INSERT INTO dbo.Refunds (PaymentId, OrderId, RequestedByUserId, RefundAmount, ReasonCode, ReasonNotes, Status)
        OUTPUT INSERTED.RefundId
        VALUES (@PayId, @OrderId, @ReqUserId, @Amt, @ReasonCode, @Notes, 'PENDING_APPROVAL')
      `);

    if (!["CANCELLED", "REFUNDED", "REFUND_PENDING"].includes(pay.OrderStatus)) {
      await new sql.Request(tx)
        .input("OrderId", sql.BigInt, pay.OrderId)
        .input("FromStatus", sql.VarChar(35), pay.OrderStatus)
        .input("UserId", sql.BigInt, auth.session.userId).query(`
          UPDATE dbo.Orders SET Status = 'REFUND_PENDING', UpdatedAtUtc = SYSUTCDATETIME() WHERE OrderId = @OrderId;
          INSERT INTO dbo.OrderStatusHistory (OrderId, FromStatus, ToStatus, ChangedByUserId, Remarks)
          VALUES (@OrderId, @FromStatus, 'REFUND_PENDING', @UserId, N'Refund request initiated');
        `);
    }

    return { ok: true as const, refundId: ins.recordset[0]!.RefundId, paymentId: pay.PaymentId };
  }, "SERIALIZABLE");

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
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin("refunds.approve");
  if (!auth.ok) return auth.response;

  const ip = getClientIp(req);
  if (!(await enforceSharedRateLimit(`admin-refund-decide:${auth.session.userId}`, 20, 300))) {
    return apiError("RATE_LIMITED", "Too many refund actions. Please wait.", 429);
  }

  const body = await req.json().catch(() => null);
  const parsed = RefundDecideSchema.safeParse(body);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", "Invalid refund decision.", 400, parsed.error.flatten());
  }

  // Step 1: Lock refund, order & payment, validate headroom, and transition to REJECTED or PROCESSING (no external HTTP inside TX)
  const step1 = await withTransaction(async (tx) => {
    const rRes = await new sql.Request(tx).input("RefId", sql.BigInt, parsed.data.refundId).query<{
      RefundId: number;
      PaymentId: number;
      OrderId: number;
      RefundAmount: number;
      Status: string;
      Gateway: string;
      GatewayPaymentId: string | null;
      PaymentPaidAmount: number;
      OrderStatus: string;
      OrderPaidAmount: number;
      CouponId: number | null;
    }>(`
        SELECT TOP 1
          r.RefundId, r.PaymentId, r.OrderId, r.RefundAmount, r.Status,
          p.Gateway, pt.GatewayPaymentId, p.PaidAmount AS PaymentPaidAmount,
          o.Status AS OrderStatus, o.PaidAmount AS OrderPaidAmount, o.CouponId
        FROM dbo.Refunds r WITH (UPDLOCK, HOLDLOCK)
        INNER JOIN dbo.Payments p WITH (UPDLOCK, HOLDLOCK) ON p.PaymentId = r.PaymentId
        INNER JOIN dbo.Orders o WITH (UPDLOCK, HOLDLOCK) ON o.OrderId = r.OrderId
        LEFT JOIN dbo.PaymentTransactions pt ON pt.PaymentId = r.PaymentId AND pt.Status = 'CAPTURED'
        WHERE r.RefundId = @RefId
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
      return {
        ok: false as const,
        code: "INVALID_STATE",
        status: 409,
        message: "Refund already decided.",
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
      return {
        ok: true as const,
        done: true as const,
        status: "REJECTED" as const,
        gatewayRefundId: null,
      };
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

    return {
      ok: true as const,
      done: false as const,
      ref,
      refPaise,
      priorPaise,
      payPaidPaise,
    };
  }, "SERIALIZABLE");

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

  const { ref, refPaise, priorPaise, payPaidPaise } = step1;

  // Step 2: Execute Razorpay refund OUTSIDE DB transaction locks
  let gwRefundId: string | null = null;
  if (ref.Gateway === "RAZORPAY" && ref.GatewayPaymentId && isRazorpayConfigured()) {
    try {
      const gw = await createRazorpayRefund({
        gatewayPaymentId: ref.GatewayPaymentId,
        amountPaise: paiseToRazorpayInt(refPaise),
        notes: { reason: parsed.data.notes },
      });
      gwRefundId = gw.id;
    } catch {
      const pool = await getDbPool();
      await pool
        .request()
        .input("RefId", sql.BigInt, ref.RefundId)
        .query(
          "UPDATE dbo.Refunds SET Status = 'FAILED', UpdatedAtUtc = SYSUTCDATETIME() WHERE RefundId = @RefId",
        );
      return apiError(
        "GATEWAY_REFUND_FAILED",
        "Razorpay refund API call failed; refund marked FAILED.",
        502,
      );
    }
  }

  // Step 3: Finalize DB balances, payment status (REFUNDED vs PARTIALLY_REFUNDED), order status, and stock release
  const isFullPaymentRefund = priorPaise + refPaise >= payPaidPaise;
  const finalRefundStatus = ref.Gateway === "IN_STORE" || gwRefundId ? "REFUNDED" : "APPROVED";

  const finalOutcome = await withTransaction(async (tx) => {
    const orderNetPaidPaise = parseInrToPaise(ref.OrderPaidAmount);
    const isFullOrderRefund = refPaise >= orderNetPaidPaise;
    const nextPayStatus = isFullPaymentRefund ? "REFUNDED" : "PARTIALLY_REFUNDED";

    await new sql.Request(tx)
      .input("RefId", sql.BigInt, ref.RefundId)
      .input("GwRef", sql.VarChar(100), gwRefundId)
      .input("Status", sql.VarChar(25), finalRefundStatus)
      .input("OrderId", sql.BigInt, ref.OrderId)
      .input("PaymentId", sql.BigInt, ref.PaymentId)
      .input("PayStatus", sql.VarChar(25), nextPayStatus)
      .input("RefAmt", sql.Decimal(12, 2), ref.RefundAmount)
      .input("IsFullOrder", sql.Bit, isFullOrderRefund ? 1 : 0).query(`
        UPDATE dbo.Refunds
        SET Status = @Status, GatewayRefundId = @GwRef, UpdatedAtUtc = SYSUTCDATETIME()
        WHERE RefundId = @RefId;

        IF @Status = 'REFUNDED'
        BEGIN
          UPDATE dbo.Payments
          SET Status = @PayStatus, UpdatedAtUtc = SYSUTCDATETIME()
          WHERE PaymentId = @PaymentId;

          UPDATE dbo.Orders
          SET PaidAmount = CASE WHEN PaidAmount >= @RefAmt THEN PaidAmount - @RefAmt ELSE 0 END,
              Status = CASE WHEN @IsFullOrder = 1 THEN 'REFUNDED' ELSE Status END,
              UpdatedAtUtc = SYSUTCDATETIME()
          WHERE OrderId = @OrderId;
        END
      `);

    if (finalRefundStatus === "REFUNDED" && isFullOrderRefund) {
      await new sql.Request(tx)
        .input("OrderId", sql.BigInt, ref.OrderId)
        .input("PerformedByUserId", sql.BigInt, auth.session.userId)
        .execute("dbo.sp_ReleaseInventoryForOrder");

      if (ref.OrderStatus !== "REFUNDED") {
        await new sql.Request(tx)
          .input("OrderId", sql.BigInt, ref.OrderId)
          .input("FromStatus", sql.VarChar(35), ref.OrderStatus)
          .input("UserId", sql.BigInt, auth.session.userId)
          .input("Remarks", sql.NVarChar(500), parsed.data.notes).query(`
            INSERT INTO dbo.OrderStatusHistory (OrderId, FromStatus, ToStatus, ChangedByUserId, Remarks)
            VALUES (@OrderId, @FromStatus, 'REFUNDED', @UserId, @Remarks)
          `);
      }

      if (ref.CouponId) {
        await new sql.Request(tx)
          .input("CouponId", sql.Int, ref.CouponId)
          .query(
            "UPDATE dbo.Coupons SET UsedCount = CASE WHEN UsedCount > 0 THEN UsedCount - 1 ELSE 0 END WHERE CouponId = @CouponId",
          );
      }
    }

    return {
      status: finalRefundStatus,
      gatewayRefundId: gwRefundId,
      fullOrderRefunded: isFullOrderRefund,
    };
  }, "SERIALIZABLE");

  await recordAuditLog({
    actorUserId: auth.session.userId,
    actorRole: auth.session.roles[0],
    action: "REFUND_APPROVED",
    entityType: "REFUND",
    entityId: parsed.data.refundId,
    after: finalOutcome,
    ipAddress: ip,
  });

  return apiOk(finalOutcome);
}
