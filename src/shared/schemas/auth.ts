import { z } from "zod";
import {
  EMAIL_REGEX,
  isValidEmailAddress,
  normalizeIndianMobile,
} from "@/shared/validation/contact";

export { EMAIL_REGEX, isValidEmailAddress, normalizeIndianMobile };

const otpIdentifierFields = {
  channel: z.enum(["MOBILE", "EMAIL"]),
  identifier: z.string().min(5).max(254),
  purpose: z.enum(["LOGIN_OTP", "REGISTER_OTP", "EMAIL_VERIFY", "ACCOUNT_RECOVERY"]),
};

function validateChannelIdentifier(
  data: { channel: "MOBILE" | "EMAIL"; identifier: string },
  ctx: z.RefinementCtx,
) {
  const val = data.identifier.trim();
  if (data.channel === "EMAIL") {
    if (!isValidEmailAddress(val)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["identifier"],
        message: "Enter a valid email address.",
      });
    }
    return;
  }
  try {
    normalizeIndianMobile(val);
  } catch (err) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["identifier"],
      message: (err as Error).message,
    });
  }
}

export const OtpRequestSchema = z
  .object(otpIdentifierFields)
  .superRefine((data, ctx) => validateChannelIdentifier(data, ctx));

export const OtpVerifySchema = z
  .object({
    ...otpIdentifierFields,
    code: z.string().regex(/^\d{6}$/, "OTP must be 6 digits"),
    fullName: z.string().min(2).max(150).optional(),
    email: z.string().email().max(254).optional(),
    consentAccepted: z.boolean().optional(),
    preferredLocale: z.enum(["en", "hi"]).optional(),
  })
  .superRefine((data, ctx) => validateChannelIdentifier(data, ctx));

export const OtpOnboardingCompleteSchema = z.object({
  action: z.literal("COMPLETE_ONBOARDING"),
  onboardingToken: z.string().min(20).max(1000),
  fullName: z.string().min(2).max(150),
  email: z.string().email().max(254).optional(),
  consentAccepted: z.literal(true),
  preferredLocale: z.enum(["en", "hi"]).optional(),
});

export const PasswordLoginSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(8).max(128),
});

export const AccountRecoveryConfirmSchema = z.object({
  identifier: z.string().min(5).max(254),
  code: z.string().regex(/^\d{6}$/),
  newPassword: z.string().min(10).max(128),
});

export const AdminLoginSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(8).max(128),
  totpCode: z
    .string()
    .regex(/^\d{6}$/)
    .optional(),
});
