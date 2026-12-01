import { NextRequest } from "next/server";
import {
  OtpOnboardingCompleteSchema,
  OtpVerifySchema,
  normalizeIndianMobile,
} from "@/shared/schemas/auth";
import {
  apiError,
  apiOk,
  enforceSharedRateLimit,
  getClientIp,
  recordAuditLog,
} from "@/backend/auth/guards";
import { signOtpOnboardingToken, verifyOtpOnboardingToken } from "@/backend/auth/onboarding";
import {
  findOrCreateCustomerAccount,
  verifyOtpChallenge,
} from "@/database/repositories/auth.repository";
import { createSession, setSessionCookie } from "@/backend/auth/session";

async function issueCustomerSessionResponse(params: {
  userId: number;
  customerProfileId: number;
  isNew: boolean;
  ip: string;
  userAgent: string | null;
}) {
  const session = await createSession({
    userId: params.userId,
    scope: "CUSTOMER",
    ipAddress: params.ip,
    userAgent: params.userAgent,
  });

  await setSessionCookie("CUSTOMER", session.rawToken, session.expiresAt);
  await recordAuditLog({
    actorUserId: params.userId,
    actorRole: "CUSTOMER",
    action: params.isNew ? "CUSTOMER_REGISTERED" : "CUSTOMER_OTP_LOGIN",
    entityType: "USER",
    entityId: params.userId,
    ipAddress: params.ip,
  });

  return apiOk({
    userId: params.userId,
    customerProfileId: params.customerProfileId,
    isNew: params.isNew,
  });
}

function handleCustomerAccountError(
  err: unknown,
  onboardingContext?: {
    channel: "MOBILE" | "EMAIL";
    identifier: string;
    preferredLocale?: "en" | "hi";
  },
) {
  const errCode = (err as { code?: string } | null)?.code;
  const errMsg = (err as Error).message;
  if (errMsg === "CONSENT_REQUIRED" || errCode === "CONSENT_REQUIRED") {
    const onboardingToken = onboardingContext
      ? signOtpOnboardingToken(onboardingContext)
      : undefined;
    return apiError(
      "CONSENT_REQUIRED",
      "Accepting the Privacy Policy and Terms is required for new customer registration.",
      409,
      onboardingToken ? { onboardingToken } : undefined,
    );
  }
  if (errCode === "ONBOARDING_ALREADY_COMPLETED") {
    return apiError(
      "ONBOARDING_ALREADY_COMPLETED",
      "Account registration is already completed. Please sign in normally.",
      409,
    );
  }
  if (errCode === "EMAIL_ACCOUNT_CONFLICT") {
    return apiError(
      "EMAIL_ACCOUNT_CONFLICT",
      "Unable to complete registration with this email address. Please sign in with mobile OTP or contact support.",
      409,
    );
  }
  if (errCode === "ACCOUNT_LOCKED") {
    return apiError("ACCOUNT_LOCKED", "Account is currently inactive or locked.", 403);
  }
  return apiError("AUTH_FAILED", "Authentication failed. Please try again.", 400);
}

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

  if (
    body &&
    typeof body === "object" &&
    (body as { action?: unknown }).action === "COMPLETE_ONBOARDING"
  ) {
    const onboardingParsed = OtpOnboardingCompleteSchema.safeParse(body);
    if (!onboardingParsed.success) {
      return apiError(
        "VALIDATION_ERROR",
        "Invalid registration completion fields.",
        400,
        onboardingParsed.error.flatten(),
      );
    }

    const verified = verifyOtpOnboardingToken(onboardingParsed.data.onboardingToken);
    if (!verified) {
      return apiError(
        "ONBOARDING_EXPIRED",
        "Your OTP verification window has expired. Please request a fresh verification code.",
        401,
      );
    }

    try {
      const customer = await findOrCreateCustomerAccount({
        channel: verified.channel,
        identifier: verified.identifier,
        fullName: onboardingParsed.data.fullName,
        email: onboardingParsed.data.email,
        consentAccepted: onboardingParsed.data.consentAccepted,
        preferredLocale: onboardingParsed.data.preferredLocale ?? verified.preferredLocale,
        requireNewUser: true,
      });

      return await issueCustomerSessionResponse({
        ...customer,
        ip,
        userAgent: req.headers.get("user-agent"),
      });
    } catch (err) {
      return handleCustomerAccountError(err);
    }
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

    return await issueCustomerSessionResponse({
      ...customer,
      ip,
      userAgent: req.headers.get("user-agent"),
    });
  } catch (err) {
    return handleCustomerAccountError(err, {
      channel: parsed.data.channel,
      identifier: normalizedIdentifier,
      preferredLocale: parsed.data.preferredLocale,
    });
  }
}
