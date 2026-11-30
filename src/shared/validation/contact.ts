/**
 * Lightweight, dependency-free contact normalization and validation helpers
 * shared between client forms and server Zod schemas without bundling Zod
 * into browser chunks.
 */

export const EMAIL_REGEX =
  /^[a-zA-Z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-zA-Z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/;

/** Validates syntactic structure and length bounds for an email address. */
export function isValidEmailAddress(input: string): boolean {
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > 254) {
    return false;
  }
  const atIdx = trimmed.indexOf("@");
  if (atIdx <= 0 || atIdx > 64) {
    return false;
  }
  return EMAIL_REGEX.test(trimmed);
}

/**
 * Normalizes an Indian mobile number (with optional trunk `0` or `+91`) or
 * supported international E.164 number to canonical `+<digits>` form.
 * Throws a descriptive Error when the input fails strict structural rules.
 */
export function normalizeIndianMobile(input: string, defaultCountryCode = "+91"): string {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error("Mobile number is required.");
  }
  if (/[^\d+\s\-().]/.test(trimmed)) {
    throw new Error(
      "Mobile number cannot contain letters or special symbols. Enter a valid 10-digit Indian mobile or E.164 number.",
    );
  }
  const plusCount = (trimmed.match(/\+/g) ?? []).length;
  if (plusCount > 1 || (plusCount === 1 && !trimmed.startsWith("+"))) {
    throw new Error("Invalid '+' placement in mobile number.");
  }

  const compact = trimmed.replace(/[\s\-().]/g, "");

  if (compact.startsWith("+")) {
    if (compact.startsWith("+91")) {
      if (/^\+91[6-9]\d{9}$/.test(compact)) return compact;
      throw new Error("Indian mobile numbers must have 10 digits starting with 6, 7, 8, or 9.");
    }
    if (/^\+[1-9]\d{7,14}$/.test(compact)) return compact;
    throw new Error("Enter a valid international E.164 number (8 to 15 digits with country code).");
  }

  if (defaultCountryCode === "+91") {
    const withoutTrunkZero =
      compact.startsWith("0") && compact.length === 11 ? compact.slice(1) : compact;
    if (/^[6-9]\d{9}$/.test(withoutTrunkZero)) return `+91${withoutTrunkZero}`;
    throw new Error("Enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.");
  }

  const normalizedCc = defaultCountryCode.startsWith("+")
    ? defaultCountryCode
    : `+${defaultCountryCode}`;
  const combined = `${normalizedCc}${compact.replace(/^0+/, "")}`;
  if (/^\+[1-9]\d{7,14}$/.test(combined)) return combined;
  throw new Error("Enter a valid phone number for the selected country code.");
}
