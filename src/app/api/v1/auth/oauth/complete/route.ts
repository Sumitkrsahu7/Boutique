import { NextRequest } from "next/server";
import { z } from "zod";
import {
  apiError,
  apiOk,
  enforceSharedRateLimit,
  getClientIp,
  recordAuditLog,
} from "@/backend/auth/guards";
import { verifyOAuthCompletionToken } from "@/backend/auth/oauth";
import { createSession, setSessionCookie } from "@/backend/auth/session";
import { findOrLinkCustomerByOAuth } from "@/database/repositories/oauth.repository";

const OAuthCompleteSchema = z.object({
  token: z.string().min(20).max(2000),
  fullName: z.string().min(2).max(150),
  contactEmail: z.string().email().max(254).optional(),
  consentAccepted: z.literal(true),
});

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token") ?? "";
  const claims = verifyOAuthCompletionToken(token);
  if (!claims) {
    return apiError(
      "OAUTH_TOKEN_INVALID",
      "Your social sign-in session has expired. Please try signing in again.",
      401,
    );
  }
  return apiOk({
    provider: claims.provider,
    fullName: claims.fullName,
    providerEmail: claims.providerEmail,
    requiresEmailInput: claims.requiresEmailInput,
    nextPath: claims.nextPath,
  });
}

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  if (!(await enforceSharedRateLimit(`oauth-complete:${ip}`, 15, 300))) {
    return apiError("RATE_LIMITED", "Too many onboarding attempts.", 429);
  }

  const body = await req.json().catch(() => null);
  const parsed = OAuthCompleteSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(
      "VALIDATION_ERROR",
      "Please enter your full name and accept the Privacy Policy.",
      400,
      parsed.error.flatten(),
    );
  }

  const claims = verifyOAuthCompletionToken(parsed.data.token);
  if (!claims) {
    return apiError(
      "OAUTH_TOKEN_INVALID",
      "Your social sign-in session has expired. Please try again.",
      401,
    );
  }

  const outcome = await findOrLinkCustomerByOAuth({
    provider: claims.provider,
    providerSubject: claims.providerSubject,
    providerEmail: claims.providerEmail,
    providerEmailVerified: claims.providerEmailVerified,
    fullName: parsed.data.fullName.trim(),
    preferredLocale: claims.locale,
    consentAccepted: true,
    contactEmailFallback: claims.requiresEmailInput ? (parsed.data.contactEmail ?? null) : null,
    requireNewUser: true,
  });

  if (!outcome.ok) {
    const status =
      outcome.code === "STAFF_OAUTH_FORBIDDEN" || outcome.code === "ACCOUNT_LOCKED"
        ? 403
        : outcome.code === "OAUTH_SCHEMA_PENDING"
          ? 503
          : 409;
    return apiError(outcome.code, outcome.message, status);
  }

  const session = await createSession({
    userId: outcome.userId,
    scope: "CUSTOMER",
    ipAddress: ip,
    userAgent: req.headers.get("user-agent"),
  });
  await setSessionCookie("CUSTOMER", session.rawToken, session.expiresAt);
  await recordAuditLog({
    actorUserId: outcome.userId,
    actorRole: "CUSTOMER",
    action: outcome.isNew
      ? `CUSTOMER_OAUTH_REGISTERED_${claims.provider}`
      : `CUSTOMER_OAUTH_LOGIN_${claims.provider}`,
    entityType: "USER",
    entityId: outcome.userId,
    ipAddress: ip,
  });

  return apiOk({
    userId: outcome.userId,
    customerProfileId: outcome.customerProfileId,
    nextPath: claims.nextPath,
  });
}
