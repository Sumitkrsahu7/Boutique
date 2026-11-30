import { NextRequest, NextResponse } from "next/server";
import { sha256Hex } from "@/backend/auth/crypto";
import { verifyRazorpayWebhookSignature } from "@/backend/integrations/razorpay";
import { getDbPool, sql } from "@/database/connection/pool";
import { withTransaction } from "@/database/connection/tx";
import { incrementMetric, logger } from "@/backend/config/logger";
import { runWithCorrelation } from "@/backend/config/request-context";
import { queueNotification } from "@/backend/integrations/notifications";
import {
  captureVerifiedGatewayPaymentTx,
  finalizeRefundSettlementTx,
  recordPaymentReconciliationTx,
} from "@/database/repositories/commerce.repository";

const MAX_WEBHOOK_BYTES = 262_144;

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
  return runWithCorrelation(
    {
      correlationId: req.headers.get("x-correlation-id") ?? undefined,
      route: "/api/webhooks/razorpay",
    },
    async () => {
      const declaredLen = Number(req.headers.get("content-length") ?? "0");
      if (Number.isFinite(declaredLen) && declaredLen > MAX_WEBHOOK_BYTES) {
        return NextResponse.json(
          { ok: false, error: { code: "PAYLOAD_TOO_LARGE" } },
          { status: 413 },
        );
      }

      const rawBody = await req.text();
      if (Buffer.byteLength(rawBody, "utf8") > MAX_WEBHOOK_BYTES) {
        return NextResponse.json(
          { ok: false, error: { code: "PAYLOAD_TOO_LARGE" } },
          { status: 413 },
        );
      }

      const signature = req.headers.get("x-razorpay-signature") ?? "";
      const eventId = (req.headers.get("x-razorpay-event-id") ?? "").trim();

      if (!verifyRazorpayWebhookSignature(rawBody, signature)) {
        return NextResponse.json(
          { ok: false, error: { code: "INVALID_SIGNATURE" } },
          { status: 401 },
        );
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
      const payEntity = parsed.payload?.payment?.entity;
      const refEntity = parsed.payload?.refund?.entity;
      const gwOrderId = payEntity?.order_id ?? null;
      const gwPayId = payEntity?.id ?? refEntity?.payment_id ?? null;
      const gwRefundId = refEntity?.id ?? null;

      const bodyHash = sha256Hex(rawBody);
      const dedupId = (eventId || `${eventType}:${gwPayId ?? gwRefundId ?? bodyHash}`).slice(
        0,
        120,
      );
      const redactedPayloadJson = sanitizeWebhookPayloadForStorage(
        parsed as unknown as Record<string, unknown>,
        eventType,
      );

      try {
        const pool = await getDbPool();
        const existingPre = await pool
          .request()
          .input("ExternalId", sql.VarChar(120), dedupId)
          .query<{ WebhookEventId: number; ProcessingStatus: string }>(
            "SELECT WebhookEventId, ProcessingStatus FROM dbo.PaymentWebhookEvents WHERE ExternalEventId = @ExternalId",
          );

        if (existingPre.recordset[0]?.ProcessingStatus === "PROCESSED") {
          incrementMetric("webhooks.duplicate");
          return NextResponse.json({ ok: true, duplicate: true }, { status: 200 });
        }

        const result = await withTransaction(
          async (tx) => {
            let notifyCustomer: { userId: number; orderNumber: string; issueType: string } | null =
              null;
            const existingRow = await new sql.Request(tx)
              .input("ExternalId", sql.VarChar(120), dedupId)
              .query<{
                WebhookEventId: number;
                ProcessingStatus: string;
              }>(
                "SELECT WebhookEventId, ProcessingStatus FROM dbo.PaymentWebhookEvents WITH (UPDLOCK, HOLDLOCK) WHERE ExternalEventId = @ExternalId",
              );

            if (existingRow.recordset[0]) {
              if (existingRow.recordset[0].ProcessingStatus === "PROCESSED") {
                return {
                  duplicate: true as const,
                  amountMismatch: false as const,
                  notifyCustomer: null,
                };
              }
              await new sql.Request(tx)
                .input("ExternalId", sql.VarChar(120), dedupId)
                .input("GwOrd", sql.VarChar(100), gwOrderId)
                .input("GwPay", sql.VarChar(100), gwPayId)
                .input("GwRef", sql.VarChar(100), gwRefundId).query(`
                  UPDATE dbo.PaymentWebhookEvents
                  SET AttemptCount = AttemptCount + 1,
                      ProcessingStatus = 'RECEIVED',
                      GatewayOrderId = COALESCE(GatewayOrderId, @GwOrd),
                      GatewayPaymentId = COALESCE(GatewayPaymentId, @GwPay),
                      GatewayRefundId = COALESCE(GatewayRefundId, @GwRef)
                  WHERE ExternalEventId = @ExternalId
                `);
            } else {
              try {
                await new sql.Request(tx)
                  .input("ExternalId", sql.VarChar(120), dedupId)
                  .input("EventType", sql.VarChar(80), eventType)
                  .input("Payload", sql.NVarChar(sql.MAX), redactedPayloadJson)
                  .input("GwOrd", sql.VarChar(100), gwOrderId)
                  .input("GwPay", sql.VarChar(100), gwPayId)
                  .input("GwRef", sql.VarChar(100), gwRefundId).query(`
                    INSERT INTO dbo.PaymentWebhookEvents (
                      Gateway, ExternalEventId, EventType, SignatureValid, ProcessingStatus, PayloadJson,
                      AttemptCount, GatewayOrderId, GatewayPaymentId, GatewayRefundId
                    )
                    VALUES (
                      'RAZORPAY', @ExternalId, @EventType, 1, 'RECEIVED', @Payload,
                      1, @GwOrd, @GwPay, @GwRef
                    )
                  `);
              } catch (insertErr: unknown) {
                const sqlNum = (insertErr as { number?: number } | null)?.number;
                if (sqlNum === 2601 || sqlNum === 2627) {
                  return {
                    duplicate: true as const,
                    amountMismatch: false as const,
                    notifyCustomer: null,
                  };
                }
                throw insertErr;
              }
            }

            if (eventType === "payment.captured") {
              if (!payEntity?.id || !payEntity?.order_id) {
                await new sql.Request(tx)
                  .input("ExternalId", sql.VarChar(120), dedupId)
                  .input("Err", sql.NVarChar(500), "Missing payment.entity.id or order_id").query(`
                    UPDATE dbo.PaymentWebhookEvents
                    SET ProcessingStatus = 'FAILED', LastError = @Err, ProcessedAtUtc = SYSUTCDATETIME()
                    WHERE ExternalEventId = @ExternalId
                  `);
                return { duplicate: false as const, amountMismatch: false as const };
              }

              const capOutcome = await captureVerifiedGatewayPaymentTx(tx, {
                source: "WEBHOOK",
                razorpayOrderId: payEntity.order_id,
                razorpayPaymentId: payEntity.id,
                gatewayMethod: payEntity.method ?? "upi",
                gatewayAmountPaise: payEntity.amount,
                gatewayCurrency: payEntity.currency,
                remarks: "Payment reconciled via Razorpay webhook",
              });

              if (!capOutcome.ok) {
                if (capOutcome.code === "AMOUNT_MISMATCH") {
                  await new sql.Request(tx)
                    .input("ExternalId", sql.VarChar(120), dedupId)
                    .input("Err", sql.NVarChar(500), capOutcome.message).query(`
                      UPDATE dbo.PaymentWebhookEvents
                      SET ProcessingStatus = 'FAILED', LastError = @Err, ProcessedAtUtc = SYSUTCDATETIME()
                      WHERE ExternalEventId = @ExternalId
                    `);
                  return {
                    duplicate: false as const,
                    amountMismatch: true as const,
                    notifyCustomer: null,
                  };
                }

                if (capOutcome.code === "RECONCILIATION_REQUIRED") {
                  await new sql.Request(tx)
                    .input("ExternalId", sql.VarChar(120), dedupId)
                    .input(
                      "Err",
                      sql.NVarChar(500),
                      `Reconciliation flagged (${capOutcome.issueType}): ${capOutcome.message}`,
                    ).query(`
                      UPDATE dbo.PaymentWebhookEvents
                      SET ProcessingStatus = 'PROCESSED', LastError = @Err, ProcessedAtUtc = SYSUTCDATETIME()
                      WHERE ExternalEventId = @ExternalId
                    `);
                  return {
                    duplicate: false as const,
                    amountMismatch: false as const,
                    notifyCustomer: null,
                  };
                }

                await new sql.Request(tx)
                  .input("ExternalId", sql.VarChar(120), dedupId)
                  .input("Err", sql.NVarChar(500), `${capOutcome.code}: ${capOutcome.message}`)
                  .query(`
                    UPDATE dbo.PaymentWebhookEvents
                    SET ProcessingStatus = 'FAILED', LastError = @Err, ProcessedAtUtc = SYSUTCDATETIME()
                    WHERE ExternalEventId = @ExternalId
                  `);
                return {
                  duplicate: false as const,
                  amountMismatch: false as const,
                  notifyCustomer: null,
                };
              }

              if (!capOutcome.alreadyCaptured) {
                notifyCustomer = {
                  userId: capOutcome.customerUserId,
                  orderNumber: capOutcome.orderNumber,
                  issueType: "CAPTURED",
                };
              }
            } else if (eventType === "payment.authorized") {
              if (gwOrderId && gwPayId) {
                await new sql.Request(tx)
                  .input("GwOrdId", sql.VarChar(100), gwOrderId)
                  .input("GwPayId", sql.VarChar(100), gwPayId)
                  .input("Method", sql.VarChar(40), payEntity?.method ?? "upi").query(`
                    UPDATE pt
                    SET pt.GatewayPaymentId = COALESCE(pt.GatewayPaymentId, @GwPayId),
                        pt.Method = COALESCE(@Method, pt.Method),
                        pt.Status = CASE WHEN pt.Status = 'CREATED' THEN 'AUTHORIZED' ELSE pt.Status END
                    FROM dbo.PaymentTransactions pt
                    WHERE pt.GatewayOrderId = @GwOrdId AND pt.Status IN ('CREATED', 'FAILED');
                    UPDATE p
                    SET p.Status = CASE WHEN p.Status IN ('CREATED', 'FAILED') THEN 'PENDING' ELSE p.Status END,
                        p.UpdatedAtUtc = SYSUTCDATETIME()
                    FROM dbo.Payments p
                    INNER JOIN dbo.PaymentTransactions pt ON pt.PaymentId = p.PaymentId
                    WHERE pt.GatewayOrderId = @GwOrdId AND p.Status IN ('CREATED', 'FAILED');
                  `);
              }
            } else if (eventType === "payment.failed") {
              if (gwOrderId) {
                await new sql.Request(tx).input("GwOrdId", sql.VarChar(100), gwOrderId).query(`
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
            } else if (
              eventType === "refund.created" ||
              eventType === "refund.processed" ||
              eventType === "refund.failed"
            ) {
              if (refEntity?.id) {
                if (eventType === "refund.created") {
                  // Correlate if already attached cleanly
                  await new sql.Request(tx).input("GwRefId", sql.VarChar(100), refEntity.id).query(`
                    UPDATE dbo.Refunds
                    SET Status = 'PROCESSING', UpdatedAtUtc = SYSUTCDATETIME()
                    WHERE GatewayRefundId = @GwRefId AND Status IN ('PENDING_APPROVAL', 'APPROVED');
                  `);
                } else {
                  const targetRefStatus = eventType === "refund.processed" ? "REFUNDED" : "FAILED";
                  const settled = await finalizeRefundSettlementTx(tx, {
                    gatewayRefundId: refEntity.id,
                    targetStatus: targetRefStatus,
                    remarks: `Refund ${targetRefStatus.toLowerCase()} confirmed via Razorpay webhook`,
                  });
                  if (!settled.found) {
                    // Refund webhook arrived before local Step 3 stored GatewayRefundId or initiated outside app
                    await recordPaymentReconciliationTx(tx, {
                      issueType: "STUCK_REFUND",
                      gatewayPaymentId: refEntity.payment_id ?? null,
                      gatewayRefundId: refEntity.id,
                      gatewayAmount: refEntity.amount !== undefined ? refEntity.amount / 100 : null,
                      recommendedAction:
                        "Match gateway refund ID to local Refunds row via Admin Reconciliations.",
                      notes: `Webhook ${eventType} arrived for unlinked GatewayRefundId=${refEntity.id}.`,
                    });
                    await new sql.Request(tx)
                      .input("ExternalId", sql.VarChar(120), dedupId)
                      .input(
                        "Err",
                        sql.NVarChar(500),
                        "Unlinked GatewayRefundId; flagged in reconciliations",
                      ).query(`
                        UPDATE dbo.PaymentWebhookEvents
                        SET ProcessingStatus = 'FAILED', LastError = @Err, ProcessedAtUtc = SYSUTCDATETIME()
                        WHERE ExternalEventId = @ExternalId
                      `);
                    return {
                      duplicate: false as const,
                      amountMismatch: false as const,
                      notifyCustomer: null,
                    };
                  }

                  if (settled.contradictionDetected) {
                    await new sql.Request(tx)
                      .input("ExternalId", sql.VarChar(120), dedupId)
                      .input(
                        "Err",
                        sql.NVarChar(500),
                        `Contradictory ${eventType} after REFUNDED; flagged reconciliation #${settled.reconciliationId ?? "open"}`,
                      ).query(`
                        UPDATE dbo.PaymentWebhookEvents
                        SET ProcessingStatus = 'PROCESSED', LastError = @Err, ProcessedAtUtc = SYSUTCDATETIME()
                        WHERE ExternalEventId = @ExternalId
                      `);
                    return {
                      duplicate: false as const,
                      amountMismatch: false as const,
                      notifyCustomer: null,
                    };
                  }
                }
              }
            }

            await new sql.Request(tx)
              .input("ExternalId", sql.VarChar(120), dedupId)
              .query(
                "UPDATE dbo.PaymentWebhookEvents SET ProcessingStatus = 'PROCESSED', LastError = NULL, ProcessedAtUtc = SYSUTCDATETIME() WHERE ExternalEventId = @ExternalId",
              );

            return {
              duplicate: false as const,
              amountMismatch: false as const,
              notifyCustomer,
            };
          },
          { isolation: "SERIALIZABLE", operationName: `razorpay_webhook_${eventType}` },
        );

        if (result.notifyCustomer) {
          await queueNotification({
            userId: result.notifyCustomer.userId,
            templateCode: "PAYMENT_CAPTURED",
            titleEn: `Payment Confirmed: ${result.notifyCustomer.orderNumber}`,
            titleHi: `भुगतान पुष्ट: ${result.notifyCustomer.orderNumber}`,
            bodyEn: `Your payment for order ${result.notifyCustomer.orderNumber} was confirmed cleanly.`,
            bodyHi: `ऑर्डर ${result.notifyCustomer.orderNumber} के लिए आपका भुगतान प्राप्त हो गया है।`,
          });
        }

        if (result.duplicate) {
          incrementMetric("webhooks.duplicate");
          return NextResponse.json({ ok: true, duplicate: true }, { status: 200 });
        }
        if (result.amountMismatch) {
          return NextResponse.json(
            { ok: false, error: { code: "AMOUNT_MISMATCH" } },
            { status: 422 },
          );
        }

        return NextResponse.json({ ok: true }, { status: 200 });
      } catch (err) {
        incrementMetric("webhooks.failed");
        logger.error("razorpay_webhook_failed", err, { dedupId, eventType });
        return NextResponse.json({ ok: false, error: { code: "WEBHOOK_ERROR" } }, { status: 500 });
      }
    },
  );
}
