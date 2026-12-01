import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  Calendar,
  Scissors,
  Sparkles,
  MapPin,
  Phone,
  Mail,
  Instagram,
} from "lucide-react";
import { getMessages, pickLocalized, resolveLocale } from "@/frontend/lib/i18n";
import { formatInr, parseInrToPaise } from "@/shared/utils/money";
import { serializeJsonLd } from "@/shared/utils/seo";
import {
  buildLocalBusinessJsonLd,
  formatPageMetadataAlternates,
  getSafeAppUrl,
  getSafeBusinessSettings,
  getSafeCategories,
} from "@/frontend/lib/storefront-data";
import {
  getCachedApprovedReviews,
  getCachedPublishedProductsShowcase,
  getCachedServices,
  type ProductCardItem,
} from "@/database/repositories/storefront.repository";
import { ProductCard } from "@/frontend/components/ProductCard";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = resolveLocale(rawLocale);
  return {
    alternates: formatPageMetadataAlternates(getSafeAppUrl(), "", locale),
  };
}

export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: rawLocale } = await params;
  const locale = resolveLocale(rawLocale);
  const m = getMessages(locale);

  const [settings, categories, featuredRes, bridalRes, services, reviews] = await Promise.all([
    getSafeBusinessSettings(),
    getSafeCategories(),
    getCachedPublishedProductsShowcase({ featuredOnly: true, pageSize: 6 }).catch(() => ({
      items: [] as ProductCardItem[],
      total: 0,
      page: 1,
      pageSize: 6,
    })),
    getCachedPublishedProductsShowcase({ categorySlug: "bridal-lehenga", pageSize: 3 }).catch(
      () => ({
        items: [] as ProductCardItem[],
        total: 0,
        page: 1,
        pageSize: 3,
      }),
    ),
    getCachedServices().catch(() => []),
    getCachedApprovedReviews(6).catch(() => []),
  ]);

  const jsonLd = buildLocalBusinessJsonLd(settings, locale, getSafeAppUrl());
  const garmentCategories = categories.filter((c) => c.categoryType === "GARMENT").slice(0, 9);
  const fabricCategory = categories.find((c) => c.categoryType === "FABRIC");

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
      />

      {/* Hero Section */}
      <section className="relative overflow-hidden border-b border-[#B89A62]/35 bg-gradient-to-b from-[#F2E9DC] via-[#F2E9DC]/85 to-[#FAF7F0]">
        <div className="mx-auto grid max-w-7xl items-center gap-8 px-4 py-8 sm:px-6 sm:py-14 lg:grid-cols-12 lg:gap-12 lg:px-8 lg:py-20">
          <div className="space-y-4 sm:space-y-6 lg:col-span-6">
            <p className="inline-flex items-center gap-2 border border-[#B89A62]/60 bg-[#FAF7F0] px-3.5 py-1.5 text-[11px] font-semibold tracking-[0.2em] text-[#651E35] uppercase">
              <Sparkles className="h-3.5 w-3.5 text-[#7A5C28]" />
              <span>{m.hero.eyebrow}</span>
            </p>
            <h1 className="font-serif text-3xl leading-[1.08] font-semibold text-[#292525] sm:text-5xl lg:text-6xl">
              {m.hero.title}
            </h1>
            <p className="max-w-xl text-sm leading-relaxed text-[#292525]/80 sm:text-lg">
              {m.hero.subtitle}
            </p>
            <div className="flex flex-wrap gap-2.5 pt-1 sm:gap-3 sm:pt-2">
              <Link
                href={`/${locale}/collections`}
                className="inline-flex min-h-11 items-center gap-2 bg-[#651E35] px-5 py-2.5 text-sm font-medium text-[#FAF7F0] shadow-sm transition-colors hover:bg-[#4e1628] sm:min-h-12 sm:px-6 sm:py-3"
              >
                <span>{m.hero.ctaPrimary}</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href={`/${locale}/custom-design-studio`}
                className="inline-flex min-h-11 items-center gap-2 border border-[#651E35] bg-[#FAF7F0] px-5 py-2.5 text-sm font-medium text-[#651E35] transition-colors hover:bg-[#651E35] hover:text-white sm:min-h-12 sm:px-6 sm:py-3"
              >
                <Scissors className="h-4 w-4" />
                <span>{m.hero.ctaSecondary}</span>
              </Link>
              <Link
                href={`/${locale}/appointments`}
                className="inline-flex min-h-11 items-center gap-2 border border-[#B89A62]/70 bg-white/80 px-4 py-2.5 text-sm font-medium text-[#292525] transition-colors hover:border-[#651E35] hover:bg-white sm:min-h-12 sm:px-5 sm:py-3"
              >
                <Calendar className="h-4 w-4 text-[#7A5C28]" />
                <span>{m.hero.ctaAppointment}</span>
              </Link>
            </div>
            <p className="border-l-2 border-[#B89A62] pl-3 text-xs leading-relaxed text-[#292525]/75">
              {m.home.pickupPolicyNotice}
            </p>
          </div>

          <div className="lg:col-span-6">
            <div className="border border-[#B89A62]/45 bg-[#FAF7F0] p-2 shadow-[0_20px_50px_-24px_rgba(101,30,53,0.22)] sm:p-3">
              <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#F2E9DC] sm:aspect-[4/3]">
                <Image
                  src="/images/editorial/hero-atelier.webp"
                  alt={
                    locale === "hi"
                      ? "नई दिल्ली कॉउचर और कस्टम टेलरिंग स्टूडियो"
                      : "New Delhi Women's Couture and Custom Tailoring Studio"
                  }
                  fill
                  priority
                  fetchPriority="high"
                  sizes="(max-width: 1024px) 100vw, 50vw"
                  className="object-cover"
                />
              </div>
              <div className="flex items-center justify-between pt-2.5 text-[11px] tracking-[0.16em] text-[#7A5C28] uppercase">
                <span>
                  {locale === "hi" ? "नई दिल्ली कॉउचर बुटीक" : "New Delhi Flagship Atelier"}
                </span>
                <span>{locale === "hi" ? "केवल पिकअप व फिटिंग" : "Bespoke Fit & Pickup"}</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Featured Collections */}
      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="font-serif text-3xl font-semibold text-[#292525] sm:text-4xl">
              {m.home.featuredCollectionsTitle}
            </h2>
            <p className="mt-2 max-w-2xl text-sm text-[#292525]/75">
              {m.home.featuredCollectionsSubtitle}
            </p>
          </div>
          <Link
            href={`/${locale}/collections`}
            className="text-sm font-medium text-[#651E35] underline underline-offset-4 hover:text-[#4e1628]"
          >
            {m.catalog.allCategories}
          </Link>
        </div>

        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {garmentCategories.map((cat) => (
            <Link
              key={cat.categoryId}
              href={`/${locale}/collections/${cat.slug}`}
              className="group flex flex-col justify-between border border-[#B89A62]/30 bg-white p-6 transition-colors hover:border-[#651E35]"
            >
              <div>
                <p className="text-[11px] tracking-[0.18em] text-[#7A5C28] uppercase">
                  {m.brand.madeInDelhi}
                </p>
                <h3 className="mt-2 font-serif text-2xl font-medium text-[#292525] group-hover:text-[#651E35]">
                  {pickLocalized(locale, cat.nameEn, cat.nameHi)}
                </h3>
                {cat.descriptionEn && (
                  <p className="mt-2 text-sm text-[#292525]/70">
                    {pickLocalized(locale, cat.descriptionEn, cat.descriptionHi)}
                  </p>
                )}
              </div>
              <span className="mt-4 inline-flex items-center gap-1.5 text-xs font-medium text-[#651E35]">
                <span>{locale === "hi" ? "संग्रह देखें" : "Explore Collection"}</span>
                <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" />
              </span>
            </Link>
          ))}
          {fabricCategory && (
            <Link
              href={`/${locale}/fabrics`}
              className="group flex flex-col justify-between border border-[#B89A62]/30 bg-[#F2E9DC]/60 p-6 transition-colors hover:border-[#651E35]"
            >
              <div>
                <p className="text-[11px] tracking-[0.18em] text-[#651E35] uppercase">
                  {locale === "hi" ? "प्रति मीटर उपलब्ध" : "Sold By Meter"}
                </p>
                <h3 className="mt-2 font-serif text-2xl font-medium text-[#292525] group-hover:text-[#651E35]">
                  {pickLocalized(locale, fabricCategory.nameEn, fabricCategory.nameHi)}
                </h3>
                <p className="mt-2 text-sm text-[#292525]/70">
                  {pickLocalized(
                    locale,
                    fabricCategory.descriptionEn,
                    fabricCategory.descriptionHi,
                  )}
                </p>
              </div>
              <span className="mt-4 inline-flex items-center gap-1.5 text-xs font-medium text-[#651E35]">
                <span>{locale === "hi" ? "फैब्रिक देखें" : "Browse Fabrics"}</span>
                <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" />
              </span>
            </Link>
          )}
        </div>
      </section>

      {/* Bridal Showcase */}
      {bridalRes.items.length > 0 && (
        <section className="border-y border-[#B89A62]/30 bg-[#F2E9DC]/50 py-16">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h2 className="font-serif text-3xl font-semibold text-[#651E35] sm:text-4xl">
                  {m.home.bridalShowcaseTitle}
                </h2>
                <p className="mt-2 max-w-2xl text-sm text-[#292525]/80">
                  {m.home.bridalShowcaseDesc}
                </p>
              </div>
              <Link
                href={`/${locale}/collections/bridal-lehenga`}
                className="inline-flex min-h-11 items-center border border-[#651E35] px-5 text-sm font-medium text-[#651E35] hover:bg-[#651E35] hover:text-white"
              >
                {locale === "hi" ? "सभी ब्राइडल लहंगे" : "View Bridal Edit"}
              </Link>
            </div>
            <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {bridalRes.items.map((item) => (
                <ProductCard
                  key={item.productId}
                  item={item}
                  locale={locale}
                  inStockLabel={m.catalog.inStock}
                  outOfStockLabel={m.catalog.outOfStock}
                  customLabel={m.catalog.customizable}
                />
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Featured Products */}
      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h2 className="font-serif text-3xl font-semibold text-[#292525] sm:text-4xl">
            {m.home.featuredProductsTitle}
          </h2>
          <Link
            href={`/${locale}/collections`}
            className="text-sm font-medium text-[#651E35] underline underline-offset-4"
          >
            {locale === "hi" ? "पूरा कैटलॉग देखें" : "View Complete Catalogue"}
          </Link>
        </div>
        <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {featuredRes.items.map((item) => (
            <ProductCard
              key={item.productId}
              item={item}
              locale={locale}
              inStockLabel={m.catalog.inStock}
              outOfStockLabel={m.catalog.outOfStock}
              customLabel={m.catalog.customizable}
            />
          ))}
        </div>
      </section>

      {/* Tailoring Services & Custom Design Studio Intro */}
      <section className="border-y border-[#B89A62]/30 bg-white py-16">
        <div className="mx-auto grid max-w-7xl gap-10 px-4 sm:px-6 lg:grid-cols-12 lg:px-8">
          <div className="space-y-4 lg:col-span-5">
            <h2 className="font-serif text-3xl font-semibold text-[#292525]">
              {m.home.tailoringServicesTitle}
            </h2>
            <p className="text-sm leading-relaxed text-[#292525]/75">
              {m.home.tailoringServicesSubtitle}
            </p>
            <div className="space-y-3 pt-2">
              {services.slice(0, 5).map((svc) => (
                <div
                  key={svc.serviceId}
                  className="flex items-start justify-between gap-4 border-b border-[#F2E9DC] pb-3 text-sm"
                >
                  <div>
                    <p className="font-medium text-[#292525]">
                      {pickLocalized(locale, svc.nameEn, svc.nameHi)}
                    </p>
                    <p className="text-xs text-[#575050]">
                      {svc.estimatedDaysMin}–{svc.estimatedDaysMax}{" "}
                      {locale === "hi" ? "कार्य दिवस" : "business days"}
                    </p>
                  </div>
                  <div className="text-right text-xs font-medium text-[#651E35]">
                    {svc.pricingMode === "CUSTOM_QUOTATION" || !svc.basePrice ? (
                      <span>{m.catalog.customQuoteRequired}</span>
                    ) : (
                      <span>
                        {svc.pricingMode === "STARTING_FROM" ? `${m.catalog.startingFrom} ` : ""}
                        {formatInr(parseInrToPaise(svc.basePrice), locale)}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <Link
              href={`/${locale}/custom-tailoring`}
              className="inline-flex min-h-11 items-center border border-[#651E35] px-5 text-sm font-medium text-[#651E35] hover:bg-[#651E35] hover:text-white"
            >
              {m.nav.tailoring}
            </Link>
          </div>

          <div className="flex flex-col justify-between border border-[#B89A62]/40 bg-[#F2E9DC]/60 p-8 lg:col-span-7">
            <div className="space-y-4">
              <p className="text-xs tracking-[0.2em] text-[#651E35] uppercase">
                {locale === "hi" ? "बेस्पोक अटेलियर" : "Bespoke Atelier"}
              </p>
              <h2 className="font-serif text-3xl font-semibold text-[#292525] sm:text-4xl">
                {m.home.studioIntroTitle}
              </h2>
              <p className="text-sm leading-relaxed text-[#292525]/80 sm:text-base">
                {m.home.studioIntroDesc}
              </p>
              <p className="border-l-2 border-[#651E35] pl-3 text-xs text-[#292525]/80">
                {m.studio.advanceNote}
              </p>
            </div>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link
                href={`/${locale}/custom-design-studio`}
                className="inline-flex min-h-12 items-center gap-2 bg-[#651E35] px-6 text-sm font-medium text-white hover:bg-[#4e1628]"
              >
                <span>{m.hero.ctaSecondary}</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href={`/${locale}/alterations-repairs`}
                className="inline-flex min-h-12 items-center border border-[#B89A62] bg-white px-5 text-sm font-medium text-[#292525] hover:bg-[#FAF7F0]"
              >
                {m.nav.alterations}
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* How Our Studio Process Works */}
      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="text-center">
          <p className="text-[11px] font-semibold tracking-[0.2em] text-[#7A5C28] uppercase">
            {locale === "hi" ? "अटेलियर कार्यप्रणाली" : "THE ATELIER JOURNEY"}
          </p>
          <h2 className="mt-2 font-serif text-3xl font-semibold text-[#292525] sm:text-4xl">
            {m.home.processTitle}
          </h2>
        </div>
        <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { title: m.home.processStep1Title, desc: m.home.processStep1Desc },
            { title: m.home.processStep2Title, desc: m.home.processStep2Desc },
            { title: m.home.processStep3Title, desc: m.home.processStep3Desc },
            { title: m.home.processStep4Title, desc: m.home.processStep4Desc },
          ].map((step, index) => (
            <div
              key={step.title}
              className="border border-[#B89A62]/35 bg-white p-6 transition-colors hover:border-[#B89A62]"
            >
              <div className="flex items-center justify-between border-b border-[#F2E9DC] pb-3">
                <span className="font-serif text-2xl font-semibold text-[#7A5C28]">
                  {`0${index + 1}`}
                </span>
                <span className="h-px w-10 bg-[#B89A62]/50" />
              </div>
              <h3 className="mt-4 font-serif text-xl font-semibold text-[#651E35]">{step.title}</h3>
              <p className="mt-3 text-sm leading-relaxed text-[#292525]/80">{step.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Designer Introduction + Appointment CTA */}
      <section className="border-y border-[#B89A62]/30 bg-[#651E35] py-16 text-[#FAF7F0]">
        <div className="mx-auto grid max-w-7xl items-center gap-10 px-4 sm:px-6 lg:grid-cols-12 lg:px-8">
          <div className="space-y-4 lg:col-span-7">
            <p className="text-xs tracking-[0.2em] text-[#D8B7B5] uppercase">
              {locale === "hi" && settings.city === "New Delhi, India"
                ? "नई दिल्ली, भारत"
                : settings.city}
            </p>
            <h2 className="font-serif text-3xl font-semibold sm:text-4xl">
              {m.home.designerIntroTitle}
            </h2>
            <p className="max-w-2xl text-sm leading-relaxed text-[#FAF7F0]/85 sm:text-base">
              {pickLocalized(locale, settings.taglineEn, settings.taglineHi)} —{" "}
              {locale === "hi"
                ? "हर परिधान सटीक माप पुस्तिका, विरासती कारीगरी और पारदर्शी आइटम-वार कोटेशन के साथ तैयार होता है।"
                : "Every ensemble combines archival Indian craftsmanship with documented Measurement Book precision and transparent production tracking."}
            </p>
            <Link
              href={`/${locale}/about-designer`}
              className="inline-flex items-center gap-2 text-sm font-medium text-[#D8B7B5] underline underline-offset-4 hover:text-white"
            >
              <span>{m.nav.about}</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
          <div className="border border-[#B89A62]/50 bg-[#292525]/35 p-7 lg:col-span-5">
            <h3 className="font-serif text-2xl font-medium text-[#FAF7F0]">
              {m.home.appointmentCtaTitle}
            </h3>
            <p className="mt-2 text-xs text-[#FAF7F0]/80">
              {locale === "hi"
                ? "नई दिल्ली स्टूडियो में व्यक्तिगत भेंट या ऑनलाइन वीडियो परामर्श चुनें।"
                : "Choose an in-person New Delhi boutique visit or a private online video session."}
            </p>
            <Link
              href={`/${locale}/appointments`}
              className="mt-5 inline-flex min-h-12 w-full items-center justify-center gap-2 bg-[#FAF7F0] px-5 text-sm font-medium text-[#651E35] hover:bg-[#F2E9DC]"
            >
              <Calendar className="h-4 w-4" />
              <span>{m.nav.appointments}</span>
            </Link>
          </div>
        </div>
      </section>

      {/* Testimonials & Studio Journal / Contact */}
      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="grid gap-10 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-7">
            <div className="flex items-center justify-between">
              <h2 className="font-serif text-3xl font-semibold text-[#292525]">
                {m.home.testimonialsTitle}
              </h2>
              <Link
                href={`/${locale}/reviews`}
                className="text-sm font-medium text-[#651E35] underline underline-offset-4"
              >
                {m.nav.reviews}
              </Link>
            </div>
            {reviews.length > 0 ? (
              <div className="grid gap-4 sm:grid-cols-2">
                {reviews.slice(0, 4).map((rev) => (
                  <article key={rev.ReviewId} className="border border-[#B89A62]/30 bg-white p-5">
                    <p
                      aria-label={
                        locale === "hi"
                          ? `5 में से ${rev.Rating} स्टार`
                          : `${rev.Rating} out of 5 stars`
                      }
                      className="text-xs font-medium text-[#7A5C28]"
                    >
                      <span aria-hidden="true">{"★".repeat(rev.Rating)}</span>
                    </p>
                    <h3 className="mt-2 font-serif text-lg font-medium text-[#292525]">
                      {rev.Title}
                    </h3>
                    <p className="mt-2 text-sm text-[#292525]/80">{rev.Body}</p>
                    <p className="mt-3 text-xs text-[#575050]">
                      — {rev.CustomerName}
                      {rev.VerifiedPurchase
                        ? locale === "hi"
                          ? " · सत्यापित ग्राहक"
                          : " · Verified Client"
                        : ""}
                    </p>
                  </article>
                ))}
              </div>
            ) : (
              <div className="border border-[#B89A62]/30 bg-white p-6 text-sm text-[#292525]/75">
                {locale === "hi"
                  ? "अनुमोदित ग्राहक समीक्षाएं यहाँ प्रदर्शित होंगी। सत्यापित खरीदारी के बाद ग्राहक समीक्षा जोड़ सकते हैं।"
                  : "Moderated client reviews appear here once published. Verified clients may share feedback from their account or the Reviews page."}
              </div>
            )}
          </div>

          <div className="space-y-6 lg:col-span-5">
            <div className="border border-[#B89A62]/30 bg-[#F2E9DC]/60 p-6">
              <h2 className="font-serif text-2xl font-semibold text-[#292525]">
                {m.home.socialTitle}
              </h2>
              <p className="mt-2 text-sm text-[#292525]/75">
                {locale === "hi"
                  ? "ताज़ा ब्राइडल कारीगरी और लुकबुक झलकियों के लिए स्टूडियो लुकबुक देखें।"
                  : "Explore our curated seasonal bridal silhouettes and textile stories in the Studio Lookbook."}
              </p>
              <div className="mt-4 flex flex-wrap gap-3">
                <Link
                  href={`/${locale}/lookbook`}
                  className="inline-flex min-h-10 items-center gap-2 border border-[#651E35] bg-white px-4 text-xs font-medium text-[#651E35] hover:bg-[#651E35] hover:text-white"
                >
                  <Instagram className="h-4 w-4" />
                  <span>{m.nav.lookbook}</span>
                </Link>
              </div>
            </div>

            <div className="border border-[#B89A62]/30 bg-white p-6">
              <h2 className="font-serif text-2xl font-semibold text-[#292525]">{m.nav.contact}</h2>
              <div className="mt-4 space-y-2.5 text-sm text-[#292525]/80">
                <p className="flex items-start gap-2">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#651E35]" />
                  <span>{pickLocalized(locale, settings.addressEn, settings.addressHi)}</span>
                </p>
                <p className="flex items-center gap-2">
                  <Phone className="h-4 w-4 shrink-0 text-[#651E35]" />
                  <a
                    href={`tel:${settings.phone.replace(/[^\d+]/g, "")}`}
                    className="underline-offset-4 hover:text-[#651E35] hover:underline"
                  >
                    {settings.phone}
                  </a>
                </p>
                <p className="flex items-center gap-2">
                  <Mail className="h-4 w-4 shrink-0 text-[#651E35]" />
                  <a
                    href={`mailto:${settings.supportEmail}`}
                    className="underline-offset-4 hover:text-[#651E35] hover:underline"
                  >
                    {settings.supportEmail}
                  </a>
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
