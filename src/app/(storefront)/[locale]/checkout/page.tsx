import type { Metadata } from "next";
import { getCustomerSession } from "@/backend/auth/session";
import { pickLocalized, resolveLocale } from "@/frontend/lib/i18n";
import { getSafeBusinessSettings } from "@/frontend/lib/storefront-data";
import { CartCheckoutClient } from "@/frontend/features/commerce/CartCheckoutClient";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = resolveLocale(rawLocale);
  return {
    title: locale === "hi" ? "इन-स्टोर पिकअप चेकआउट" : "In-Store Pickup Checkout",
    robots: { index: false, follow: false },
  };
}

export default async function CheckoutPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: rawLocale } = await params;
  const locale = resolveLocale(rawLocale);
  const [settings, session] = await Promise.all([
    getSafeBusinessSettings(),
    getCustomerSession().catch(() => null),
  ]);

  return (
    <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
      <div className="border-b border-[#B89A62]/30 pb-6">
        <p className="text-xs tracking-[0.2em] text-[#7A5C28] uppercase">
          {locale === "hi" ? "नई दिल्ली बुटीक" : "New Delhi Boutique"}
        </p>
        <h1 className="mt-2 font-serif text-3xl font-semibold text-[#292525] sm:text-4xl">
          {locale === "hi" ? "इन-स्टोर पिकअप चेकआउट" : "In-Store Pickup Checkout"}
        </h1>
      </div>

      <div className="mt-8">
        <CartCheckoutClient
          locale={locale}
          brandName={pickLocalized(locale, settings.brandNameEn, settings.brandNameHi)}
          mode="checkout"
          initialAuthenticated={Boolean(session)}
        />
      </div>
    </div>
  );
}
