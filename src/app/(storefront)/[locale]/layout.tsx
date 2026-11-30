import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { isValidLocale } from "@/frontend/lib/i18n";
import { getSafeBusinessSettings, getSafeCategories } from "@/frontend/lib/storefront-data";
import { StorefrontShell } from "@/frontend/components/StorefrontShell";

export const dynamic = "force-dynamic";

export function generateStaticParams() {
  return [{ locale: "en" }, { locale: "hi" }];
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isValidLocale(locale)) return {};

  const settings = await getSafeBusinessSettings();
  const brand = locale === "hi" ? settings.brandNameHi : settings.brandNameEn;
  const tagline = locale === "hi" ? settings.taglineHi : settings.taglineEn;

  return {
    title: {
      default: `${brand} · ${tagline ?? "New Delhi Couture & Custom Tailoring"}`,
      template: `%s | ${brand}`,
    },
    description:
      locale === "hi"
        ? "नई दिल्ली में प्रीमियम महिला ब्राइडल कॉउचर, कस्टम टेलरिंग, हस्तनिर्मित फैब्रिक और अपॉइंटमेंट आधारित बुटीक।"
        : "Premium women's fashion boutique, custom tailoring studio, bridal lehengas, sarees, and fine fabrics in New Delhi.",
    openGraph: {
      locale: locale === "hi" ? "hi_IN" : "en_IN",
      type: "website",
      siteName: brand,
    },
  };
}

export default async function StorefrontLocaleLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isValidLocale(locale)) {
    notFound();
  }

  const [settings, categories] = await Promise.all([
    getSafeBusinessSettings(),
    getSafeCategories(),
  ]);

  return (
    <StorefrontShell locale={locale} settings={settings} categories={categories}>
      {children}
    </StorefrontShell>
  );
}
