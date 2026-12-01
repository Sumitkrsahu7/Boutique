import crypto from "node:crypto";
import { cookies } from "next/headers";
import { getEnv } from "@/backend/config/env";
import { constantTimeEqualHex, generateOpaqueToken } from "@/backend/auth/crypto";
import type { Locale } from "@/frontend/lib/i18n";

export type OAuthProvider = "GOOGLE" | "FACEBOOK";

export interface OAuthCapabilities {
  google: { enabled: boolean; configured: boolean };
  facebook: { enabled: boolean; configured: boolean };
}

export function getOAuthCapabilities(): OAuthCapabilities {
  const env = getEnv();
  const googleConfigured = Boolean(
    env.GOOGLE_OAUTH_CLIENT_ID.trim() && env.GOOGLE_OAUTH_CLIENT_SECRET.trim(),
  );
  const facebookConfigured = Boolean(
    env.FACEBOOK_OAUTH_APP_ID.trim() && env.FACEBOOK_OAUTH_APP_SECRET.trim(),
  );
  return {
    google: {
      configured: googleConfigured,
      enabled: env.ENABLE_GOOGLE_LOGIN === "true" && googleConfigured,
    },
    facebook: {
      configured: facebookConfigured,
      enabled: env.ENABLE_FACEBOOK_LOGIN === "true" && facebookConfigured,
    },
  };
}

export function resolveOAuthRedirectUri(provider: OAuthProvider): string {
  const env = getEnv();
  const override =
    provider === "GOOGLE"
      ? env.GOOGLE_OAUTH_REDIRECT_URI.trim()
      : env.FACEBOOK_OAUTH_REDIRECT_URI.trim();
  if (override) return override;
  const base = env.APP_URL.replace(/\/+$/, "");
  return provider === "GOOGLE"
    ? `${base}/api/v1/auth/oauth/google/callback`
    : `${base}/api/v1/auth/oauth/facebook/callback`;
}

export function sanitizeOAuthNextPath(rawNext: string | null | undefined, locale: Locale): string {
  if (!rawNext) return `/${locale}/account`;
  const trimmed = rawNext.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    return `/${locale}/account`;
  }
  if (/^\/admin(\/|$)/i.test(trimmed) || /^\/api(\/|$)/i.test(trimmed)) {
    return `/${locale}/account`;
  }
  return trimmed;
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = generateOpaqueToken(48);
  const codeChallenge = crypto
    .createHash("sha256")
    .update(codeVerifier, "ascii")
    .digest("base64url");
  return { codeVerifier, codeChallenge };
}

export function computeFacebookAppSecretProof(accessToken: string, appSecret: string): string {
  return crypto.createHmac("sha256", appSecret).update(accessToken, "utf8").digest("hex");
}

export function buildGoogleAuthUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  nonce: string;
  codeChallenge: string;
  locale?: Locale;
}): string {
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", params.clientId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("state", params.state);
  url.searchParams.set("nonce", params.nonce);
  url.searchParams.set("code_challenge", params.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("prompt", "select_account");
  if (params.locale) url.searchParams.set("hl", params.locale);
  return url.toString();
}

export function buildFacebookAuthUrl(params: {
  appId: string;
  redirectUri: string;
  state: string;
  locale?: Locale;
}): string {
  const url = new URL("https://www.facebook.com/v21.0/dialog/oauth");
  url.searchParams.set("client_id", params.appId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "email,public_profile");
  url.searchParams.set("state", params.state);
  if (params.locale === "hi") url.searchParams.set("locale", "hi_IN");
  return url.toString();
}

// ============================================================================
// Signed transient OAuth transaction cookie (state, nonce, PKCE code_verifier)
// ============================================================================

export interface OAuthTxPayload {
  provider: OAuthProvider;
  state: string;
  nonce?: string;
  codeVerifier?: string;
  mode: "SIGN_IN" | "LINK";
  linkUserId?: number;
  locale: Locale;
  nextPath: string;
  exp: number;
}

const OAUTH_TX_COOKIE = "__boutique_oauth_tx";
const OAUTH_TX_TTL_MS = 10 * 60 * 1000;

function signHmac(dataB64: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(dataB64, "utf8").digest("hex");
}

export function signOAuthTxToken(payload: Omit<OAuthTxPayload, "exp">, nowMs = Date.now()): string {
  const full: OAuthTxPayload = { ...payload, exp: nowMs + OAUTH_TX_TTL_MS };
  const b64 = Buffer.from(JSON.stringify(full), "utf8").toString("base64url");
  const sig = signHmac(b64, getEnv().SESSION_SIGNING_SECRET);
  return `${b64}.${sig}`;
}

export function verifyOAuthTxToken(
  token: string,
  expectedProvider: OAuthProvider,
  returnedState: string,
  nowMs = Date.now(),
): OAuthTxPayload | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [b64, sig] = parts;
  if (!b64 || !sig) return null;

  const expectedSig = signHmac(b64, getEnv().SESSION_SIGNING_SECRET);
  if (!constantTimeEqualHex(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(b64, "base64url").toString("utf8")) as OAuthTxPayload;
    if (
      parsed?.provider !== expectedProvider ||
      typeof parsed.state !== "string" ||
      typeof parsed.exp !== "number" ||
      parsed.exp < nowMs
    ) {
      return null;
    }
    if (!constantTimeEqualHex(parsed.state, returnedState)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function setOAuthTxCookie(token: string): Promise<void> {
  const cookieStore = await cookies();
  const isProd = getEnv().NODE_ENV === "production";
  cookieStore.set(OAUTH_TX_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: isProd,
    path: "/",
    maxAge: 600,
  });
}

export async function consumeOAuthTxCookie(
  expectedProvider: OAuthProvider,
  returnedState: string,
): Promise<OAuthTxPayload | null> {
  const cookieStore = await cookies();
  const raw = cookieStore.get(OAUTH_TX_COOKIE)?.value;
  cookieStore.delete(OAUTH_TX_COOKIE);
  if (!raw || !returnedState) return null;
  return verifyOAuthTxToken(raw, expectedProvider, returnedState);
}

// ============================================================================
// Short-lived signed pending completion token (DPDP consent / Facebook email)
// ============================================================================

export interface OAuthCompletionClaims {
  typ: "oauth_complete";
  provider: OAuthProvider;
  providerSubject: string;
  providerEmail: string | null;
  providerEmailVerified: boolean;
  fullName: string;
  requiresEmailInput: boolean;
  locale: Locale;
  nextPath: string;
  exp: number;
}

export function signOAuthCompletionToken(
  claims: Omit<OAuthCompletionClaims, "typ" | "exp">,
  nowMs = Date.now(),
): string {
  const full: OAuthCompletionClaims = {
    ...claims,
    typ: "oauth_complete",
    exp: nowMs + OAUTH_TX_TTL_MS,
  };
  const b64 = Buffer.from(JSON.stringify(full), "utf8").toString("base64url");
  const sig = signHmac(b64, getEnv().OTP_HMAC_SECRET);
  return `${b64}.${sig}`;
}

export function verifyOAuthCompletionToken(
  token: string,
  nowMs = Date.now(),
): OAuthCompletionClaims | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [b64, sig] = parts;
  if (!b64 || !sig) return null;

  const expectedSig = signHmac(b64, getEnv().OTP_HMAC_SECRET);
  if (!constantTimeEqualHex(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(b64, "base64url").toString("utf8"),
    ) as OAuthCompletionClaims;
    if (
      parsed?.typ !== "oauth_complete" ||
      (parsed.provider !== "GOOGLE" && parsed.provider !== "FACEBOOK") ||
      typeof parsed.providerSubject !== "string" ||
      !parsed.providerSubject ||
      typeof parsed.exp !== "number" ||
      parsed.exp < nowMs
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

// ============================================================================
// Google OIDC JWKS ID Token Validation & Provider Exchanges
// ============================================================================

export interface GoogleJwk extends crypto.JsonWebKey {
  kid?: string;
  kty: string;
  alg?: string;
  use?: string;
}

export interface VerifiedGoogleIdentity {
  subject: string;
  email: string;
  emailVerified: boolean;
  fullName: string;
}

let cachedGoogleJwks: { keys: GoogleJwk[]; expiresAt: number } | null = null;

async function defaultFetchGoogleJwks(forceRefresh = false): Promise<GoogleJwk[]> {
  if (!forceRefresh && cachedGoogleJwks && cachedGoogleJwks.expiresAt > Date.now()) {
    return cachedGoogleJwks.keys;
  }
  const res = await fetch("https://www.googleapis.com/oauth2/v3/certs", {
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error(`Failed to load Google OIDC JWKS (${res.status}).`);
  }
  const json = (await res.json()) as { keys?: GoogleJwk[] };
  const keys = Array.isArray(json?.keys) ? json.keys : [];
  cachedGoogleJwks = { keys, expiresAt: Date.now() + 60 * 60 * 1000 };
  return keys;
}

export async function verifyGoogleIdToken(params: {
  idToken: string;
  expectedNonce: string;
  clientId: string;
  nowSeconds?: number;
  loadJwks?: (forceRefresh?: boolean) => Promise<GoogleJwk[]>;
}): Promise<VerifiedGoogleIdentity> {
  const parts = params.idToken.split(".");
  if (parts.length !== 3) {
    throw new Error("Malformed Google ID token.");
  }
  const [headerB64, payloadB64, sigB64] = parts as [string, string, string];
  const header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8")) as {
    alg?: string;
    kid?: string;
  };
  if (header.alg !== "RS256" || !header.kid) {
    throw new Error("Unsupported Google ID token signature algorithm.");
  }

  const jwksLoader = params.loadJwks ?? defaultFetchGoogleJwks;
  let jwks = await jwksLoader(false);
  let matchingKey = jwks.find((k) => k.kid === header.kid && k.kty === "RSA");
  if (!matchingKey) {
    // Handle Google key rotation gracefully by busting cache once on unknown kid
    jwks = await jwksLoader(true);
    matchingKey = jwks.find((k) => k.kid === header.kid && k.kty === "RSA");
  }
  if (!matchingKey) {
    throw new Error("No matching Google signing key found for ID token.");
  }

  const keyObj = crypto.createPublicKey({ key: matchingKey, format: "jwk" });
  const sigOk = crypto.verify(
    "RSA-SHA256",
    Buffer.from(`${headerB64}.${payloadB64}`, "ascii"),
    keyObj,
    Buffer.from(sigB64, "base64url"),
  );
  if (!sigOk) {
    throw new Error("Google ID token cryptographic signature invalid.");
  }

  const claims = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as {
    iss?: string;
    aud?: string;
    sub?: string;
    nonce?: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
    exp?: number;
  };

  if (claims.iss !== "https://accounts.google.com" && claims.iss !== "accounts.google.com") {
    throw new Error("Google ID token issuer mismatch.");
  }
  if (claims.aud !== params.clientId) {
    throw new Error("Google ID token audience mismatch.");
  }
  const nowSec = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (typeof claims.exp !== "number" || claims.exp <= nowSec - 60) {
    throw new Error("Google ID token is expired.");
  }
  if (!claims.nonce || !constantTimeEqualHex(claims.nonce, params.expectedNonce)) {
    throw new Error("Google ID token nonce mismatch.");
  }
  if (!claims.sub || !claims.email || claims.email_verified !== true) {
    throw new Error("Google account must provide a verified email address.");
  }

  return {
    subject: claims.sub,
    email: claims.email.trim().toLowerCase(),
    emailVerified: true,
    fullName: (claims.name ?? "").trim() || claims.email.split("@")[0] || "Valued Patron",
  };
}

export async function exchangeGoogleCodeForIdentity(params: {
  code: string;
  codeVerifier: string;
  expectedNonce: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  fetchImpl?: typeof fetch;
  loadJwks?: () => Promise<GoogleJwk[]>;
}): Promise<VerifiedGoogleIdentity> {
  const fetcher = params.fetchImpl ?? fetch;
  const tokenRes = await fetcher("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: params.code,
      client_id: params.clientId,
      client_secret: params.clientSecret,
      redirect_uri: params.redirectUri,
      code_verifier: params.codeVerifier,
    }),
    signal: AbortSignal.timeout(10000),
  });
  const tokenJson = (await tokenRes.json().catch(() => null)) as {
    id_token?: string;
    error?: string;
  } | null;
  if (!tokenRes.ok || !tokenJson?.id_token) {
    throw new Error(tokenJson?.error || "Google authorization code exchange failed.");
  }
  return verifyGoogleIdToken({
    idToken: tokenJson.id_token,
    expectedNonce: params.expectedNonce,
    clientId: params.clientId,
    loadJwks: params.loadJwks,
  });
}

export interface VerifiedFacebookIdentity {
  subject: string;
  email: string | null;
  emailVerified: boolean;
  fullName: string;
}

export async function exchangeFacebookCodeForIdentity(params: {
  code: string;
  appId: string;
  appSecret: string;
  redirectUri: string;
  fetchImpl?: typeof fetch;
}): Promise<VerifiedFacebookIdentity> {
  const fetcher = params.fetchImpl ?? fetch;
  const tokenUrl = new URL("https://graph.facebook.com/v21.0/oauth/access_token");
  tokenUrl.searchParams.set("client_id", params.appId);
  tokenUrl.searchParams.set("client_secret", params.appSecret);
  tokenUrl.searchParams.set("redirect_uri", params.redirectUri);
  tokenUrl.searchParams.set("code", params.code);

  const tokenRes = await fetcher(tokenUrl.toString(), {
    signal: AbortSignal.timeout(10000),
  });
  const tokenJson = (await tokenRes.json().catch(() => null)) as {
    access_token?: string;
    error?: { message?: string };
  } | null;
  if (!tokenRes.ok || !tokenJson?.access_token) {
    throw new Error(tokenJson?.error?.message || "Facebook token exchange failed.");
  }

  const accessToken = tokenJson.access_token;
  const appSecretProof = computeFacebookAppSecretProof(accessToken, params.appSecret);
  const meUrl = new URL("https://graph.facebook.com/v21.0/me");
  meUrl.searchParams.set("fields", "id,name,email");
  meUrl.searchParams.set("access_token", accessToken);
  meUrl.searchParams.set("appsecret_proof", appSecretProof);

  const meRes = await fetcher(meUrl.toString(), {
    signal: AbortSignal.timeout(10000),
  });
  const meJson = (await meRes.json().catch(() => null)) as {
    id?: string;
    name?: string;
    email?: string;
    error?: { message?: string };
  } | null;
  if (!meRes.ok || !meJson?.id) {
    throw new Error(meJson?.error?.message || "Facebook profile lookup failed.");
  }

  const email = meJson.email ? meJson.email.trim().toLowerCase() : null;
  return {
    subject: meJson.id,
    email,
    // Facebook Graph API /me returns verified primary email only when email permission was granted & verified
    emailVerified: Boolean(email),
    fullName: (meJson.name ?? "").trim() || "Valued Patron",
  };
}
