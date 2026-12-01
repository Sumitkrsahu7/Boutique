import type { Metadata } from "next";
import { getMessages, resolveLocale } from "@/frontend/lib/i18n";
import { formatPageMetadataAlternates, getSafeAppUrl } from "@/frontend/lib/storefront-data";
import { getCachedApprovedReviews } from "@/database/repositories/storefront.repository";
import { ReviewSubmitClient } from "@/frontend/features/catalog/ReviewSubmitClient";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = resolveLocale(rawLocale);
  return {
    title: locale === "hi" ? "ग्राहक समीक्षाएं" : "Client Reviews",
    alternates: formatPageMetadataAlternates(getSafeAppUrl(), "/reviews", locale),
  };
}

export default async function ReviewsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: rawLocale } = await params;
  const locale = resolveLocale(rawLocale);
  const m = getMessages(locale);
  const reviews = await getCachedApprovedReviews(20).catch(() => []);

  return (
    <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
      <div className="border-b border-[#B89A62]/30 pb-6">
        <p className="text-xs tracking-[0.2em] text-[#7A5C28] uppercase">{m.brand.madeInDelhi}</p>
        <h1 className="mt-2 font-serif text-3xl font-semibold text-[#292525] sm:text-5xl">
          {m.nav.reviews}
        </h1>
      </div>

      <div className="mt-10 grid gap-10 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-7">
          {reviews.length === 0 ? (
            <p className="border border-[#B89A62]/30 bg-white p-6 text-sm text-[#292525]/80">
              {locale === "hi"
                ? "अभी कोई प्रकाशित समीक्षा उपलब्ध नहीं है।"
                : "No published reviews yet. Verified clients can submit feedback using the form."}
            </p>
          ) : (
            reviews.map((r) => (
              <article key={r.ReviewId} className="border border-[#B89A62]/30 bg-white p-6">
                <p
                  aria-label={
                    locale === "hi" ? `5 में से ${r.Rating} स्टार` : `${r.Rating} out of 5 stars`
                  }
                  className="text-sm text-[#7A5C28]"
                >
                  <span aria-hidden="true">{"★".repeat(r.Rating)}</span>
                </p>
                <h2 className="mt-2 font-serif text-xl font-medium text-[#292525]">{r.Title}</h2>
                <p className="mt-2 text-sm text-[#292525]/85">{r.Body}</p>
                <p className="mt-3 text-xs text-[#575050]">
                  — {r.CustomerName}
                  {r.VerifiedPurchase
                    ? locale === "hi"
                      ? " · सत्यापित खरीदार"
                      : " · Verified Pickup Client"
                    : ""}
                </p>
              </article>
            ))
          )}
        </div>
        <div className="lg:col-span-5">
          <ReviewSubmitClient locale={locale} />
        </div>
      </div>
    </div>
  );
}
