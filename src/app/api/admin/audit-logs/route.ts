import { apiOk, requireAdmin } from "@/backend/auth/guards";
import { listAuditLogsAdmin } from "@/database/repositories/admin.repository";

export async function GET() {
  const auth = await requireAdmin("audit_logs.read");
  if (!auth.ok) return auth.response;

  const logs = await listAuditLogsAdmin(100);
  return apiOk(logs);
}
