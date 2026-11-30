import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getEnv } from "@/backend/config/env";
import { pickLocalized, resolveLocale } from "@/frontend/lib/i18n";
import { formatPageMetadataAlternates } from "@/frontend/lib/storefront-data";
import { getPublishedContentPage } from "@/database/repositories/storefront.repository";

export const dynamic = "force-dynamic";

const ALLOWED_LEGAL_KEYS = new Set([
  "privacy-policy",
  "terms-and-conditions",
  "cancellation-refund-policy",
]);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; pageKey: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale, pageKey } = await params;
  const locale = resolveLocale(rawLocale);
  if (!ALLOWED_LEGAL_KEYS.has(pageKey)) return { title: locale === "hi" ? "नीति" : "Policy" };
  const page = await getPublishedContentPage(pageKey).catch(() => null);
  return {
    title: page
      ? pickLocalized(locale, page.SeoTitleEn ?? page.TitleEn, page.SeoTitleHi ?? page.TitleHi)
      : pageKey,
    description: page
      ? pickLocalized(locale, page.SeoDescriptionEn ?? "", page.SeoDescriptionHi ?? "") || undefined
      : undefined,
    alternates: formatPageMetadataAlternates(getEnv().APP_URL, `/legal/${pageKey}`, locale),
  };
}

export default async function LegalContentPage({
  params,
}: {
  params: Promise<{ locale: string; pageKey: string }>;
}) {
  const { locale: rawLocale, pageKey } = await params;
  if (!ALLOWED_LEGAL_KEYS.has(pageKey)) {
    notFound();
  }

  const locale = resolveLocale(rawLocale);
  const page = await getPublishedContentPage(pageKey).catch(() => null);

  let notice = "";
  let sections: string[] = [];
  if (page) {
    try {
      const parsed = JSON.parse(locale === "hi" ? page.BodyJsonHi : page.BodyJsonEn) as {
        notice?: string;
        sections?: string[];
      };
      notice = parsed.notice ?? "";
      sections = parsed.sections ?? [];
    } catch {
      notice = "";
    }
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6 lg:px-8">
      <div className="border-b border-[#B89A62]/30 pb-6">
        <p className="text-xs tracking-[0.2em] text-[#7A5C28] uppercase">
          {locale === "hi" ? "नई दिल्ली स्टूडियो नीति" : "New Delhi Studio Policy"}
        </p>
        <h1 className="mt-2 font-serif text-3xl font-semibold text-[#292525] sm:text-5xl">
          {page ? pickLocalized(locale, page.TitleEn, page.TitleHi) : pageKey}
        </h1>
      </div>

      <div className="mt-8 space-y-6 border border-[#B89A62]/35 bg-white p-8 text-sm leading-relaxed text-[#292525]/85 sm:text-base">
        {notice && (
          <div className="border-l-2 border-[#651E35] bg-[#F2E9DC]/60 p-4 font-medium text-[#292525]">
            {notice}
          </div>
        )}
        {sections.map((s, i) => (
          <p key={i}>{s}</p>
        ))}
        <p className="text-xs text-[#292525]/65">
          {locale === "hi"
            ? "यह नीति व्यवस्थापक डैशबोर्ड से अद्यतन करने योग्य है और कानूनी समीक्षा के अधीन है।"
            : "Note: Policy text is configurable via ContentPages / Business Admin and subject to final merchant legal review."}
        </p>
      </div>
    </div>
  );
}
