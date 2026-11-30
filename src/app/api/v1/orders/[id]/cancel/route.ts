import { NextRequest } from "next/server";
import { OrderCancelSchema } from "@/shared/schemas/commerce";
import {
  apiError,
  apiOk,
  getClientIp,
  recordAuditLog,
  requireCustomer,
} from "@/backend/auth/guards";
import { requestCustomerCancellation } from "@/database/repositories/commerce.repository";

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireCustomer();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const orderId = Number(id);
  if (!Number.isInteger(orderId) || orderId <= 0) {
    return apiError("INVALID_ID", "Invalid order ID.", 400);
  }

  const body = await req.json().catch(() => null);
  const parsed = OrderCancelSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(
      "VALIDATION_ERROR",
      "Cancellation reason required.",
      400,
      parsed.error.flatten(),
    );
  }

  const result = await requestCustomerCancellation({
    orderId,
    customerProfileId: auth.session.customerProfileId,
    actorUserId: auth.session.userId,
    reason: parsed.data.reason,
    acknowledgedNonRefundableAdvance: parsed.data.acknowledgedNonRefundableAdvance,
  });

  if (!result.ok) {
    return apiError(result.code, result.message, 400);
  }

  await recordAuditLog({
    actorUserId: auth.session.userId,
    actorRole: "CUSTOMER",
    action: "CUSTOMER_ORDER_CANCEL_REQUESTED",
    entityType: "ORDER",
    entityId: orderId,
    after: { reason: parsed.data.reason, status: result.status },
    ipAddress: getClientIp(req),
  });

  return apiOk(result);
}
