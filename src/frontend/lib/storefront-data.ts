import { getEnv } from "@/backend/config/env";
import {
  getCachedBusinessSettings,
  getCachedCategories,
  type CategorySummary,
  type PublicBusinessSettings,
} from "@/database/repositories/storefront.repository";
import type { Locale } from "@/frontend/lib/i18n";

export function getSafeAppUrl(): string {
  try {
    return getEnv().APP_URL.replace(/\/$/, "");
  } catch {
    const raw = process.env.APP_URL?.trim() || process.env.RENDER_EXTERNAL_URL?.trim();
    if (raw) {
      try {
        return new URL(raw).toString().replace(/\/$/, "");
      } catch {
        // Ignore malformed fallback URL
      }
    }
    return process.env.NODE_ENV === "production" ? "" : "http://localhost:3000";
  }
}

export const FALLBACK_SETTINGS: PublicBusinessSettings = {
  brandNameEn: "Atelier [Brand Name]",
  brandNameHi: "एटेलियर [ब्रांड नाम]",
  logoUrl: null,
  taglineEn: "Bespoke Indian Couture & Custom Tailoring",
  taglineHi: "भारतीय कॉउचर एवं कस्टम टेलरिंग स्टूडियो",
  addressEn: "[Boutique Street Address], New Delhi, India",
  addressHi: "[बुटीक पता], नई दिल्ली, भारत",
  city: "New Delhi, India",
  phone: "+91-00000-00000",
  whatsAppNumber: null,
  supportEmail: "concierge@example-boutique.in",
  gstin: null,
  timezone: "Asia/Kolkata",
  defaultAdvancePercent: 15,
  readyMadeAdvancePercent: 25,
  fabricAdvancePercent: 25,
  gstMode: "INCLUSIVE",
  announcementBarEn:
    "In-Store Pickup Only · New Delhi Studio · Bespoke Consultations by Appointment",
  announcementBarHi: "केवल स्टोर से पिकअप · नई दिल्ली स्टूडियो · अपॉइंटमेंट द्वारा निजी परामर्श",
};

export async function getSafeBusinessSettings(): Promise<PublicBusinessSettings> {
  try {
    return await getCachedBusinessSettings();
  } catch {
    return FALLBACK_SETTINGS;
  }
}

export async function getSafeCategories(): Promise<CategorySummary[]> {
  try {
    return await getCachedCategories();
  } catch {
    return [];
  }
}

export function buildLocalBusinessJsonLd(
  settings: PublicBusinessSettings,
  locale: Locale,
  baseUrl: string,
) {
  const cleanBase = baseUrl.replace(/\/$/, "");
  return {
    "@context": "https://schema.org",
    "@type": "ClothingStore",
    name: locale === "hi" ? settings.brandNameHi : settings.brandNameEn,
    description: locale === "hi" ? settings.taglineHi : settings.taglineEn,
    url: `${cleanBase}/${locale}`,
    image: `${cleanBase}/images/editorial/hero-atelier.webp`,
    telephone: settings.phone,
    email: settings.supportEmail,
    priceRange: "₹₹₹",
    currenciesAccepted: "INR",
    address: {
      "@type": "PostalAddress",
      streetAddress: locale === "hi" ? settings.addressHi : settings.addressEn,
      addressLocality: "New Delhi",
      addressRegion: "DL",
      addressCountry: "IN",
    },
  };
}

export function formatPageMetadataAlternates(
  baseUrl: string,
  pathSuffix: string,
  locale: Locale = "en",
) {
  const cleanBase = baseUrl.trim().replace(/\/$/, "");
  if (!cleanBase) return undefined;
  const suffix = pathSuffix.startsWith("/") ? pathSuffix : pathSuffix ? `/${pathSuffix}` : "";
  return {
    canonical: `${cleanBase}/${locale}${suffix}`,
    languages: {
      "en-IN": `${cleanBase}/en${suffix}`,
      "hi-IN": `${cleanBase}/hi${suffix}`,
    },
  };
}
