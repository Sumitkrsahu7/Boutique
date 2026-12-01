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

const RAZORPAY_TIMEOUT_MS = 12_000;

async function withGatewayTimeout<T>(promise: Promise<T>, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(
        Object.assign(new Error(`Razorpay gateway timeout during ${label}`), {
          isGatewayTimeout: true,
        }),
      );
    }, RAZORPAY_TIMEOUT_MS);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function classifyGatewayError(err: unknown): {
  isAmbiguous: boolean;
  isRateLimited: boolean;
  isDuplicateRefund: boolean;
  message: string;
} {
  if (typeof err === "object" && err !== null) {
    if ("isGatewayTimeout" in err && (err as { isGatewayTimeout?: boolean }).isGatewayTimeout) {
      return {
        isAmbiguous: true,
        isRateLimited: false,
        isDuplicateRefund: false,
        message: "Razorpay gateway timed out; result unknown until reconciled.",
      };
    }
    if (
      "isAmbiguousResponse" in err &&
      (err as { isAmbiguousResponse?: boolean }).isAmbiguousResponse
    ) {
      return {
        isAmbiguous: true,
        isRateLimited: false,
        isDuplicateRefund: false,
        message:
          "Razorpay returned an unexpected or malformed response; reconcile before retrying.",
      };
    }

    const nestedErr = (err as { error?: { description?: unknown; code?: unknown } }).error;
    const rawMsg = [
      err instanceof Error ? err.message : "",
      typeof nestedErr?.description === "string" ? nestedErr.description : "",
      typeof nestedErr?.code === "string" ? nestedErr.code : "",
    ]
      .join(" ")
      .toLowerCase();

    const looksDuplicate =
      rawMsg.includes("already refunded") ||
      rawMsg.includes("already been refunded") ||
      rawMsg.includes("fully refunded") ||
      rawMsg.includes("refund has already been") ||
      rawMsg.includes("duplicate");

    const statusCode =
      "statusCode" in err ? Number((err as { statusCode?: unknown }).statusCode) : undefined;
    if (statusCode !== undefined && Number.isFinite(statusCode)) {
      if (statusCode === 429) {
        return {
          isAmbiguous: false,
          isRateLimited: true,
          isDuplicateRefund: false,
          message: "Razorpay API rate limit reached (HTTP 429). Please retry shortly.",
        };
      }
      if (statusCode >= 500) {
        return {
          isAmbiguous: true,
          isRateLimited: false,
          isDuplicateRefund: false,
          message: `Razorpay server returned ${statusCode}; result may need reconciliation.`,
        };
      }
      if (statusCode >= 400 && statusCode < 500) {
        if (looksDuplicate) {
          return {
            isAmbiguous: true,
            isRateLimited: false,
            isDuplicateRefund: true,
            message:
              "Razorpay indicated payment may already be refunded; sync gateway status before retrying.",
          };
        }
        return {
          isAmbiguous: false,
          isRateLimited: false,
          isDuplicateRefund: false,
          message: "Razorpay rejected the request as invalid or unprocessable.",
        };
      }
    }

    if (looksDuplicate) {
      return {
        isAmbiguous: true,
        isRateLimited: false,
        isDuplicateRefund: true,
        message:
          "Razorpay indicated payment may already be refunded; sync gateway status before retrying.",
      };
    }

    const code = "code" in err ? String((err as { code?: unknown }).code) : "";
    if (["ETIMEDOUT", "ECONNRESET", "EAI_AGAIN", "ENOTFOUND", "ECONNABORTED"].includes(code)) {
      return {
        isAmbiguous: true,
        isRateLimited: false,
        isDuplicateRefund: false,
        message: `Network error (${code}) communicating with Razorpay.`,
      };
    }
  }
  return {
    isAmbiguous: true,
    isRateLimited: false,
    isDuplicateRefund: false,
    message: "Ambiguous gateway communication failure; verify on Razorpay before retrying.",
  };
}

export async function createRazorpayOrder(params: {
  amountPaise: number;
  receipt: string;
  notes?: Record<string, string>;
}): Promise<{ id: string; amount: number; currency: string }> {
  const client = getRazorpayClient();
  const created = await withGatewayTimeout(
    client.orders.create({
      amount: params.amountPaise,
      currency: "INR",
      receipt: params.receipt,
      notes: params.notes,
    }),
    "orders.create",
  );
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
  const refund = await withGatewayTimeout(
    client.payments.refund(params.gatewayPaymentId, {
      amount: params.amountPaise,
      notes: params.notes,
    }),
    "payments.refund",
  );
  if (!refund || typeof refund.id !== "string" || refund.id.trim().length === 0) {
    throw Object.assign(new Error("Invalid gateway refund response"), {
      isAmbiguousResponse: true,
    });
  }
  return {
    id: refund.id,
    status: refund.status ?? "processed",
  };
}

export async function fetchRazorpayRefund(gatewayRefundId: string): Promise<{
  id: string;
  payment_id?: string;
  amount?: number;
  status: string;
}> {
  const client = getRazorpayClient();
  const refund = await withGatewayTimeout(client.refunds.fetch(gatewayRefundId), "refunds.fetch");
  if (!refund || typeof refund.id !== "string" || refund.id.trim().length === 0) {
    throw Object.assign(new Error("Invalid gateway refund lookup response"), {
      isAmbiguousResponse: true,
    });
  }
  return {
    id: refund.id,
    payment_id: refund.payment_id,
    amount: refund.amount !== undefined ? Number(refund.amount) : undefined,
    status: refund.status ?? "pending",
  };
}

export async function fetchRazorpayPaymentRefunds(
  gatewayPaymentId: string,
): Promise<Array<{ id: string; amount?: number; status: string; notes?: Record<string, string> }>> {
  const client = getRazorpayClient();
  const res = await withGatewayTimeout(
    client.payments.fetchMultipleRefund(gatewayPaymentId, { count: 25 }),
    "payments.fetchMultipleRefund",
  );
  const rawItems = (
    res as {
      items?: Array<{
        id: string;
        amount?: number;
        status?: string;
        notes?: Record<string, string>;
      }>;
    } | null
  )?.items;
  if (!Array.isArray(rawItems)) {
    throw Object.assign(new Error("Invalid gateway payment refunds list response"), {
      isAmbiguousResponse: true,
    });
  }
  return rawItems.map((it) => ({
    id: it.id,
    amount: it.amount !== undefined ? Number(it.amount) : undefined,
    status: it.status ?? "pending",
    notes: it.notes,
  }));
}

export async function fetchRazorpayOrderPayments(
  gatewayOrderId: string,
): Promise<
  Array<{ id: string; amount: number; currency: string; status: string; method?: string }>
> {
  const client = getRazorpayClient();
  const res = await withGatewayTimeout(
    client.orders.fetchPayments(gatewayOrderId),
    "orders.fetchPayments",
  );
  const items =
    (
      res as {
        items?: Array<{
          id: string;
          amount: number;
          currency: string;
          status: string;
          method?: string;
        }>;
      }
    ).items ?? [];
  return items.map((it) => ({
    id: it.id,
    amount: Number(it.amount),
    currency: it.currency,
    status: it.status,
    method: it.method,
  }));
}
