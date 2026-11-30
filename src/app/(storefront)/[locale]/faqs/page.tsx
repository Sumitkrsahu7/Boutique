import type { Metadata } from "next";
import { getEnv } from "@/backend/config/env";
import { getMessages, pickLocalized, resolveLocale } from "@/frontend/lib/i18n";
import { serializeJsonLd } from "@/shared/utils/seo";
import { formatPageMetadataAlternates } from "@/frontend/lib/storefront-data";
import { getPublishedContentPage } from "@/database/repositories/storefront.repository";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = resolveLocale(rawLocale);
  const contentPage = await getPublishedContentPage("faqs").catch(() => null);
  return {
    title: contentPage
      ? pickLocalized(
          locale,
          contentPage.SeoTitleEn ?? contentPage.TitleEn,
          contentPage.SeoTitleHi ?? contentPage.TitleHi,
        )
      : locale === "hi"
        ? "सामान्य प्रश्न (FAQs)"
        : "Frequently Asked Questions",
    description: contentPage
      ? pickLocalized(
          locale,
          contentPage.SeoDescriptionEn ?? "",
          contentPage.SeoDescriptionHi ?? "",
        ) || undefined
      : undefined,
    alternates: formatPageMetadataAlternates(getEnv().APP_URL, "/faqs", locale),
  };
}

export default async function FaqsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: rawLocale } = await params;
  const locale = resolveLocale(rawLocale);
  const m = getMessages(locale);
  const contentPage = await getPublishedContentPage("faqs").catch(() => null);

  let items: Array<{ q: string; a: string }> = [];
  if (contentPage) {
    try {
      const parsed = JSON.parse(
        locale === "hi" ? contentPage.BodyJsonHi : contentPage.BodyJsonEn,
      ) as {
        items?: Array<{ q: string; a: string }>;
      };
      items = parsed.items ?? [];
    } catch {
      items = [];
    }
  }

  const faqJsonLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((it) => ({
      "@type": "Question",
      name: it.q,
      acceptedAnswer: { "@type": "Answer", text: it.a },
    })),
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(faqJsonLd) }}
      />
      <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="border-b border-[#B89A62]/30 pb-6">
          <p className="text-xs tracking-[0.2em] text-[#7A5C28] uppercase">{m.brand.madeInDelhi}</p>
          <h1 className="mt-2 font-serif text-3xl font-semibold text-[#292525] sm:text-5xl">
            {contentPage
              ? pickLocalized(locale, contentPage.TitleEn, contentPage.TitleHi)
              : m.nav.faqs}
          </h1>
        </div>

        <div className="mt-8 space-y-4">
          {items.map((it, idx) => (
            <details key={idx} open={idx === 0} className="border border-[#B89A62]/35 bg-white p-6">
              <summary className="cursor-pointer font-serif text-xl font-medium text-[#651E35]">
                {it.q}
              </summary>
              <p className="mt-3 text-sm leading-relaxed text-[#292525]/80">{it.a}</p>
            </details>
          ))}
        </div>
      </div>
    </>
  );
}
