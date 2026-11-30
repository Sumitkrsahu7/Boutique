import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiOk, getClientIp, recordAuditLog, requireAdmin } from "@/backend/auth/guards";
import { updateOrderStatusAdmin } from "@/database/repositories/admin.repository";
import { generatePickupForReadyOrder } from "@/database/repositories/commerce.repository";

const StatusSchema = z.object({
  toStatus: z.enum([
    "ORDER_RECEIVED",
    "AWAITING_APPROVAL",
    "AWAITING_ADVANCE",
    "PAYMENT_VERIFICATION",
    "DESIGN_REVIEW",
    "DESIGN_APPROVED",
    "MATERIAL_PREPARATION",
    "STITCHING_IN_PROGRESS",
    "QUALITY_CHECK",
    "READY_FOR_PICKUP",
    "ON_HOLD",
    "CANCELLED",
    "REFUND_PENDING",
    "REFUNDED",
  ]),
  remarks: z.string().max(500).optional(),
});

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin("orders.update_status");
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const orderId = Number(id);
  if (!Number.isInteger(orderId) || orderId <= 0) {
    return apiError("INVALID_ID", "Invalid order ID.", 400);
  }

  const body = await req.json().catch(() => null);
  const parsed = StatusSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(
      "VALIDATION_ERROR",
      "Invalid order status update.",
      400,
      parsed.error.flatten(),
    );
  }

  if (parsed.data.toStatus === "READY_FOR_PICKUP") {
    if (
      !auth.session.roles.includes("SUPER_ADMIN") &&
      !auth.session.roles.includes("MANAGER") &&
      !auth.session.permissions.has("pickup.verify") &&
      !auth.session.permissions.has("orders.assign_production")
    ) {
      return apiError(
        "FORBIDDEN",
        "Insufficient permissions to mark an order ready for pickup.",
        403,
      );
    }

    try {
      const pickup = await generatePickupForReadyOrder({
        orderId,
        staffUserId: auth.session.userId,
        enforceAdvancePaid: true,
      });
      if (!pickup) return apiError("NOT_FOUND", "Order not found.", 404);

      await recordAuditLog({
        actorUserId: auth.session.userId,
        actorRole: auth.session.roles[0],
        action: "ORDER_READY_FOR_PICKUP",
        entityType: "ORDER",
        entityId: orderId,
        after: { pickupReference: pickup.pickupReference },
        ipAddress: getClientIp(req),
      });
      return apiOk({ toStatus: "READY_FOR_PICKUP", pickupReference: pickup.pickupReference });
    } catch (err) {
      const msg = (err as Error).message;
      return apiError(
        msg === "ADVANCE_PAYMENT_REQUIRED"
          ? "ADVANCE_PAYMENT_REQUIRED"
          : "INVALID_STATE_TRANSITION",
        msg === "ADVANCE_PAYMENT_REQUIRED"
          ? "Required advance payment must be captured before marking ready for pickup."
          : msg,
        409,
      );
    }
  }

  const updated = await updateOrderStatusAdmin({
    orderId,
    toStatus: parsed.data.toStatus,
    actorUserId: auth.session.userId,
    actorStaffProfileId: auth.session.staffProfileId,
    actorRoles: auth.session.roles,
    actorPermissions: auth.session.permissions,
    remarks: parsed.data.remarks,
  });

  if (!updated.ok) {
    return apiError(updated.code, updated.message, updated.status);
  }

  await recordAuditLog({
    actorUserId: auth.session.userId,
    actorRole: auth.session.roles[0],
    action: "ORDER_STATUS_UPDATED",
    entityType: "ORDER",
    entityId: orderId,
    before: { status: updated.fromStatus },
    after: { status: updated.toStatus, remarks: parsed.data.remarks },
    ipAddress: getClientIp(req),
  });

  return apiOk({ fromStatus: updated.fromStatus, toStatus: updated.toStatus });
}
