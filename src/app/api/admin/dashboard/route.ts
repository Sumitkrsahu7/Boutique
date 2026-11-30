import { NextRequest } from "next/server";
import { apiError, apiOk, requireAdmin } from "@/backend/auth/guards";
import { getAdminDashboardMetrics } from "@/database/repositories/admin.repository";
import { getIntegrationsHealth } from "@/backend/integrations/status";
import { isValidIsoDate } from "@/shared/utils/date-ist";

export async function GET(req: NextRequest) {
  const auth = await requireAdmin("dashboard.view");
  if (!auth.ok) return auth.response;

  const sp = req.nextUrl.searchParams;
  const fromDate = sp.get("fromDate")?.trim() || undefined;
  const toDate = sp.get("toDate")?.trim() || undefined;
  if ((fromDate && !isValidIsoDate(fromDate)) || (toDate && !isValidIsoDate(toDate))) {
    return apiError("VALIDATION_ERROR", "Invalid date filter. Use YYYY-MM-DD.", 400);
  }

  const metrics = await getAdminDashboardMetrics({
    fromDate,
    toDate,
    permissions: auth.session.permissions,
  });

  const canInspectIntegrations =
    auth.session.roles.includes("SUPER_ADMIN") ||
    auth.session.permissions.has("settings.manage") ||
    auth.session.permissions.has("staff.manage");

  return apiOk({
    ...metrics,
    integrations: canInspectIntegrations ? getIntegrationsHealth() : [],
  });
}
