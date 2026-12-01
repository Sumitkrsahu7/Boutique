import type { Metadata } from "next";
import Link from "next/link";
import { Calendar, Scissors } from "lucide-react";
import { getMessages, pickLocalized, resolveLocale } from "@/frontend/lib/i18n";
import { formatServiceGroup } from "@/frontend/lib/labels";
import { formatInr, parseInrToPaise } from "@/shared/utils/money";
import { formatPageMetadataAlternates, getSafeAppUrl } from "@/frontend/lib/storefront-data";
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
    title: locale === "hi" ? "अल्टरेशन एवं परिधान मरम्मत" : "Alterations & Garment Repairs",
    description:
      locale === "hi"
        ? "ब्राइडल री-फिटिंग, सिल्हूट सुधार और ज़रदोज़ी मरम्मत सेवाएं।"
        : "Bridal refitting, silhouette alterations, and delicate zardozi embroidery restoration at our New Delhi boutique.",
    alternates: formatPageMetadataAlternates(getSafeAppUrl(), "/alterations-repairs", locale),
  };
}

export default async function AlterationsRepairsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale: rawLocale } = await params;
  const locale = resolveLocale(rawLocale);
  const m = getMessages(locale);
  const allServices = await getCachedServices().catch(() => []);
  const services = allServices.filter(
    (s) => s.serviceGroup === "ALTERATION" || s.serviceGroup === "REPAIR",
  );

  return (
    <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
      <div className="border-b border-[#B89A62]/30 pb-6">
        <p className="text-xs tracking-[0.2em] text-[#7A5C28] uppercase">{m.brand.madeInDelhi}</p>
        <h1 className="mt-2 font-serif text-3xl font-semibold text-[#292525] sm:text-5xl">
          {m.nav.alterations}
        </h1>
        <p className="mt-3 max-w-3xl text-sm text-[#292525]/80 sm:text-base">
          {locale === "hi"
            ? "ब्राइडल री-फिटिंग, सिल्हूट सुधार, और नाज़ुक ज़रदोज़ी कढ़ाई मरम्मत हमारे नई दिल्ली स्टूडियो में उपलब्ध हैं।"
            : "Precision garment resizing, bridal refitting, silhouette reshaping, and delicate zardozi restoration performed at our New Delhi studio."}
        </p>
      </div>

      <div className="mt-10 grid gap-6 md:grid-cols-2">
        {services.map((svc) => (
          <article
            key={svc.serviceId}
            className="flex flex-col justify-between border border-[#B89A62]/35 bg-white p-7"
          >
            <div>
              <span className="text-xs font-medium tracking-wider text-[#7A5C28] uppercase">
                {formatServiceGroup(svc.serviceGroup, locale)} · {svc.estimatedDaysMin}–
                {svc.estimatedDaysMax} {locale === "hi" ? "कार्य दिवस" : "business days"}
              </span>
              <h2 className="mt-2 font-serif text-2xl font-medium text-[#292525]">
                {pickLocalized(locale, svc.nameEn, svc.nameHi)}
              </h2>
              <p className="mt-3 text-sm text-[#292525]/75">
                {pickLocalized(locale, svc.descriptionEn, svc.descriptionHi)}
              </p>
            </div>
            <div className="mt-6 border-t border-[#F2E9DC] pt-4 text-sm font-semibold text-[#651E35]">
              {svc.pricingMode === "CUSTOM_QUOTATION" || !svc.basePrice ? (
                <span>{m.catalog.customQuoteRequired}</span>
              ) : (
                <span>
                  {svc.pricingMode === "STARTING_FROM" ? `${m.catalog.startingFrom} ` : ""}
                  {formatInr(parseInrToPaise(svc.basePrice), locale)}
                </span>
              )}
            </div>
          </article>
        ))}
      </div>

      <div className="mt-10 flex flex-wrap gap-4">
        <Link
          href={`/${locale}/appointments`}
          className="inline-flex min-h-12 items-center gap-2 bg-[#651E35] px-6 text-sm font-medium text-white"
        >
          <Calendar className="h-4 w-4" />
          <span>{m.nav.appointments}</span>
        </Link>
        <Link
          href={`/${locale}/custom-design-studio`}
          className="inline-flex min-h-12 items-center gap-2 border border-[#651E35] bg-white px-6 text-sm font-medium text-[#651E35]"
        >
          <Scissors className="h-4 w-4" />
          <span>{m.nav.studio}</span>
        </Link>
      </div>
    </div>
  );
}
