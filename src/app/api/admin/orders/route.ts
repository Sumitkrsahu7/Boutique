import { NextRequest } from "next/server";
import { apiError, apiOk, requireAdmin } from "@/backend/auth/guards";
import { listAdminOrders } from "@/database/repositories/admin.repository";

export async function GET(req: NextRequest) {
  const auth = await requireAdmin("orders.read");
  if (!auth.ok) return auth.response;

  const sp = req.nextUrl.searchParams;
  const rawPage = sp.get("page");
  const rawPageSize = sp.get("pageSize");
  const page = rawPage ? Number(rawPage) : 1;
  const pageSize = rawPageSize ? Number(rawPageSize) : 20;
  if (
    !Number.isInteger(page) ||
    page < 1 ||
    page > 1000 ||
    !Number.isInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > 100
  ) {
    return apiError("VALIDATION_ERROR", "Invalid pagination parameters.", 400);
  }

  const isTailorOnly =
    auth.session.roles.includes("TAILOR") &&
    !auth.session.roles.includes("SUPER_ADMIN") &&
    !auth.session.roles.includes("MANAGER");

  const orders = await listAdminOrders({
    status: sp.get("status") ?? undefined,
    search: sp.get("q") ?? undefined,
    page,
    pageSize,
    assignedTailorStaffId: isTailorOnly ? auth.session.staffProfileId : null,
  });

  return apiOk(orders);
}
