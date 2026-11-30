import { NextRequest } from "next/server";
import { PaymentVerifySchema } from "@/shared/schemas/commerce";
import {
  apiError,
  apiOk,
  getClientIp,
  recordAuditLog,
  requireCustomer,
} from "@/backend/auth/guards";
import { verifyAndCaptureRazorpayPayment } from "@/database/repositories/commerce.repository";
import { runWithCorrelation } from "@/backend/config/request-context";

export async function POST(req: NextRequest) {
  return runWithCorrelation(
    {
      correlationId: req.headers.get("x-correlation-id") ?? undefined,
      route: "/api/v1/payments/verify",
      method: "POST",
    },
    async () => {
      const auth = await requireCustomer();
      if (!auth.ok) return auth.response;

      const body = await req.json().catch(() => null);
      const parsed = PaymentVerifySchema.safeParse(body);
      if (!parsed.success) {
        return apiError(
          "VALIDATION_ERROR",
          "Invalid payment verification payload.",
          400,
          parsed.error.flatten(),
        );
      }

      const res = await verifyAndCaptureRazorpayPayment({
        paymentId: parsed.data.paymentId,
        customerProfileId: auth.session.customerProfileId,
        actorUserId: auth.session.userId,
        razorpayOrderId: parsed.data.razorpayOrderId,
        razorpayPaymentId: parsed.data.razorpayPaymentId,
        razorpaySignature: parsed.data.razorpaySignature,
      });

      if (!res.ok) {
        const status =
          res.code === "NOT_FOUND"
            ? 404
            : res.code === "RECONCILIATION_REQUIRED" ||
                res.code === "ORDER_MISMATCH" ||
                res.code === "PAYMENT_ALREADY_REFUNDED"
              ? 409
              : 400;
        return apiError(res.code, res.message, status);
      }

      await recordAuditLog({
        actorUserId: auth.session.userId,
        actorRole: "CUSTOMER",
        action: "PAYMENT_VERIFIED",
        entityType: "PAYMENT",
        entityId: parsed.data.paymentId,
        after: { orderNumber: res.orderNumber, alreadyCaptured: res.alreadyCaptured },
        ipAddress: getClientIp(req),
      });

      return apiOk(res);
    },
  );
}
