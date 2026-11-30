import enMessages from "../../../messages/en.json";
import hiMessages from "../../../messages/hi.json";

export const SUPPORTED_LOCALES = ["en", "hi"] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export type Messages = typeof enMessages;

export function isValidLocale(value: string): value is Locale {
  return value === "en" || value === "hi";
}

export function resolveLocale(value: string | undefined | null): Locale {
  return value && isValidLocale(value) ? value : "en";
}

export function getMessages(locale: Locale): Messages {
  return locale === "hi" ? hiMessages : enMessages;
}

export function pickLocalized(
  locale: Locale,
  en: string | null | undefined,
  hi?: string | null,
): string {
  if (locale === "hi" && hi && hi.trim().length > 0) {
    return hi;
  }
  return en ?? "";
}
