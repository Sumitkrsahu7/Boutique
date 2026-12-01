import type { Metadata } from "next";
import Link from "next/link";
import { Calendar, Scissors } from "lucide-react";
import { getMessages, pickLocalized, resolveLocale } from "@/frontend/lib/i18n";
import { formatServiceGroup } from "@/frontend/lib/labels";
import { formatInr, parseInrToPaise } from "@/shared/utils/money";
import { serializeJsonLd } from "@/shared/utils/seo";
import {
  formatPageMetadataAlternates,
  getSafeAppUrl,
  getSafeBusinessSettings,
} from "@/frontend/lib/storefront-data";
import { getCachedServices } from "@/database/repositories/storefront.repository";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = resolveLocale(rawLocale);
  return {
    title: locale === "hi" ? "कस्टम टेलरिंग एवं सिलाई सेवाएं" : "Custom Tailoring Services",
    alternates: formatPageMetadataAlternates(getSafeAppUrl(), "/custom-tailoring", locale),
  };
}

export default async function CustomTailoringPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale: rawLocale } = await params;
  const locale = resolveLocale(rawLocale);
  const m = getMessages(locale);
  const [allServices, settings] = await Promise.all([
    getCachedServices().catch(() => []),
    getSafeBusinessSettings(),
  ]);
  const tailoringServices = allServices.filter(
    (s) => s.serviceGroup === "TAILORING" || s.serviceGroup === "CUSTOM_OUTFIT",
  );

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Service",
    serviceType:
      locale === "hi"
        ? "महिलाओं के लिए बेस्पोक कॉउचर व कस्टम टेलरिंग"
        : "Bespoke Women's Couture & Custom Tailoring",
    areaServed: locale === "hi" ? "नई दिल्ली, भारत" : "New Delhi, India",
    provider: {
      "@type": "ClothingStore",
      name: pickLocalized(locale, settings.brandNameEn, settings.brandNameHi),
    },
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
      />

      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="border-b border-[#B89A62]/30 pb-6">
          <p className="text-xs tracking-[0.2em] text-[#7A5C28] uppercase">{m.brand.madeInDelhi}</p>
          <h1 className="mt-2 font-serif text-3xl font-semibold text-[#292525] sm:text-5xl">
            {m.nav.tailoring}
          </h1>
          <p className="mt-3 max-w-3xl text-sm leading-relaxed text-[#292525]/80 sm:text-base">
            {m.home.tailoringServicesSubtitle}
          </p>
        </div>

        <div className="mt-10 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {tailoringServices.map((svc) => (
            <article
              key={svc.serviceId}
              className="flex flex-col justify-between border border-[#B89A62]/35 bg-white p-6"
            >
              <div>
                <div className="flex items-center justify-between text-xs text-[#7A5C28]">
                  <span>{formatServiceGroup(svc.serviceGroup, locale)}</span>
                  <span>
                    {svc.estimatedDaysMin}–{svc.estimatedDaysMax} {locale === "hi" ? "दिन" : "days"}
                  </span>
                </div>
                <h2 className="mt-2 font-serif text-2xl font-medium text-[#292525]">
                  {pickLocalized(locale, svc.nameEn, svc.nameHi)}
                </h2>
                <p className="mt-3 text-sm text-[#292525]/75">
                  {pickLocalized(locale, svc.descriptionEn, svc.descriptionHi)}
                </p>
              </div>

              <div className="mt-6 border-t border-[#F2E9DC] pt-4">
                <p className="text-xs font-semibold text-[#651E35]">
                  {svc.pricingMode === "CUSTOM_QUOTATION" || !svc.basePrice ? (
                    m.catalog.customQuoteRequired
                  ) : (
                    <>
                      {svc.pricingMode === "STARTING_FROM"
                        ? `${m.catalog.startingFrom} `
                        : `${m.catalog.fixedPrice}: `}
                      {formatInr(parseInrToPaise(svc.basePrice), locale)}
                    </>
                  )}
                </p>
                {svc.tierLabelEn && (
                  <p className="mt-1 text-xs text-[#575050]">
                    {pickLocalized(locale, svc.tierLabelEn, svc.tierLabelHi)}
                  </p>
                )}
              </div>
            </article>
          ))}
        </div>

        <div className="mt-12 flex flex-wrap items-center justify-between gap-6 border border-[#B89A62]/40 bg-[#F2E9DC] p-8">
          <div className="max-w-2xl space-y-2">
            <h2 className="font-serif text-2xl font-semibold text-[#651E35]">
              {locale === "hi"
                ? "अपनी कस्टम पोशाक के लिए कोटेशन प्राप्त करें"
                : "Ready to Commission Your Custom Outfit?"}
            </h2>
            <p className="text-sm text-[#292525]/80">{m.studio.advanceNote}</p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link
              href={`/${locale}/custom-design-studio`}
              className="inline-flex min-h-12 items-center gap-2 bg-[#651E35] px-6 text-sm font-medium text-white"
            >
              <Scissors className="h-4 w-4" />
              <span>{m.nav.studio}</span>
            </Link>
            <Link
              href={`/${locale}/appointments`}
              className="inline-flex min-h-12 items-center gap-2 border border-[#651E35] bg-white px-5 text-sm font-medium text-[#651E35]"
            >
              <Calendar className="h-4 w-4" />
              <span>{m.nav.appointments}</span>
            </Link>
          </div>
        </div>
      </div>
    </>
  );
}
