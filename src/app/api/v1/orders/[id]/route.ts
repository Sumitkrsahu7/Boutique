import { NextRequest } from "next/server";
import { apiError, apiOk, requireCustomer } from "@/backend/auth/guards";
import { getCustomerOrderDetail } from "@/database/repositories/commerce.repository";

export async function GET(_req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireCustomer();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const orderId = Number(id);
  if (!Number.isInteger(orderId) || orderId <= 0) {
    return apiError("INVALID_ID", "Invalid order ID.", 400);
  }

  const detail = await getCustomerOrderDetail(orderId, auth.session.customerProfileId);
  if (!detail) {
    return apiError("NOT_FOUND", "Order not found.", 404);
  }

  return apiOk(detail);
}
