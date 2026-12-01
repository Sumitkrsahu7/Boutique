import { NextRequest, NextResponse } from "next/server";
import { getEnv } from "@/backend/config/env";
import { getClientIp, recordAuditLog } from "@/backend/auth/guards";
import {
  consumeOAuthTxCookie,
  exchangeGoogleCodeForIdentity,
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

  const tx = await consumeOAuthTxCookie("GOOGLE", returnedState);
  const locale = tx?.locale ?? "en";

  if (!tx) {
    return redirectWithStatus(req, `/${locale}/auth/login?oauth_error=INVALID_STATE`);
  }

  if (oauthErr) {
    return redirectWithStatus(req, `/${locale}/auth/login?oauth_error=PROVIDER_DENIED`);
  }

  if (!code || !tx.nonce || !tx.codeVerifier) {
    return redirectWithStatus(req, `/${locale}/auth/login?oauth_error=INVALID_CALLBACK`);
  }

  const caps = getOAuthCapabilities();
  if (!caps.google.enabled) {
    return redirectWithStatus(req, `/${locale}/auth/login?oauth_error=OAUTH_UNCONFIGURED`);
  }

  try {
    const env = getEnv();
    const identity = await exchangeGoogleCodeForIdentity({
      code,
      codeVerifier: tx.codeVerifier,
      expectedNonce: tx.nonce,
      clientId: env.GOOGLE_OAUTH_CLIENT_ID.trim(),
      clientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET.trim(),
      redirectUri: resolveOAuthRedirectUri("GOOGLE"),
    });

    if (tx.mode === "LINK" && tx.linkUserId) {
      const currentSession = await getCustomerSession().catch(() => null);
      if (!currentSession || currentSession.userId !== tx.linkUserId) {
        return redirectWithStatus(req, `/${locale}/auth/login?oauth_error=INVALID_STATE`);
      }
      const linkOutcome = await linkExternalLoginForCustomer({
        userId: tx.linkUserId,
        provider: "GOOGLE",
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
        action: "CUSTOMER_OAUTH_LINKED_GOOGLE",
        entityType: "USER",
        entityId: tx.linkUserId,
        ipAddress: ip,
      });
      return redirectWithStatus(req, `/${locale}/account?tab=profile&oauth_linked=GOOGLE`);
    }

    const outcome = await findOrLinkCustomerByOAuth({
      provider: "GOOGLE",
      providerSubject: identity.subject,
      providerEmail: identity.email,
      providerEmailVerified: identity.emailVerified,
      fullName: identity.fullName,
      preferredLocale: locale,
      consentAccepted: false,
    });

    if (!outcome.ok) {
      if (outcome.code === "CONSENT_REQUIRED") {
        const pendingToken = signOAuthCompletionToken({
          provider: "GOOGLE",
          providerSubject: identity.subject,
          providerEmail: identity.email,
          providerEmailVerified: identity.emailVerified,
          fullName: identity.fullName,
          requiresEmailInput: false,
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
      action: outcome.isNew ? "CUSTOMER_OAUTH_REGISTERED_GOOGLE" : "CUSTOMER_OAUTH_LOGIN_GOOGLE",
      entityType: "USER",
      entityId: outcome.userId,
      ipAddress: ip,
    });

    return redirectWithStatus(req, tx.nextPath);
  } catch {
    return redirectWithStatus(req, `/${locale}/auth/login?oauth_error=OAUTH_EXCHANGE_FAILED`);
  }
}
