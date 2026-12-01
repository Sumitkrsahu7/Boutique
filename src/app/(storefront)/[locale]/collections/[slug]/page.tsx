import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { pickLocalized, resolveLocale } from "@/frontend/lib/i18n";
import {
  formatPageMetadataAlternates,
  getSafeAppUrl,
  getSafeCategories,
} from "@/frontend/lib/storefront-data";
import {
  listPublishedProducts,
  type ProductCardItem,
} from "@/database/repositories/storefront.repository";
import { CatalogBrowser } from "@/frontend/components/CatalogBrowser";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale, slug } = await params;
  const locale = resolveLocale(rawLocale);
  const categories = await getSafeCategories();
  const cat = categories.find((c) => c.slug === slug);
  if (!cat) return { title: locale === "hi" ? "संग्रह" : "Collection" };

  return {
    title: pickLocalized(locale, cat.nameEn, cat.nameHi),
    description: pickLocalized(locale, cat.descriptionEn, cat.descriptionHi) || undefined,
    alternates: formatPageMetadataAlternates(getSafeAppUrl(), `/collections/${slug}`, locale),
  };
}

function parsePriceParam(raw?: string): number | undefined {
  if (!raw || raw.trim() === "") return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

export default async function CategoryCollectionPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; slug: string }>;
  searchParams: Promise<{
    q?: string;
    sort?: string;
    page?: string;
    minPrice?: string;
    maxPrice?: string;
    inStock?: string;
    customizable?: string;
  }>;
}) {
  const { locale: rawLocale, slug } = await params;
  const sp = await searchParams;
  const locale = resolveLocale(rawLocale);
  const categories = await getSafeCategories();
  const cat = categories.find((c) => c.slug === slug);

  if (!cat && categories.length > 0) {
    notFound();
  }

  const sort =
    sp.sort === "price_asc" || sp.sort === "price_desc" || sp.sort === "newest"
      ? sp.sort
      : "featured";
  const page = Math.max(1, Number(sp.page ?? 1) || 1);
  const minPrice = parsePriceParam(sp.minPrice);
  const maxPrice = parsePriceParam(sp.maxPrice);
  const inStockOnly = sp.inStock === "1";
  const customizableOnly = sp.customizable === "1";

  const result = await listPublishedProducts({
    categorySlug: slug,
    search: sp.q?.trim() || undefined,
    minPrice,
    maxPrice,
    inStockOnly,
    customizableOnly,
    sort,
    page,
    pageSize: 12,
  }).catch(() => ({ items: [] as ProductCardItem[], total: 0, page: 1, pageSize: 12 }));

  return (
    <CatalogBrowser
      locale={locale}
      title={cat ? pickLocalized(locale, cat.nameEn, cat.nameHi) : slug}
      subtitle={cat ? pickLocalized(locale, cat.descriptionEn, cat.descriptionHi) : undefined}
      basePath={`/${locale}/collections/${slug}`}
      categories={categories}
      activeCategorySlug={slug}
      products={result.items}
      total={result.total}
      page={result.page}
      pageSize={result.pageSize}
      search={sp.q ?? ""}
      sort={sort}
      minPrice={sp.minPrice ?? ""}
      maxPrice={sp.maxPrice ?? ""}
      inStockOnly={inStockOnly}
      customizableOnly={customizableOnly}
    />
  );
}
