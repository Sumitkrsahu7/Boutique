import { NextRequest } from "next/server";
import { getEnv } from "@/backend/config/env";
import { PaymentCreateOrderSchema } from "@/shared/schemas/commerce";
import { apiError, apiOk, requireCustomer } from "@/backend/auth/guards";
import { createPaymentOrderForCustomer } from "@/database/repositories/commerce.repository";
import { runWithCorrelation } from "@/backend/config/request-context";

export async function POST(req: NextRequest) {
  return runWithCorrelation(
    {
      correlationId: req.headers.get("x-correlation-id") ?? undefined,
      route: "/api/v1/payments/create-order",
      method: "POST",
    },
    async () => {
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
        const status =
          res.code === "GATEWAY_UNCONFIGURED"
            ? 503
            : res.code === "GATEWAY_UNAVAILABLE"
              ? 502
              : res.code === "NOT_FOUND"
                ? 404
                : res.code === "PAYMENT_CREATION_IN_PROGRESS" ||
                    res.code === "IDEMPOTENCY_CONFLICT" ||
                    res.code === "ALREADY_CAPTURED" ||
                    res.code === "INVALID_ORDER_STATE"
                  ? 409
                  : 400;
        const response = apiError(res.code, res.message, status);
        if (res.code === "PAYMENT_CREATION_IN_PROGRESS") {
          response.headers.set("Retry-After", "2");
        }
        return response;
      }

      return apiOk({
        ...res,
        razorpayKeyId: getEnv().RAZORPAY_KEY_ID,
      });
    },
  );
}
