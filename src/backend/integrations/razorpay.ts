import crypto from "node:crypto";
import Razorpay from "razorpay";
import { getEnv } from "@/backend/config/env";

export function isRazorpayConfigured(): boolean {
  const env = getEnv();
  return Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET);
}

function getRazorpayClient(): Razorpay {
  const env = getEnv();
  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
    throw new Error("Razorpay merchant credentials are not configured.");
  }
  return new Razorpay({
    key_id: env.RAZORPAY_KEY_ID,
    key_secret: env.RAZORPAY_KEY_SECRET,
  });
}

export async function createRazorpayOrder(params: {
  amountPaise: number;
  receipt: string;
  notes?: Record<string, string>;
}): Promise<{ id: string; amount: number; currency: string }> {
  const client = getRazorpayClient();
  const created = await client.orders.create({
    amount: params.amountPaise,
    currency: "INR",
    receipt: params.receipt,
    notes: params.notes,
  });
  return {
    id: created.id,
    amount: Number(created.amount),
    currency: created.currency,
  };
}

export function verifyRazorpayPaymentSignature(params: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}): boolean {
  const env = getEnv();
  if (!env.RAZORPAY_KEY_SECRET) return false;
  const payload = `${params.razorpayOrderId}|${params.razorpayPaymentId}`;
  const expected = crypto
    .createHmac("sha256", env.RAZORPAY_KEY_SECRET)
    .update(payload, "utf8")
    .digest("hex");

  const expectedBuf = Buffer.from(expected, "utf8");
  const actualBuf = Buffer.from(params.razorpaySignature, "utf8");
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export function validateRazorpayCapturedPayment(params: {
  entityAmount: unknown;
  entityCurrency: unknown;
  expectedPaise: number;
}): { ok: true } | { ok: false; reason: string } {
  if (
    typeof params.entityAmount !== "number" ||
    !Number.isInteger(params.entityAmount) ||
    params.entityAmount <= 0
  ) {
    return { ok: false, reason: "Missing or non-integer captured payment amount." };
  }
  if (params.entityCurrency !== "INR") {
    return {
      ok: false,
      reason:
        params.entityCurrency === undefined
          ? "Missing captured payment currency."
          : `Unexpected currency '${String(params.entityCurrency)}'.`,
    };
  }
  if (params.entityAmount !== params.expectedPaise) {
    return {
      ok: false,
      reason: `Expected ${params.expectedPaise} paise, got ${params.entityAmount}.`,
    };
  }
  return { ok: true };
}

export function verifyRazorpayWebhookSignature(rawBody: string, signatureHeader: string): boolean {
  const env = getEnv();
  if (!env.RAZORPAY_WEBHOOK_SECRET || !signatureHeader) return false;
  const expected = crypto
    .createHmac("sha256", env.RAZORPAY_WEBHOOK_SECRET)
    .update(rawBody, "utf8")
    .digest("hex");

  const expectedBuf = Buffer.from(expected, "utf8");
  const actualBuf = Buffer.from(signatureHeader, "utf8");
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export async function createRazorpayRefund(params: {
  gatewayPaymentId: string;
  amountPaise: number;
  notes?: Record<string, string>;
}): Promise<{ id: string; status: string }> {
  const client = getRazorpayClient();
  const refund = await client.payments.refund(params.gatewayPaymentId, {
    amount: params.amountPaise,
    notes: params.notes,
  });
  return {
    id: refund.id,
    status: refund.status ?? "processed",
  };
}
