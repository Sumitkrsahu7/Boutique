import { NextRequest } from "next/server";
import { CheckoutCartSchema } from "@/shared/schemas/commerce";
import { apiError, apiOk, requireCustomer } from "@/backend/auth/guards";
import { AppDatabaseError } from "@/database/connection/tx";
import { checkoutCartAtomic } from "@/database/repositories/commerce.repository";
import { queueNotification } from "@/backend/integrations/notifications";
import { runWithCorrelation } from "@/backend/config/request-context";

export async function POST(req: NextRequest) {
  return runWithCorrelation(
    {
      correlationId: req.headers.get("x-correlation-id") ?? undefined,
      route: "/api/v1/checkout/cart",
      method: "POST",
    },
    async () => {
      const auth = await requireCustomer();
      if (!auth.ok) return auth.response;

      const body = await req.json().catch(() => null);
      const parsed = CheckoutCartSchema.safeParse(body);
      if (!parsed.success) {
        return apiError(
          "VALIDATION_ERROR",
          "Invalid checkout payload.",
          400,
          parsed.error.flatten(),
        );
      }

      try {
        const order = await checkoutCartAtomic({
          customerProfileId: auth.session.customerProfileId,
          customerUserId: auth.session.userId,
          couponCode: parsed.data.couponCode,
          measurementProfileId: parsed.data.measurementProfileId,
          idempotencyKey: parsed.data.idempotencyKey,
          paymentOption: parsed.data.paymentOption,
        });

        await queueNotification({
          userId: auth.session.userId,
          templateCode: "ORDER_CONFIRMED",
          titleEn: `Order Created: ${order.orderNumber}`,
          titleHi: `ऑर्डर बनाया गया: ${order.orderNumber}`,
          bodyEn: `Your in-store pickup order ${order.orderNumber} is awaiting online payment of INR ${order.expectedPayNow}.`,
          bodyHi: `आपका इन-स्टोर पिकअप ऑर्डर ${order.orderNumber} ₹${order.expectedPayNow} के ऑनलाइन भुगतान की प्रतीक्षा में है।`,
        });

        return apiOk(order, 201);
      } catch (err) {
        if (err instanceof AppDatabaseError && err.code === "INSUFFICIENT_STOCK") {
          return apiError(
            "INSUFFICIENT_STOCK",
            "One or more items just ran out of available stock.",
            409,
          );
        }
        if (err instanceof AppDatabaseError && err.code === "DB_BUSY") {
          return apiError(
            "DB_BUSY",
            "Checkout is experiencing high concurrency. Please retry shortly.",
            503,
          );
        }
        if ((err as Error).message === "EMPTY_CART") {
          return apiError("EMPTY_CART", "Your pickup bag is empty.", 400);
        }
        if ((err as Error).message === "INVALID_COUPON") {
          return apiError(
            "INVALID_COUPON",
            "Coupon code is invalid, expired, already used, or minimum order is not met.",
            400,
          );
        }
        if ((err as Error).message === "MEASUREMENT_FORBIDDEN") {
          return apiError("FORBIDDEN", "Selected measurement profile is not accessible.", 403);
        }
        return apiError("CHECKOUT_FAILED", "Could not process checkout.", 400);
      }
    },
  );
}
