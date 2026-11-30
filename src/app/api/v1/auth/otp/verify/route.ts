import { NextRequest } from "next/server";
import { OtpVerifySchema, normalizeIndianMobile } from "@/shared/schemas/auth";
import {
  apiError,
  apiOk,
  enforceSharedRateLimit,
  getClientIp,
  recordAuditLog,
} from "@/backend/auth/guards";
import {
  findOrCreateCustomerAccount,
  verifyOtpChallenge,
} from "@/database/repositories/auth.repository";
import { createSession, setSessionCookie } from "@/backend/auth/session";

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  if (!(await enforceSharedRateLimit(`otp-verify:${ip}`, 20, 300))) {
    return apiError("RATE_LIMITED", "Too many verification attempts.", 429);
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return apiError("INVALID_JSON", "Malformed JSON body.", 400);
  }

  const parsed = OtpVerifySchema.safeParse(body);
  if (!parsed.success) {
    return apiError(
      "VALIDATION_ERROR",
      "Invalid verification payload.",
      400,
      parsed.error.flatten(),
    );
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

  if (parsed.data.purpose !== "LOGIN_OTP" && parsed.data.purpose !== "REGISTER_OTP") {
    return apiError(
      "UNSUPPORTED_PURPOSE",
      "This endpoint only accepts LOGIN_OTP or REGISTER_OTP challenges.",
      400,
    );
  }

  if (!(await enforceSharedRateLimit(`otp-verify:id:${normalizedIdentifier}`, 10, 300))) {
    return apiError("RATE_LIMITED", "Too many verification attempts for this identifier.", 429);
  }

  const check = await verifyOtpChallenge({
    identifier: normalizedIdentifier,
    purpose: parsed.data.purpose,
    code: parsed.data.code,
  });

  if (!check.ok) {
    return apiError(check.code, check.message, 400);
  }

  try {
    const customer = await findOrCreateCustomerAccount({
      channel: parsed.data.channel,
      identifier: normalizedIdentifier,
      fullName: parsed.data.fullName,
      email: parsed.data.email,
      consentAccepted: parsed.data.consentAccepted,
      preferredLocale: parsed.data.preferredLocale,
    });

    const session = await createSession({
      userId: customer.userId,
      scope: "CUSTOMER",
      ipAddress: ip,
      userAgent: req.headers.get("user-agent"),
    });

    await setSessionCookie("CUSTOMER", session.rawToken, session.expiresAt);
    await recordAuditLog({
      actorUserId: customer.userId,
      actorRole: "CUSTOMER",
      action: customer.isNew ? "CUSTOMER_REGISTERED" : "CUSTOMER_OTP_LOGIN",
      entityType: "USER",
      entityId: customer.userId,
      ipAddress: ip,
    });

    return apiOk({
      userId: customer.userId,
      customerProfileId: customer.customerProfileId,
      isNew: customer.isNew,
    });
  } catch (err) {
    const errCode = (err as { code?: string } | null)?.code;
    const errMsg = (err as Error).message;
    if (errMsg === "CONSENT_REQUIRED" || errCode === "CONSENT_REQUIRED") {
      return apiError(
        "CONSENT_REQUIRED",
        "Accepting the Privacy Policy and Terms is required for new customer registration.",
        400,
      );
    }
    if (errCode === "ACCOUNT_LOCKED") {
      return apiError("ACCOUNT_LOCKED", "Account is currently inactive or locked.", 403);
    }
    return apiError("AUTH_FAILED", "Authentication failed. Please try again.", 400);
  }
}
