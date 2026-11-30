import type { Locale } from "@/frontend/lib/i18n";
import { isValidEmailAddress, normalizeIndianMobile } from "@/shared/validation/contact";

export const COUNTRY_DIAL_CODES = [
  { code: "+91", label: "IN (+91)" },
  { code: "+1", label: "US/CA (+1)" },
  { code: "+44", label: "UK (+44)" },
  { code: "+971", label: "UAE (+971)" },
  { code: "+65", label: "SG (+65)" },
  { code: "+61", label: "AU (+61)" },
] as const;

export function validateEmailField(value: string, locale: Locale, required = true): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return required
      ? locale === "hi"
        ? "कृपया अपना ईमेल पता दर्ज करें।"
        : "Please enter your email address."
      : null;
  }
  if (!isValidEmailAddress(trimmed)) {
    return locale === "hi"
      ? "कृपया मान्य ईमेल पता दर्ज करें (उदा. name@example.com)।"
      : "Enter a valid email address (e.g., name@example.com).";
  }
  return null;
}

export function validatePhoneField(
  value: string,
  countryCode: string,
  locale: Locale,
  required = true,
): { error: string | null; normalized: string } {
  const trimmed = value.trim();
  if (!trimmed) {
    return {
      error: required
        ? locale === "hi"
          ? "कृपया मोबाइल नंबर दर्ज करें।"
          : "Please enter your mobile number."
        : null,
      normalized: "",
    };
  }
  try {
    const normalized = normalizeIndianMobile(trimmed, countryCode);
    return { error: null, normalized };
  } catch {
    const msg =
      countryCode === "+91" && !trimmed.startsWith("+")
        ? locale === "hi"
          ? "कृपया 6, 7, 8 या 9 से शुरू होने वाला मान्य 10-अंकीय भारतीय मोबाइल नंबर दर्ज करें।"
          : "Enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9."
        : locale === "hi"
          ? "कृपया चुने गए देश कोड के साथ मान्य फ़ोन नंबर दर्ज करें (अक्षर या प्रतीक नहीं)।"
          : "Enter a valid phone number for the selected country code (digits only, no letters or symbols).";
    return { error: msg, normalized: trimmed };
  }
}

export function validateOtpCodeField(value: string, locale: Locale): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return locale === "hi" ? "कृपया 6-अंकीय सत्यापन OTP दर्ज करें।" : "Enter the 6-digit OTP code.";
  }
  if (!/^\d{6}$/.test(trimmed)) {
    return locale === "hi"
      ? "OTP ठीक 6 अंकों की संख्या होनी चाहिए।"
      : "OTP must be exactly 6 numeric digits.";
  }
  return null;
}

export function validateFullNameField(
  value: string,
  locale: Locale,
  required = true,
): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return required
      ? locale === "hi"
        ? "कृपया अपना पूरा नाम दर्ज करें।"
        : "Please enter your full name."
      : null;
  }
  if (trimmed.length < 2 || trimmed.length > 150) {
    return locale === "hi"
      ? "नाम 2 से 150 अक्षरों के बीच होना चाहिए।"
      : "Full name must be between 2 and 150 characters.";
  }
  return null;
}

export function validateLengthRange(
  value: string,
  min: number,
  max: number,
  locale: Locale,
  fieldLabelEn: string,
  fieldLabelHi: string,
): string | null {
  const trimmed = value.trim();
  if (min > 0 && !trimmed) {
    return locale === "hi"
      ? `कृपया ${fieldLabelHi} दर्ज करें।`
      : `Please enter ${fieldLabelEn.toLowerCase()}.`;
  }
  if (trimmed && trimmed.length < min) {
    return locale === "hi"
      ? `${fieldLabelHi} कम से कम ${min} अक्षरों का होना चाहिए।`
      : `${fieldLabelEn} must be at least ${min} characters.`;
  }
  if (trimmed.length > max) {
    return locale === "hi"
      ? `${fieldLabelHi} ${max} अक्षरों से अधिक नहीं हो सकता।`
      : `${fieldLabelEn} cannot exceed ${max} characters.`;
  }
  return null;
}

export const MAX_STUDIO_BUDGET_INR = 10_000_000;

/** Validates optional min/max studio budgets in INR, including lower <= upper bound. */
export function validateBudgetRange(minRaw: string, maxRaw: string, locale: Locale): string | null {
  const isHi = locale === "hi";
  const minVal = minRaw.trim() === "" ? null : Number(minRaw);
  const maxVal = maxRaw.trim() === "" ? null : Number(maxRaw);

  if (
    minVal !== null &&
    (!Number.isFinite(minVal) || minVal < 0 || minVal > MAX_STUDIO_BUDGET_INR)
  ) {
    return isHi
      ? `न्यूनतम बजट ₹0 से ₹${MAX_STUDIO_BUDGET_INR.toLocaleString("en-IN")} के बीच होना चाहिए।`
      : `Minimum budget must be between ₹0 and ₹${MAX_STUDIO_BUDGET_INR.toLocaleString("en-IN")}.`;
  }
  if (
    maxVal !== null &&
    (!Number.isFinite(maxVal) || maxVal < 0 || maxVal > MAX_STUDIO_BUDGET_INR)
  ) {
    return isHi
      ? `अधिकतम बजट ₹0 से ₹${MAX_STUDIO_BUDGET_INR.toLocaleString("en-IN")} के बीच होना चाहिए।`
      : `Maximum budget must be between ₹0 and ₹${MAX_STUDIO_BUDGET_INR.toLocaleString("en-IN")}.`;
  }
  if (minVal !== null && maxVal !== null && minVal > maxVal) {
    return isHi
      ? "न्यूनतम बजट अधिकतम बजट से अधिक नहीं हो सकता।"
      : "Target minimum budget cannot exceed target maximum budget.";
  }
  return null;
}

/** Validates a positive body measurement entry (> 0 and <= 499 in/cm). */
export function validateMeasurementNumber(
  raw: string,
  locale: Locale,
  fieldLabel: string,
): string | null {
  const isHi = locale === "hi";
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num <= 0 || num > 499) {
    return isHi
      ? `${fieldLabel} 0 से अधिक और 499 से कम मान होना चाहिए।`
      : `${fieldLabel} must be greater than 0 and at most 499.`;
  }
  return null;
}

export function inputBorderClass(hasError: boolean): string {
  return hasError
    ? "border-red-600 bg-red-50/30 focus:border-red-700"
    : "border-[#B89A62]/50 bg-white";
}
