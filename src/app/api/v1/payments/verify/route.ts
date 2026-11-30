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

export async function POST(req: NextRequest) {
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
    return apiError(res.code, res.message, 400);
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
}
