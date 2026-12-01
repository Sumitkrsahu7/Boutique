import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { serializeJsonLd } from "@/shared/utils/seo";
import { getMessages, pickLocalized, resolveLocale } from "@/frontend/lib/i18n";
import {
  formatPageMetadataAlternates,
  getSafeAppUrl,
  getSafeBusinessSettings,
} from "@/frontend/lib/storefront-data";
import {
  getCachedApprovedProductReviews,
  getPublishedProductBySlug,
} from "@/database/repositories/storefront.repository";
import { ProductGalleryClient } from "@/frontend/features/catalog/ProductGalleryClient";
import { ProductPurchaseBox } from "@/frontend/features/catalog/ProductPurchaseBox";
import { ProductCard } from "@/frontend/components/ProductCard";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale, slug } = await params;
  const locale = resolveLocale(rawLocale);
  const data = await getPublishedProductBySlug(slug).catch(() => null);
  if (!data) return { title: locale === "hi" ? "परिधान" : "Product" };

  const title = pickLocalized(
    locale,
    data.product.seoTitleEn ?? data.product.nameEn,
    data.product.seoTitleHi ?? data.product.nameHi,
  );
  const description = pickLocalized(
    locale,
    data.product.seoDescriptionEn ?? data.product.descriptionEn,
    data.product.seoDescriptionHi ?? data.product.descriptionHi,
  ).slice(0, 155);
  const ogImg = data.images[0]?.detailUrl ?? `/images/catalog/${data.product.slug}-detail.webp`;

  return {
    title,
    description,
    alternates: formatPageMetadataAlternates(getSafeAppUrl(), `/products/${slug}`, locale),
    openGraph: {
      title,
      description,
      images: [{ url: ogImg, width: 960, height: 1280, alt: title }],
    },
  };
}

export default async function ProductDetailPage({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { locale: rawLocale, slug } = await params;
  const locale = resolveLocale(rawLocale);
  const m = getMessages(locale);

  const [data, settings] = await Promise.all([
    getPublishedProductBySlug(slug).catch(() => null),
    getSafeBusinessSettings(),
  ]);

  if (!data) {
    notFound();
  }

  const { product, variants, images, related } = data;
  const productReviews = await getCachedApprovedProductReviews(product.productId, 8).catch(
    () => [],
  );
  const title = pickLocalized(locale, product.nameEn, product.nameHi);
  const desc = pickLocalized(locale, product.descriptionEn, product.descriptionHi);
  const categoryTitle = pickLocalized(locale, product.categoryNameEn, product.categoryNameHi);
  const primaryImage = images[0]?.detailUrl ?? `/images/catalog/${product.slug}-detail.webp`;
  const totalAvail = variants.reduce((sum, v) => sum + v.availableQuantity, 0);
  const baseUrl = getSafeAppUrl();
  const effectivePrices = variants
    .map((v) => Number(v.discountPrice ?? v.sellingPrice))
    .filter((n) => Number.isFinite(n) && n > 0);
  const lowestPrice =
    effectivePrices.length > 0 ? Math.min(...effectivePrices).toFixed(2) : product.startingPrice;

  const productJsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "Product",
      name: title,
      description: desc,
      sku: variants[0]?.sku ?? product.skuPrefix,
      category: categoryTitle,
      image: `${baseUrl}${primaryImage}`,
      offers: {
        "@type": "Offer",
        priceCurrency: "INR",
        price: lowestPrice,
        availability:
          totalAvail > 0 ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
        deliveryMethod: "http://purl.org/goodrelations/v1#DeliveryModePickUp",
      },
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: m.nav.home, item: `${baseUrl}/${locale}` },
        {
          "@type": "ListItem",
          position: 2,
          name: categoryTitle,
          item: `${baseUrl}/${locale}/collections/${product.categorySlug}`,
        },
        {
          "@type": "ListItem",
          position: 3,
          name: title,
          item: `${baseUrl}/${locale}/products/${product.slug}`,
        },
      ],
    },
  ];

  const galleryImages = images.map((im) => ({
    productImageId: im.productImageId,
    thumbnailUrl: im.thumbnailUrl,
    cardUrl: im.cardUrl,
    detailUrl: im.detailUrl,
    altText: pickLocalized(locale, im.altTextEn ?? title, im.altTextHi),
  }));

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(productJsonLd) }}
      />

      <div className="mx-auto max-w-7xl px-4 pt-6 pb-24 sm:px-6 sm:py-10 lg:px-8 lg:pb-12">
        <nav
          aria-label="Breadcrumb"
          className="mb-5 flex flex-wrap items-center gap-1.5 text-xs text-[#292525]/70"
        >
          <Link
            href={`/${locale}`}
            className="inline-flex min-h-9 items-center hover:text-[#651E35]"
          >
            {m.nav.home}
          </Link>
          <span aria-hidden="true">/</span>
          <Link
            href={`/${locale}/collections/${product.categorySlug}`}
            className="inline-flex min-h-9 items-center hover:text-[#651E35]"
          >
            {categoryTitle}
          </Link>
          <span aria-hidden="true">/</span>
          <span className="truncate font-medium text-[#292525]">{title}</span>
        </nav>

        <div className="grid gap-8 lg:grid-cols-12 lg:gap-10">
          <div className="lg:col-span-6">
            <ProductGalleryClient
              images={galleryImages}
              fallbackSrc={primaryImage}
              fallbackAlt={title}
            />
          </div>

          <div className="space-y-6 lg:col-span-6">
            <div>
              <p className="text-xs tracking-[0.2em] text-[#7A5C28] uppercase">
                {pickLocalized(locale, product.categoryNameEn, product.categoryNameHi)}
              </p>
              <h1 className="mt-2 font-serif text-3xl font-semibold text-[#292525] sm:text-4xl">
                {title}
              </h1>
              <p className="mt-4 text-sm leading-relaxed text-[#292525]/80 sm:text-base">{desc}</p>
            </div>

            <ProductPurchaseBox
              locale={locale}
              slug={product.slug}
              productId={product.productId}
              productType={product.productType}
              isCustomizable={product.isCustomizable}
              variants={variants}
              labels={{
                inStock: m.catalog.inStock,
                outOfStock: m.catalog.outOfStock,
                addToCart: m.catalog.addToCart,
                addToWishlist: m.catalog.addToWishlist,
                selectMeters: m.catalog.selectQuantityMeters,
                selectPieces: m.catalog.selectQuantityPieces,
              }}
            />

            <div className="space-y-3 border border-[#B89A62]/30 bg-white p-5 text-sm">
              <p className="flex items-center gap-2 font-medium text-[#651E35]">
                <ShieldCheck className="h-4 w-4" />
                <span>{m.cart.pickupOnlyBadge}</span>
              </p>
              <p className="text-xs text-[#292525]/75">
                {locale === "hi"
                  ? `ऑनलाइन ${product.productType === "FABRIC_MATERIAL" ? settings.fabricAdvancePercent : settings.readyMadeAdvancePercent}% अग्रिम भुगतान करें व शेष राशि नई दिल्ली बुटीक पर पिकअप के समय चुकाएं। कीमतों में ${product.taxRatePercent}% जीएसटी (${settings.gstMode === "INCLUSIVE" ? "सम्मिलित" : "अतिरिक्त"}) शामिल है।`
                  : `Pay ${product.productType === "FABRIC_MATERIAL" ? settings.fabricAdvancePercent : settings.readyMadeAdvancePercent}% advance online (or opt for 100% full payment) and settle any remaining balance at in-store pickup. Prices include ${product.taxRatePercent}% GST (${settings.gstMode}).`}
              </p>
            </div>

            <dl className="grid gap-4 border-t border-[#B89A62]/30 pt-5 text-sm">
              {product.fabricEn && (
                <div>
                  <dt className="text-xs font-medium tracking-wider text-[#7A5C28] uppercase">
                    {locale === "hi" ? "कपड़ा / मटीरियल" : "Fabric & Textile"}
                  </dt>
                  <dd className="mt-1 text-[#292525]">
                    {pickLocalized(locale, product.fabricEn, product.fabricHi)}
                  </dd>
                </div>
              )}
              {product.careInstructionsEn && (
                <div>
                  <dt className="text-xs font-medium tracking-wider text-[#7A5C28] uppercase">
                    {m.catalog.careInstructions}
                  </dt>
                  <dd className="mt-1 text-[#292525]">
                    {pickLocalized(locale, product.careInstructionsEn, product.careInstructionsHi)}
                  </dd>
                </div>
              )}
              {product.customizationInfoEn && (
                <div>
                  <dt className="text-xs font-medium tracking-wider text-[#7A5C28] uppercase">
                    {m.catalog.customizationInfo}
                  </dt>
                  <dd className="mt-1 text-[#292525]">
                    {pickLocalized(
                      locale,
                      product.customizationInfoEn,
                      product.customizationInfoHi,
                    )}
                  </dd>
                </div>
              )}
            </dl>
          </div>
        </div>

        <section className="mt-14 border-t border-[#B89A62]/30 pt-10">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-serif text-2xl font-semibold text-[#292525]">
              {locale === "hi" ? "ग्राहक समीक्षाएं" : "Client Reviews"}
            </h2>
            <Link
              href={`/${locale}/reviews`}
              className="text-xs font-medium text-[#651E35] underline underline-offset-4"
            >
              {locale === "hi"
                ? "सभी समीक्षाएं देखें / समीक्षा लिखें"
                : "View all & share review →"}
            </Link>
          </div>
          {productReviews.length === 0 ? (
            <p className="mt-4 border border-[#B89A62]/25 bg-white p-5 text-sm text-[#575050]">
              {locale === "hi"
                ? "इस परिधान के लिए अभी तक कोई अनुमोदित समीक्षा नहीं है।"
                : "No published reviews for this piece yet. Verified pickup clients may leave feedback after order completion."}
            </p>
          ) : (
            <div className="mt-6 grid gap-4 md:grid-cols-2">
              {productReviews.map((rev) => (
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
                  <p className="mt-2 text-sm text-[#292525]/85">{rev.Body}</p>
                  <p className="mt-3 text-xs text-[#575050]">
                    — {rev.CustomerName}
                    {rev.VerifiedPurchase
                      ? locale === "hi"
                        ? " · सत्यापित खरीदारी"
                        : " · Verified Purchase"
                      : ""}
                  </p>
                </article>
              ))}
            </div>
          )}
        </section>

        {related.filter((r) => r.slug !== product.slug).length > 0 && (
          <section className="mt-16 border-t border-[#B89A62]/30 pt-12">
            <h2 className="font-serif text-2xl font-semibold text-[#292525]">
              {m.catalog.relatedProducts}
            </h2>
            <div className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {related
                .filter((r) => r.slug !== product.slug)
                .slice(0, 3)
                .map((item) => (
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
        )}
      </div>
    </>
  );
}
