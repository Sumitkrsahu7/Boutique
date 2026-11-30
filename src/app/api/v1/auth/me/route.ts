import { NextRequest } from "next/server";
import { apiOk, getClientIp, recordAuditLog } from "@/backend/auth/guards";
import { getCustomerSession, revokeCurrentSession } from "@/backend/auth/session";

export async function GET() {
  const session = await getCustomerSession();
  return apiOk({ authenticated: Boolean(session), customer: session });
}

export async function POST(req: NextRequest) {
  const session = await getCustomerSession().catch(() => null);
  await revokeCurrentSession("CUSTOMER");
  if (session) {
    await recordAuditLog({
      actorUserId: session.userId,
      actorRole: "CUSTOMER",
      action: "CUSTOMER_LOGOUT",
      entityType: "USER",
      entityId: session.userId,
      ipAddress: getClientIp(req),
    });
  }
  return apiOk({ loggedOut: true });
}
