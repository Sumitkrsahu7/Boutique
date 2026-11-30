import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { getEnv } from "@/backend/config/env";
import { getMessages, pickLocalized, resolveLocale } from "@/frontend/lib/i18n";
import {
  formatPageMetadataAlternates,
  getSafeBusinessSettings,
} from "@/frontend/lib/storefront-data";
import { getPublishedContentPage } from "@/database/repositories/storefront.repository";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = resolveLocale(rawLocale);
  const contentPage = await getPublishedContentPage("about-designer").catch(() => null);
  return {
    title: contentPage
      ? pickLocalized(
          locale,
          contentPage.SeoTitleEn ?? contentPage.TitleEn,
          contentPage.SeoTitleHi ?? contentPage.TitleHi,
        )
      : locale === "hi"
        ? "डिज़ाइनर एवं स्टूडियो परिचय"
        : "About the Designer & Atelier",
    description: contentPage
      ? pickLocalized(
          locale,
          contentPage.SeoDescriptionEn ?? "",
          contentPage.SeoDescriptionHi ?? "",
        ) || undefined
      : undefined,
    alternates: formatPageMetadataAlternates(getEnv().APP_URL, "/about-designer", locale),
  };
}

export default async function AboutDesignerPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale: rawLocale } = await params;
  const locale = resolveLocale(rawLocale);
  const m = getMessages(locale);

  const [settings, contentPage] = await Promise.all([
    getSafeBusinessSettings(),
    getPublishedContentPage("about-designer").catch(() => null),
  ]);

  let parsedBody: { headline?: string; sections?: string[] } = {};
  if (contentPage) {
    try {
      const rawJson = locale === "hi" ? contentPage.BodyJsonHi : contentPage.BodyJsonEn;
      parsedBody = JSON.parse(rawJson) as { headline?: string; sections?: string[] };
    } catch {
      parsedBody = {};
    }
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
      <div className="grid items-center gap-10 lg:grid-cols-12">
        <div className="space-y-5 lg:col-span-6">
          <p className="text-xs tracking-[0.2em] text-[#7A5C28] uppercase">{settings.city}</p>
          <h1 className="font-serif text-4xl font-semibold text-[#292525] sm:text-5xl">
            {contentPage
              ? pickLocalized(locale, contentPage.TitleEn, contentPage.TitleHi)
              : m.nav.about}
          </h1>
          <h2 className="font-serif text-2xl font-medium text-[#651E35]">
            {parsedBody.headline ?? pickLocalized(locale, settings.taglineEn, settings.taglineHi)}
          </h2>
          <div className="space-y-4 text-sm leading-relaxed text-[#292525]/80 sm:text-base">
            {(parsedBody.sections ?? []).map((para, idx) => (
              <p key={idx}>{para}</p>
            ))}
            <p>
              {locale === "hi"
                ? "हमारा स्टूडियो नई दिल्ली में पारंपरिक हस्तकला, व्यक्तिगत माप पुस्तिका और आइटम-वार पारदर्शी कोटेशन के साथ महिला परिधान तैयार करता है।"
                : "Located in New Delhi, our boutique unites heritage hand-embroidery kaarigari with structured pattern drafting, verified client Measurement Books, and strictly controlled in-store pickup craftsmanship."}
            </p>
          </div>
          <div className="flex flex-wrap gap-3 pt-2">
            <Link
              href={`/${locale}/appointments`}
              className="inline-flex min-h-11 items-center bg-[#651E35] px-6 text-xs font-medium text-white uppercase"
            >
              {m.nav.appointments}
            </Link>
            <Link
              href={`/${locale}/custom-design-studio`}
              className="inline-flex min-h-11 items-center border border-[#651E35] px-6 text-xs font-medium text-[#651E35] uppercase"
            >
              {m.nav.studio}
            </Link>
          </div>
        </div>

        <div className="lg:col-span-6">
          <div className="relative aspect-[4/3] w-full overflow-hidden border border-[#B89A62]/40 bg-[#F2E9DC]">
            <Image
              src="/images/editorial/hero-atelier.webp"
              alt={pickLocalized(locale, settings.brandNameEn, settings.brandNameHi)}
              fill
              sizes="(max-width: 1024px) 100vw, 50vw"
              className="object-cover"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
