import { NextRequest } from "next/server";
import { getEnv } from "@/backend/config/env";
import { PaymentCreateOrderSchema } from "@/shared/schemas/commerce";
import { apiError, apiOk, requireCustomer } from "@/backend/auth/guards";
import { createPaymentOrderForCustomer } from "@/database/repositories/commerce.repository";

export async function POST(req: NextRequest) {
  const auth = await requireCustomer();
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = PaymentCreateOrderSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(
      "VALIDATION_ERROR",
      "Invalid payment creation request.",
      400,
      parsed.error.flatten(),
    );
  }

  const res = await createPaymentOrderForCustomer({
    customerProfileId: auth.session.customerProfileId,
    orderId: parsed.data.orderId,
    purpose: parsed.data.purpose,
    idempotencyKey: parsed.data.idempotencyKey,
  });

  if (!res.ok) {
    const status = res.code === "GATEWAY_UNCONFIGURED" ? 503 : res.code === "NOT_FOUND" ? 404 : 400;
    return apiError(res.code, res.message, status);
  }

  return apiOk({
    ...res,
    razorpayKeyId: getEnv().RAZORPAY_KEY_ID,
  });
}
