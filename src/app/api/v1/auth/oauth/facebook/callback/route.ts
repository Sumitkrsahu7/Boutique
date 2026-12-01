import { NextRequest, NextResponse } from "next/server";
import { getEnv } from "@/backend/config/env";
import { getClientIp, recordAuditLog } from "@/backend/auth/guards";
import {
  consumeOAuthTxCookie,
  exchangeFacebookCodeForIdentity,
  getOAuthCapabilities,
  resolveOAuthRedirectUri,
  signOAuthCompletionToken,
} from "@/backend/auth/oauth";
import { createSession, getCustomerSession, setSessionCookie } from "@/backend/auth/session";
import {
  findOrLinkCustomerByOAuth,
  linkExternalLoginForCustomer,
} from "@/database/repositories/oauth.repository";

function redirectWithStatus(req: NextRequest, path: string): NextResponse {
  return NextResponse.redirect(new URL(path, req.nextUrl.origin), 302);
}

export async function GET(req: NextRequest) {
  const ip = getClientIp(req);
  const sp = req.nextUrl.searchParams;
  const returnedState = sp.get("state") ?? "";
  const code = sp.get("code") ?? "";
  const oauthErr = sp.get("error");

  const tx = await consumeOAuthTxCookie("FACEBOOK", returnedState);
  const locale = tx?.locale ?? "en";

  if (!tx) {
    return redirectWithStatus(req, `/${locale}/auth/login?oauth_error=INVALID_STATE`);
  }
  if (oauthErr) {
    return redirectWithStatus(req, `/${locale}/auth/login?oauth_error=PROVIDER_DENIED`);
  }
  if (!code) {
    return redirectWithStatus(req, `/${locale}/auth/login?oauth_error=INVALID_CALLBACK`);
  }

  const caps = getOAuthCapabilities();
  if (!caps.facebook.enabled) {
    return redirectWithStatus(req, `/${locale}/auth/login?oauth_error=OAUTH_UNCONFIGURED`);
  }

  try {
    const env = getEnv();
    const identity = await exchangeFacebookCodeForIdentity({
      code,
      appId: env.FACEBOOK_OAUTH_APP_ID.trim(),
      appSecret: env.FACEBOOK_OAUTH_APP_SECRET.trim(),
      redirectUri: resolveOAuthRedirectUri("FACEBOOK"),
    });

    if (tx.mode === "LINK" && tx.linkUserId) {
      const currentSession = await getCustomerSession().catch(() => null);
      if (!currentSession || currentSession.userId !== tx.linkUserId) {
        return redirectWithStatus(req, `/${locale}/auth/login?oauth_error=INVALID_STATE`);
      }
      const linkOutcome = await linkExternalLoginForCustomer({
        userId: tx.linkUserId,
        provider: "FACEBOOK",
        providerSubject: identity.subject,
        providerEmail: identity.email,
        providerEmailVerified: identity.emailVerified,
      });
      if (!linkOutcome.ok) {
        return redirectWithStatus(
          req,
          `/${locale}/account?tab=profile&oauth_error=${linkOutcome.code}`,
        );
      }
      await recordAuditLog({
        actorUserId: tx.linkUserId,
        actorRole: "CUSTOMER",
        action: "CUSTOMER_OAUTH_LINKED_FACEBOOK",
        entityType: "USER",
        entityId: tx.linkUserId,
        ipAddress: ip,
      });
      return redirectWithStatus(req, `/${locale}/account?tab=profile&oauth_linked=FACEBOOK`);
    }

    const outcome = await findOrLinkCustomerByOAuth({
      provider: "FACEBOOK",
      providerSubject: identity.subject,
      providerEmail: identity.email,
      providerEmailVerified: identity.emailVerified,
      fullName: identity.fullName,
      preferredLocale: locale,
      consentAccepted: false,
    });

    if (!outcome.ok) {
      if (outcome.code === "CONSENT_REQUIRED") {
        // Handles both verified-email and Facebook missing-email onboarding safely
        const pendingToken = signOAuthCompletionToken({
          provider: "FACEBOOK",
          providerSubject: identity.subject,
          providerEmail: identity.email,
          providerEmailVerified: identity.emailVerified,
          fullName: identity.fullName,
          requiresEmailInput: !identity.email,
          locale,
          nextPath: tx.nextPath,
        });
        return redirectWithStatus(
          req,
          `/${locale}/auth/login?oauth_complete=${encodeURIComponent(pendingToken)}`,
        );
      }
      return redirectWithStatus(req, `/${locale}/auth/login?oauth_error=${outcome.code}`);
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
        ? "CUSTOMER_OAUTH_REGISTERED_FACEBOOK"
        : "CUSTOMER_OAUTH_LOGIN_FACEBOOK",
      entityType: "USER",
      entityId: outcome.userId,
      ipAddress: ip,
    });

    return redirectWithStatus(req, tx.nextPath);
  } catch {
    return redirectWithStatus(req, `/${locale}/auth/login?oauth_error=OAUTH_EXCHANGE_FAILED`);
  }
}
