import { NextRequest } from "next/server";
import { z } from "zod";
import {
  apiError,
  apiOk,
  getClientIp,
  recordAuditLog,
  requireCustomer,
} from "@/backend/auth/guards";
import { getOAuthCapabilities } from "@/backend/auth/oauth";
import {
  listCustomerExternalLogins,
  unlinkCustomerExternalLogin,
} from "@/database/repositories/oauth.repository";

const UnlinkSchema = z.object({
  provider: z.enum(["GOOGLE", "FACEBOOK"]),
});

export async function GET() {
  const auth = await requireCustomer();
  if (!auth.ok) return auth.response;

  const [linked, capabilities] = await Promise.all([
    listCustomerExternalLogins(auth.session.userId),
    Promise.resolve(getOAuthCapabilities()),
  ]);

  return apiOk({
    linked,
    capabilities,
  });
}

export async function DELETE(req: NextRequest) {
  const auth = await requireCustomer();
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = UnlinkSchema.safeParse(body);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", "Valid provider (GOOGLE or FACEBOOK) is required.", 400);
  }

  const res = await unlinkCustomerExternalLogin({
    userId: auth.session.userId,
    provider: parsed.data.provider,
  });

  if (!res.ok) {
    return apiError(res.code, res.message, res.status);
  }

  await recordAuditLog({
    actorUserId: auth.session.userId,
    actorRole: "CUSTOMER",
    action: `CUSTOMER_OAUTH_UNLINKED_${parsed.data.provider}`,
    entityType: "USER",
    entityId: auth.session.userId,
    ipAddress: getClientIp(req),
  });

  return apiOk({ unlinked: true });
}
