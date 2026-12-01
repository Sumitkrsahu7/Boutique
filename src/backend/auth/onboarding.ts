import crypto from "node:crypto";
import { getEnv } from "@/backend/config/env";
import { constantTimeEqualHex } from "@/backend/auth/crypto";

export interface OtpOnboardingClaims {
  typ: "otp_onboarding";
  channel: "MOBILE" | "EMAIL";
  identifier: string;
  preferredLocale: "en" | "hi";
  iat: number;
  exp: number;
}

const ONBOARDING_TTL_MS = 10 * 60 * 1000;

function signPayload(payloadB64: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(payloadB64, "utf8").digest("hex");
}

/**
 * Signs a short-lived post-OTP token authorizing one new customer registration
 * once full name and DPDP consent are supplied (eliminates double-OTP friction).
 */
export function signOtpOnboardingToken(params: {
  channel: "MOBILE" | "EMAIL";
  identifier: string;
  preferredLocale?: "en" | "hi";
  nowMs?: number;
}): string {
  const now = params.nowMs ?? Date.now();
  const claims: OtpOnboardingClaims = {
    typ: "otp_onboarding",
    channel: params.channel,
    identifier: params.identifier.trim().toLowerCase(),
    preferredLocale: params.preferredLocale ?? "en",
    iat: now,
    exp: now + ONBOARDING_TTL_MS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url");
  const sigHex = signPayload(payloadB64, getEnv().OTP_HMAC_SECRET);
  return `${payloadB64}.${sigHex}`;
}

export function verifyOtpOnboardingToken(
  token: string,
  nowMs = Date.now(),
): OtpOnboardingClaims | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, providedSig] = parts;
  if (!payloadB64 || !providedSig) return null;

  const expectedSig = signPayload(payloadB64, getEnv().OTP_HMAC_SECRET);
  if (!constantTimeEqualHex(providedSig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, "base64url").toString("utf8"),
    ) as OtpOnboardingClaims;
    if (
      parsed?.typ !== "otp_onboarding" ||
      (parsed.channel !== "MOBILE" && parsed.channel !== "EMAIL") ||
      typeof parsed.identifier !== "string" ||
      parsed.identifier.length < 3 ||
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
