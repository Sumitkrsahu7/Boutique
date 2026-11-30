import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getEnv } from "@/backend/config/env";
import { pickLocalized, resolveLocale } from "@/frontend/lib/i18n";
import { formatPageMetadataAlternates, getSafeCategories } from "@/frontend/lib/storefront-data";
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
    alternates: formatPageMetadataAlternates(getEnv().APP_URL, `/collections/${slug}`, locale),
  };
}

export default async function CategoryCollectionPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; slug: string }>;
  searchParams: Promise<{ q?: string; sort?: string; page?: string }>;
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

  const result = await listPublishedProducts({
    categorySlug: slug,
    search: sp.q?.trim() || undefined,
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
    />
  );
}
