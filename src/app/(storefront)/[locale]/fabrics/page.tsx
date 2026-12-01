import type { Metadata } from "next";
import { getMessages, resolveLocale } from "@/frontend/lib/i18n";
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

function parsePriceParam(raw?: string): number | undefined {
  if (!raw || raw.trim() === "") return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = resolveLocale(rawLocale);
  return {
    title: locale === "hi" ? "फैब्रिक एवं सामग्री (प्रति मीटर)" : "Fabrics & Materials (By Meter)",
    description:
      locale === "hi"
        ? "बनारसी ब्रोकेड, चंदेरी और शुद्ध सिल्क फैब्रिक 0.25 मीटर चरणों में खरीदें।"
        : "Shop pure Banarasi brocades, Chanderi silks, and artisanal fabrics in precision 0.25m increments for in-store pickup or custom tailoring.",
    alternates: formatPageMetadataAlternates(getSafeAppUrl(), "/fabrics", locale),
  };
}

export default async function FabricsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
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
  const { locale: rawLocale } = await params;
  const sp = await searchParams;
  const locale = resolveLocale(rawLocale);
  const m = getMessages(locale);
  const sort =
    sp.sort === "price_asc" || sp.sort === "price_desc" || sp.sort === "newest"
      ? sp.sort
      : "featured";
  const page = Math.max(1, Number(sp.page ?? 1) || 1);
  const minPrice = parsePriceParam(sp.minPrice);
  const maxPrice = parsePriceParam(sp.maxPrice);
  const inStockOnly = sp.inStock === "1";
  const customizableOnly = sp.customizable === "1";

  const [categories, result] = await Promise.all([
    getSafeCategories(),
    listPublishedProducts({
      productType: "FABRIC_MATERIAL",
      search: sp.q?.trim() || undefined,
      minPrice,
      maxPrice,
      inStockOnly,
      customizableOnly,
      sort,
      page,
      pageSize: 12,
    }).catch(() => ({ items: [] as ProductCardItem[], total: 0, page: 1, pageSize: 12 })),
  ]);

  return (
    <CatalogBrowser
      locale={locale}
      title={m.nav.fabrics}
      subtitle={
        locale === "hi"
          ? "बनारसी ब्रोकेड, शुद्ध चंदेरी, कतान सिल्क एवं कढ़ाई वाले फैब्रिक — न्यूनतम 1 मीटर व 0.25 मीटर के सटीक चरणों में खरीदें।"
          : "Curated Banarasi brocades, Chanderi silks, raw silks, and handloom textiles sold in precision 0.25m increments (min 1.0m) for in-store pickup or custom tailoring."
      }
      basePath={`/${locale}/fabrics`}
      categories={categories}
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
      hideCategoryPills
    />
  );
}
