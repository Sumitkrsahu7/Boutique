import { NextRequest, NextResponse } from "next/server";
import { apiError, enforceSharedRateLimit, getClientIp } from "@/backend/auth/guards";
import { getEnv } from "@/backend/config/env";
import { generateOpaqueToken } from "@/backend/auth/crypto";
import {
  buildFacebookAuthUrl,
  getOAuthCapabilities,
  resolveOAuthRedirectUri,
  sanitizeOAuthNextPath,
  setOAuthTxCookie,
  signOAuthTxToken,
} from "@/backend/auth/oauth";
import { getCustomerSession } from "@/backend/auth/session";
import { resolveLocale } from "@/frontend/lib/i18n";

export async function GET(req: NextRequest) {
  const ip = getClientIp(req);
  if (!(await enforceSharedRateLimit(`oauth-start:${ip}`, 20, 300))) {
    return apiError("RATE_LIMITED", "Too many OAuth sign-in attempts.", 429);
  }

  const caps = getOAuthCapabilities();
  if (!caps.facebook.enabled) {
    return apiError(
      "OAUTH_UNCONFIGURED",
      "Facebook sign-in is disabled until OAuth credentials are configured on the server.",
      503,
    );
  }

  const locale = resolveLocale(req.nextUrl.searchParams.get("locale") ?? "en");
  const requestedMode = req.nextUrl.searchParams.get("mode") === "link" ? "LINK" : "SIGN_IN";
  let linkUserId: number | undefined;
  if (requestedMode === "LINK") {
    const cust = await getCustomerSession().catch(() => null);
    if (!cust) {
      return apiError("UNAUTHORIZED", "Customer session required to link Facebook login.", 401);
    }
    linkUserId = cust.userId;
  }

  const nextPath = sanitizeOAuthNextPath(req.nextUrl.searchParams.get("next"), locale);
  const state = generateOpaqueToken(24);
  const txToken = signOAuthTxToken({
    provider: "FACEBOOK",
    state,
    mode: requestedMode,
    linkUserId,
    locale,
    nextPath,
  });
  await setOAuthTxCookie(txToken);

  const env = getEnv();
  const redirectUri = resolveOAuthRedirectUri("FACEBOOK");
  const authUrl = buildFacebookAuthUrl({
    appId: env.FACEBOOK_OAUTH_APP_ID.trim(),
    redirectUri,
    state,
    locale,
  });

  return NextResponse.redirect(authUrl, 302);
}
