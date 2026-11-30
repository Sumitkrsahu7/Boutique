import { NextRequest } from "next/server";
import { PickupVerifySchema } from "@/shared/schemas/commerce";
import {
  apiError,
  apiOk,
  enforceSharedRateLimit,
  getClientIp,
  recordAuditLog,
  requireAdmin,
} from "@/backend/auth/guards";
import { verifyAndConfirmPickup } from "@/database/repositories/commerce.repository";

export async function POST(req: NextRequest) {
  const auth = await requireAdmin("pickup.verify");
  if (!auth.ok) return auth.response;

  const ip = getClientIp(req);
  if (!(await enforceSharedRateLimit(`pickup-verify:${auth.session.userId}:${ip}`, 15, 300))) {
    return apiError("RATE_LIMITED", "Too many pickup verification attempts. Please wait.", 429);
  }

  const body = await req.json().catch(() => null);
  const parsed = PickupVerifySchema.safeParse(body);
  if (!parsed.success) {
    return apiError(
      "VALIDATION_ERROR",
      "Invalid pickup verification details.",
      400,
      parsed.error.flatten(),
    );
  }

  if (
    !(await enforceSharedRateLimit(
      `pickup-ref:${parsed.data.pickupReference.trim().toUpperCase()}`,
      8,
      300,
    ))
  ) {
    return apiError(
      "RATE_LIMITED",
      "Too many failed attempts for this pickup reference. Please wait.",
      429,
    );
  }

  const res = await verifyAndConfirmPickup({
    pickupReference: parsed.data.pickupReference,
    pickupCode: parsed.data.pickupCode,
    staffProfileId: auth.session.staffProfileId,
    staffUserId: auth.session.userId,
    canRecordOfflinePayment: auth.session.permissions.has("payments.record_offline"),
    authorizedPersonName: parsed.data.authorizedPersonName,
    authorizedPersonPhone: parsed.data.authorizedPersonPhone,
    settleBalanceOfflineMethod: parsed.data.settleBalanceOfflineMethod,
  });

  if (!res.ok) {
    const status =
      res.code === "FORBIDDEN_PAYMENT"
        ? 403
        : res.code === "NOT_FOUND"
          ? 404
          : res.code === "INVALID_ORDER_STATE" || res.code === "OVERPAYMENT_BLOCKED"
            ? 409
            : 400;
    return apiError(res.code, res.message, status);
  }

  await recordAuditLog({
    actorUserId: auth.session.userId,
    actorRole: auth.session.roles[0],
    action: "IN_STORE_PICKUP_CONFIRMED",
    entityType: "ORDER",
    entityId: res.orderId,
    after: { receiptNumber: res.receiptNumber, pickupReference: parsed.data.pickupReference },
    ipAddress: ip,
  });

  return apiOk(res);
}
