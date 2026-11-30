import { NextRequest, NextResponse } from "next/server";
import { sha256Hex } from "@/backend/auth/crypto";
import {
  validateRazorpayCapturedPayment,
  verifyRazorpayWebhookSignature,
} from "@/backend/integrations/razorpay";
import { getDbPool, sql } from "@/database/connection/pool";
import { withTransaction } from "@/database/connection/tx";
import { logger } from "@/backend/config/logger";
import { paiseToRazorpayInt, parseInrToPaise } from "@/shared/utils/money";

const MAX_WEBHOOK_BYTES = 262_144;

const NON_CAPTURABLE_ORDER_STATUSES = new Set([
  "CANCELLED",
  "REFUNDED",
  "REFUND_PENDING",
  "CANCELLATION_REQUESTED",
  "COMPLETED",
  "PICKED_UP",
  "ON_HOLD",
]);

function sanitizeWebhookPayloadForStorage(
  parsed: Record<string, unknown>,
  eventType: string,
): string {
  const payload = parsed.payload as
    Record<string, Record<string, Record<string, unknown>>> | undefined;
  const payEntity = payload?.payment?.entity;
  const refEntity = payload?.refund?.entity;
  return JSON.stringify({
    event: eventType,
    payment: payEntity
      ? {
          id: payEntity.id,
          order_id: payEntity.order_id,
          status: payEntity.status,
          method: payEntity.method,
          amount: payEntity.amount,
          currency: payEntity.currency,
          error_code: payEntity.error_code,
        }
      : undefined,
    refund: refEntity
      ? {
          id: refEntity.id,
          payment_id: refEntity.payment_id,
          status: refEntity.status,
          amount: refEntity.amount,
          currency: refEntity.currency,
        }
      : undefined,
  });
}

export async function POST(req: NextRequest) {
  const declaredLen = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLen) && declaredLen > MAX_WEBHOOK_BYTES) {
    return NextResponse.json({ ok: false, error: { code: "PAYLOAD_TOO_LARGE" } }, { status: 413 });
  }

  const rawBody = await req.text();
  if (Buffer.byteLength(rawBody, "utf8") > MAX_WEBHOOK_BYTES) {
    return NextResponse.json({ ok: false, error: { code: "PAYLOAD_TOO_LARGE" } }, { status: 413 });
  }

  const signature = req.headers.get("x-razorpay-signature") ?? "";
  const eventId = (req.headers.get("x-razorpay-event-id") ?? "").trim();

  if (!verifyRazorpayWebhookSignature(rawBody, signature)) {
    return NextResponse.json({ ok: false, error: { code: "INVALID_SIGNATURE" } }, { status: 401 });
  }

  let parsed: {
    event?: string;
    payload?: {
      payment?: {
        entity?: {
          id?: string;
          order_id?: string;
          method?: string;
          amount?: number;
          currency?: string;
          error_code?: string;
        };
      };
      refund?: {
        entity?: {
          id?: string;
          payment_id?: string;
          amount?: number;
          status?: string;
        };
      };
    };
  };
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ ok: false, error: { code: "INVALID_JSON" } }, { status: 400 });
  }

  const eventType = parsed.event ?? "unknown";
  const bodyHash = sha256Hex(rawBody);
  const dedupId = (
    eventId ||
    `${eventType}:${parsed.payload?.payment?.entity?.id ?? parsed.payload?.refund?.entity?.id ?? bodyHash}`
  ).slice(0, 120);
  const redactedPayloadJson = sanitizeWebhookPayloadForStorage(
    parsed as unknown as Record<string, unknown>,
    eventType,
  );

  try {
    const pool = await getDbPool();
    const existing = await pool
      .request()
      .input("ExternalId", sql.VarChar(120), dedupId)
      .query<{ WebhookEventId: number }>(
        "SELECT WebhookEventId FROM dbo.PaymentWebhookEvents WHERE ExternalEventId = @ExternalId",
      );

    if (existing.recordset[0]) {
      return NextResponse.json({ ok: true, duplicate: true }, { status: 200 });
    }

    const result = await withTransaction(async (tx) => {
      try {
        await new sql.Request(tx)
          .input("ExternalId", sql.VarChar(120), dedupId)
          .input("EventType", sql.VarChar(80), eventType)
          .input("Payload", sql.NVarChar(sql.MAX), redactedPayloadJson).query(`
            INSERT INTO dbo.PaymentWebhookEvents (Gateway, ExternalEventId, EventType, SignatureValid, ProcessingStatus, PayloadJson)
            VALUES ('RAZORPAY', @ExternalId, @EventType, 1, 'RECEIVED', @Payload)
          `);
      } catch (insertErr: unknown) {
        const sqlNum = (insertErr as { number?: number } | null)?.number;
        if (sqlNum === 2601 || sqlNum === 2627) {
          return { duplicate: true as const, amountMismatch: false as const };
        }
        throw insertErr;
      }

      if (eventType === "payment.captured") {
        const entity = parsed.payload?.payment?.entity;
        const gwPayId = entity?.id;
        const gwOrdId = entity?.order_id;
        const method = entity?.method ?? "upi";

        if (!gwPayId || !gwOrdId) {
          await new sql.Request(tx)
            .input("ExternalId", sql.VarChar(120), dedupId)
            .query(
              "UPDATE dbo.PaymentWebhookEvents SET ProcessingStatus = 'FAILED', ProcessedAtUtc = SYSUTCDATETIME() WHERE ExternalEventId = @ExternalId",
            );
          return { duplicate: false as const, amountMismatch: false as const };
        }

        const txRow = await new sql.Request(tx).input("GwOrdId", sql.VarChar(100), gwOrdId).query<{
          PaymentId: number;
          OrderId: number;
          ExpectedAmount: number;
          PaymentStatus: string;
          OrderChannel: string;
          OrderStatus: string;
          OrderTotalAmount: number;
          OrderPaidAmount: number;
          CustomerUserId: number;
        }>(`
            SELECT TOP 1
              p.PaymentId, p.OrderId, p.ExpectedAmount, p.Status AS PaymentStatus,
              o.OrderChannel, o.Status AS OrderStatus, o.TotalAmount AS OrderTotalAmount,
              o.PaidAmount AS OrderPaidAmount, cp.UserId AS CustomerUserId
            FROM dbo.PaymentTransactions pt
            INNER JOIN dbo.Payments p WITH (UPDLOCK, HOLDLOCK) ON p.PaymentId = pt.PaymentId
            INNER JOIN dbo.Orders o WITH (UPDLOCK, HOLDLOCK) ON o.OrderId = p.OrderId
            INNER JOIN dbo.CustomerProfiles cp ON cp.CustomerProfileId = o.CustomerProfileId
            WHERE pt.GatewayOrderId = @GwOrdId
          `);

        const row = txRow.recordset[0];
        if (!row) {
          logger.warn("razorpay_webhook_unknown_order", { dedupId, gwOrdId });
          await new sql.Request(tx)
            .input("ExternalId", sql.VarChar(120), dedupId)
            .query(
              "UPDATE dbo.PaymentWebhookEvents SET ProcessingStatus = 'FAILED', ProcessedAtUtc = SYSUTCDATETIME() WHERE ExternalEventId = @ExternalId",
            );
          return { duplicate: false as const, amountMismatch: false as const };
        }

        if (row.PaymentStatus !== "CAPTURED") {
          if (NON_CAPTURABLE_ORDER_STATUSES.has(row.OrderStatus)) {
            logger.warn("razorpay_webhook_ignored_non_capturable_order", {
              dedupId,
              orderId: row.OrderId,
              orderStatus: row.OrderStatus,
            });
            await new sql.Request(tx)
              .input("ExternalId", sql.VarChar(120), dedupId)
              .query(
                "UPDATE dbo.PaymentWebhookEvents SET ProcessingStatus = 'FAILED', ProcessedAtUtc = SYSUTCDATETIME() WHERE ExternalEventId = @ExternalId",
              );
            return { duplicate: false as const, amountMismatch: false as const };
          }

          const expectedPaiseBig = parseInrToPaise(row.ExpectedAmount);
          const expectedPaise = paiseToRazorpayInt(expectedPaiseBig);
          const amountCheck = validateRazorpayCapturedPayment({
            entityAmount: entity?.amount,
            entityCurrency: entity?.currency,
            expectedPaise,
          });
          if (!amountCheck.ok) {
            logger.warn("razorpay_webhook_amount_mismatch", {
              dedupId,
              orderId: row.OrderId,
              paymentId: row.PaymentId,
              reason: amountCheck.reason,
            });
            await new sql.Request(tx)
              .input("ExternalId", sql.VarChar(120), dedupId)
              .query(
                "UPDATE dbo.PaymentWebhookEvents SET ProcessingStatus = 'FAILED', ProcessedAtUtc = SYSUTCDATETIME() WHERE ExternalEventId = @ExternalId",
              );
            return { duplicate: false as const, amountMismatch: true as const };
          }

          const orderTotalPaise = parseInrToPaise(row.OrderTotalAmount);
          const orderPaidPaise = parseInrToPaise(row.OrderPaidAmount);
          if (orderPaidPaise + expectedPaiseBig > orderTotalPaise) {
            logger.warn("razorpay_webhook_overpayment_blocked", {
              dedupId,
              orderId: row.OrderId,
              paymentId: row.PaymentId,
            });
            await new sql.Request(tx)
              .input("ExternalId", sql.VarChar(120), dedupId)
              .query(
                "UPDATE dbo.PaymentWebhookEvents SET ProcessingStatus = 'FAILED', ProcessedAtUtc = SYSUTCDATETIME() WHERE ExternalEventId = @ExternalId",
              );
            return { duplicate: false as const, amountMismatch: true as const };
          }

          await new sql.Request(tx)
            .input("PayId", sql.BigInt, row.PaymentId)
            .input("GwPayId", sql.VarChar(100), gwPayId)
            .input("Method", sql.VarChar(40), method)
            .input("Amt", sql.Decimal(12, 2), row.ExpectedAmount).query(`
              UPDATE dbo.PaymentTransactions
              SET GatewayPaymentId = @GwPayId, Method = @Method, SignatureVerified = 1, Status = 'CAPTURED'
              WHERE PaymentId = @PayId;
              UPDATE dbo.Payments
              SET PaidAmount = @Amt, Status = 'CAPTURED', UpdatedAtUtc = SYSUTCDATETIME()
              WHERE PaymentId = @PayId;
            `);

          const nextStatus =
            row.OrderStatus === "AWAITING_ADVANCE" || row.OrderStatus === "PAYMENT_VERIFICATION"
              ? row.OrderChannel === "QUOTATION_CUSTOM"
                ? "DESIGN_REVIEW"
                : "MATERIAL_PREPARATION"
              : row.OrderStatus;

          await new sql.Request(tx)
            .input("OrderId", sql.BigInt, row.OrderId)
            .input("Amt", sql.Decimal(12, 2), row.ExpectedAmount)
            .input("NextStatus", sql.VarChar(35), nextStatus).query(`
              UPDATE dbo.Orders
              SET PaidAmount = PaidAmount + @Amt, Status = @NextStatus, UpdatedAtUtc = SYSUTCDATETIME()
              WHERE OrderId = @OrderId
            `);

          if (nextStatus !== row.OrderStatus) {
            await new sql.Request(tx)
              .input("OrderId", sql.BigInt, row.OrderId)
              .input("FromStatus", sql.VarChar(35), row.OrderStatus)
              .input("ToStatus", sql.VarChar(35), nextStatus)
              .input("UserId", sql.BigInt, row.CustomerUserId).query(`
                INSERT INTO dbo.OrderStatusHistory (OrderId, FromStatus, ToStatus, ChangedByUserId, Remarks)
                VALUES (@OrderId, @FromStatus, @ToStatus, @UserId, N'Payment reconciled via Razorpay webhook')
              `);
          }
        }
      } else if (eventType === "payment.failed") {
        const gwOrdId = parsed.payload?.payment?.entity?.order_id;
        if (gwOrdId) {
          await new sql.Request(tx).input("GwOrdId", sql.VarChar(100), gwOrdId).query(`
            UPDATE pt
            SET pt.Status = 'FAILED'
            FROM dbo.PaymentTransactions pt
            WHERE pt.GatewayOrderId = @GwOrdId AND pt.Status = 'CREATED';
            UPDATE p
            SET p.Status = 'FAILED', p.UpdatedAtUtc = SYSUTCDATETIME()
            FROM dbo.Payments p
            INNER JOIN dbo.PaymentTransactions pt ON pt.PaymentId = p.PaymentId
            WHERE pt.GatewayOrderId = @GwOrdId AND p.Status IN ('CREATED', 'PENDING');
          `);
        }
      } else if (eventType === "refund.processed" || eventType === "refund.failed") {
        const refEntity = parsed.payload?.refund?.entity;
        if (refEntity?.id) {
          const nextRefStatus = eventType === "refund.processed" ? "REFUNDED" : "FAILED";
          await new sql.Request(tx)
            .input("GwRefId", sql.VarChar(100), refEntity.id)
            .input("NextStatus", sql.VarChar(25), nextRefStatus).query(`
              UPDATE dbo.Refunds
              SET Status = @NextStatus, UpdatedAtUtc = SYSUTCDATETIME()
              WHERE GatewayRefundId = @GwRefId AND Status IN ('PROCESSING', 'APPROVED')
            `);
        }
      }

      await new sql.Request(tx)
        .input("ExternalId", sql.VarChar(120), dedupId)
        .query(
          "UPDATE dbo.PaymentWebhookEvents SET ProcessingStatus = 'PROCESSED', ProcessedAtUtc = SYSUTCDATETIME() WHERE ExternalEventId = @ExternalId",
        );

      return { duplicate: false as const, amountMismatch: false as const };
    }, "SERIALIZABLE");

    if (result.duplicate) {
      return NextResponse.json({ ok: true, duplicate: true }, { status: 200 });
    }
    if (result.amountMismatch) {
      return NextResponse.json({ ok: false, error: { code: "AMOUNT_MISMATCH" } }, { status: 422 });
    }

    return NextResponse.json({ ok: true }, { status: 200 });
  } catch (err) {
    logger.error("razorpay_webhook_failed", err, { dedupId });
    return NextResponse.json({ ok: false, error: { code: "WEBHOOK_ERROR" } }, { status: 500 });
  }
}
