import { apiOk, requireCustomer } from "@/backend/auth/guards";
import { listCustomerOrders } from "@/database/repositories/commerce.repository";

export async function GET() {
  const auth = await requireCustomer();
  if (!auth.ok) return auth.response;

  const orders = await listCustomerOrders(auth.session.customerProfileId);
  return apiOk(orders);
}
