import { NextRequest } from "next/server";
import { OtpRequestSchema, normalizeIndianMobile } from "@/shared/schemas/auth";
import { apiError, apiOk, enforceSharedRateLimit, getClientIp } from "@/backend/auth/guards";
import { requestOtpChallenge } from "@/database/repositories/auth.repository";
import { dispatchOtpMessage } from "@/backend/integrations/notifications";

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  if (!(await enforceSharedRateLimit(`otp:ip:${ip}`, 12, 300))) {
    return apiError("RATE_LIMITED", "Too many OTP requests. Please wait a few minutes.", 429);
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return apiError("INVALID_JSON", "Malformed JSON request body.", 400);
  }

  const parsed = OtpRequestSchema.safeParse(body);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", "Invalid OTP request fields.", 400, parsed.error.flatten());
  }

  let normalizedIdentifier: string;
  try {
    normalizedIdentifier =
      parsed.data.channel === "MOBILE"
        ? normalizeIndianMobile(parsed.data.identifier)
        : parsed.data.identifier.trim().toLowerCase();
  } catch (err) {
    return apiError("INVALID_IDENTIFIER", (err as Error).message, 400);
  }

  if (!(await enforceSharedRateLimit(`otp:id:${normalizedIdentifier}`, 5, 300))) {
    return apiError(
      "RATE_LIMITED",
      "Too many verification attempts for this number or email.",
      429,
    );
  }

  const challenge = await requestOtpChallenge({
    identifier: normalizedIdentifier,
    purpose: parsed.data.purpose,
    requestIp: ip,
  });

  if (!challenge.ok) {
    return apiError(
      "RESEND_COOLDOWN",
      `Please wait ${challenge.retryAfterSeconds} seconds before requesting another OTP.`,
      429,
    );
  }

  const delivery = await dispatchOtpMessage({
    destination: normalizedIdentifier,
    channel: parsed.data.channel === "MOBILE" ? "SMS" : "EMAIL",
    otpCode: challenge.otpCode,
    purpose: parsed.data.purpose,
  });

  return apiOk({
    sent: delivery.delivered,
    deliveryMode: delivery.mode,
    cooldownSeconds: challenge.cooldownSeconds,
    message: delivery.delivered
      ? "Verification code dispatched."
      : delivery.mode === "NOT_IMPLEMENTED"
        ? "Challenge created; external OTP/Email provider HTTP adapter is not implemented yet."
        : "Challenge created; external OTP/Email provider credentials are not configured yet.",
  });
}
