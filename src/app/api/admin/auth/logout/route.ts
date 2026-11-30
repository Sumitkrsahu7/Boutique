import { NextRequest } from "next/server";
import { apiOk, getClientIp, recordAuditLog } from "@/backend/auth/guards";
import { getAdminSession, revokeCurrentSession } from "@/backend/auth/session";

export async function POST(req: NextRequest) {
  const session = await getAdminSession().catch(() => null);
  await revokeCurrentSession("ADMIN");
  if (session) {
    await recordAuditLog({
      actorUserId: session.userId,
      actorRole: session.roles[0] ?? "STAFF",
      action: "STAFF_LOGOUT",
      entityType: "USER",
      entityId: session.userId,
      ipAddress: getClientIp(req),
    });
  }
  return apiOk({ loggedOut: true });
}
