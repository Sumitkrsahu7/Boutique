import Link from "next/link";
import { getMessages, pickLocalized, type Locale } from "@/frontend/lib/i18n";
import type {
  CategorySummary,
  ProductCardItem,
} from "@/database/repositories/storefront.repository";
import { ProductCard } from "@/frontend/components/ProductCard";

interface CatalogBrowserProps {
  locale: Locale;
  title: string;
  subtitle?: string;
  basePath: string;
  categories: CategorySummary[];
  activeCategorySlug?: string;
  products: ProductCardItem[];
  total: number;
  page: number;
  pageSize: number;
  search?: string;
  sort?: string;
  minPrice?: string;
  maxPrice?: string;
  inStockOnly?: boolean;
  customizableOnly?: boolean;
  hideCategoryPills?: boolean;
}

export function CatalogBrowser({
  locale,
  title,
  subtitle,
  basePath,
  categories,
  activeCategorySlug,
  products,
  total,
  page,
  pageSize,
  search = "",
  sort = "featured",
  minPrice = "",
  maxPrice = "",
  inStockOnly = false,
  customizableOnly = false,
  hideCategoryPills = false,
}: CatalogBrowserProps) {
  const m = getMessages(locale);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const garmentCategories = categories.filter((c) => c.categoryType === "GARMENT");
  const hasFilters = Boolean(
    search || sort !== "featured" || minPrice || maxPrice || inStockOnly || customizableOnly,
  );

  return (
    <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#B89A62]/35 pb-6">
        <div>
          <p className="text-xs font-semibold tracking-[0.2em] text-[#7A5C28] uppercase">
            {m.brand.madeInDelhi}
          </p>
          <h1 className="mt-2 font-serif text-3xl font-semibold text-[#292525] sm:text-5xl">
            {title}
          </h1>
          {subtitle && (
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[#292525]/80">{subtitle}</p>
          )}
        </div>
        <p className="border border-[#B89A62]/35 bg-[#F2E9DC]/60 px-3.5 py-2 text-xs font-medium text-[#651E35]">
          {total}{" "}
          {locale === "hi" ? "क्यूरेटेड पीस" : total === 1 ? "curated piece" : "curated pieces"}
        </p>
      </div>

      {!hideCategoryPills && garmentCategories.length > 0 && (
        <div
          role="region"
          aria-label={locale === "hi" ? "श्रेणियाँ" : "Product categories"}
          className="mt-6 flex flex-nowrap gap-2 overflow-x-auto pb-2 sm:flex-wrap sm:overflow-visible sm:pb-0"
        >
          <Link
            href={`/${locale}/collections`}
            aria-current={!activeCategorySlug ? "page" : undefined}
            className={`inline-flex min-h-11 shrink-0 items-center border px-3.5 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
              !activeCategorySlug
                ? "border-[#651E35] bg-[#651E35] text-white"
                : "border-[#B89A62]/40 bg-white text-[#292525] hover:border-[#651E35]"
            }`}
          >
            {m.catalog.allCategories}
          </Link>
          {garmentCategories.map((c) => (
            <Link
              key={c.categoryId}
              href={`/${locale}/collections/${c.slug}`}
              aria-current={activeCategorySlug === c.slug ? "page" : undefined}
              className={`inline-flex min-h-11 shrink-0 items-center border px-3.5 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
                activeCategorySlug === c.slug
                  ? "border-[#651E35] bg-[#651E35] text-white"
                  : "border-[#B89A62]/40 bg-white text-[#292525] hover:border-[#651E35]"
              }`}
            >
              {pickLocalized(locale, c.nameEn, c.nameHi)}
            </Link>
          ))}
        </div>
      )}

      <form
        action={basePath}
        method="GET"
        className="mt-5 space-y-3 border border-[#B89A62]/30 bg-white p-4"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          <label htmlFor="catalog-search-input" className="sr-only">
            {m.catalog.searchPlaceholder}
          </label>
          <input
            id="catalog-search-input"
            type="search"
            name="q"
            defaultValue={search}
            placeholder={m.catalog.searchPlaceholder}
            className="h-11 w-full min-w-0 border border-[#B89A62]/45 bg-white px-4 text-sm text-[#292525] sm:min-w-[240px] sm:flex-1"
          />
          <div className="flex gap-2">
            <select
              name="sort"
              defaultValue={sort}
              aria-label={locale === "hi" ? "क्रमबद्ध करें" : "Sort products"}
              className="h-11 min-w-0 flex-1 border border-[#B89A62]/45 bg-white px-4 text-sm text-[#292525] sm:flex-none"
            >
              <option value="featured">{m.catalog.sortFeatured}</option>
              <option value="price_asc">{m.catalog.sortPriceAsc}</option>
              <option value="price_desc">{m.catalog.sortPriceDesc}</option>
              <option value="newest">{m.catalog.sortNewest}</option>
            </select>
            <button
              type="submit"
              className="inline-flex h-11 shrink-0 items-center bg-[#651E35] px-5 text-xs font-medium tracking-wider text-white uppercase hover:bg-[#4e1628]"
            >
              {locale === "hi" ? "फ़िल्टर लागू करें" : "Apply"}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 border-t border-[#F2E9DC] pt-3 text-xs">
          <div className="flex items-center gap-2">
            <label htmlFor="catalog-min-price" className="font-medium text-[#292525]/80">
              {locale === "hi" ? "न्यूनतम ₹" : "Min ₹"}
            </label>
            <input
              id="catalog-min-price"
              name="minPrice"
              type="number"
              min={0}
              step={100}
              defaultValue={minPrice}
              placeholder="0"
              className="h-11 w-24 border border-[#B89A62]/45 px-2.5 text-xs text-[#292525]"
            />
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="catalog-max-price" className="font-medium text-[#292525]/80">
              {locale === "hi" ? "अधिकतम ₹" : "Max ₹"}
            </label>
            <input
              id="catalog-max-price"
              name="maxPrice"
              type="number"
              min={0}
              step={100}
              defaultValue={maxPrice}
              placeholder="200000"
              className="h-11 w-28 border border-[#B89A62]/45 px-2.5 text-xs text-[#292525]"
            />
          </div>
          <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 px-1 text-[#292525]">
            <input
              type="checkbox"
              name="inStock"
              value="1"
              defaultChecked={inStockOnly}
              className="h-4 w-4 accent-[#651E35]"
            />
            <span>{locale === "hi" ? "केवल उपलब्ध स्टॉक" : "In Stock Only"}</span>
          </label>
          <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 px-1 text-[#292525]">
            <input
              type="checkbox"
              name="customizable"
              value="1"
              defaultChecked={customizableOnly}
              className="h-4 w-4 accent-[#651E35]"
            />
            <span>{m.catalog.customizable}</span>
          </label>
          {hasFilters && (
            <Link
              href={basePath}
              className="ml-auto inline-flex min-h-11 items-center border border-[#B89A62]/60 px-3 text-xs font-medium text-[#651E35] hover:bg-[#F2E9DC]"
            >
              {locale === "hi" ? "फ़िल्टर साफ़ करें" : "Clear Filters"}
            </Link>
          )}
        </div>
      </form>

      {products.length === 0 ? (
        <div className="mt-10 border border-[#B89A62]/30 bg-white p-8 text-center">
          <p className="text-sm text-[#292525]/75">{m.catalog.noResults}</p>
          <Link
            href={`/${locale}/custom-design-studio`}
            className="mt-4 inline-flex min-h-11 items-center bg-[#651E35] px-5 text-xs font-medium text-white"
          >
            {m.hero.ctaSecondary}
          </Link>
        </div>
      ) : (
        <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {products.map((item, idx) => (
            <ProductCard
              key={item.productId}
              item={item}
              locale={locale}
              inStockLabel={m.catalog.inStock}
              outOfStockLabel={m.catalog.outOfStock}
              customLabel={m.catalog.customizable}
              priority={idx < 2}
            />
          ))}
        </div>
      )}

      {totalPages > 1 && (
        <nav
          aria-label={locale === "hi" ? "पृष्ठ नेविगेशन" : "Pagination"}
          className="mt-10 flex flex-wrap items-center justify-center gap-2"
        >
          {Array.from({ length: totalPages }, (_, i) => i + 1)
            .filter((p) => p === 1 || p === totalPages || (p >= page - 2 && p <= page + 2))
            .map((p, idx, arr) => {
              const prevNum = idx > 0 ? (arr[idx - 1] ?? 0) : 0;
              const qs = new URLSearchParams();
              if (search) qs.set("q", search);
              if (sort) qs.set("sort", sort);
              if (minPrice) qs.set("minPrice", minPrice);
              if (maxPrice) qs.set("maxPrice", maxPrice);
              if (inStockOnly) qs.set("inStock", "1");
              if (customizableOnly) qs.set("customizable", "1");
              qs.set("page", String(p));
              return (
                <span key={p} className="inline-flex items-center gap-2">
                  {prevNum !== 0 && p - prevNum > 1 && (
                    <span className="px-1 text-xs text-[#575050]">…</span>
                  )}
                  <Link
                    href={`${basePath}?${qs.toString()}`}
                    aria-current={p === page ? "page" : undefined}
                    className={`inline-flex h-11 min-w-11 items-center justify-center border px-3 text-sm ${
                      p === page
                        ? "border-[#651E35] bg-[#651E35] text-white"
                        : "border-[#B89A62]/40 bg-white text-[#292525] hover:border-[#651E35]"
                    }`}
                  >
                    {p}
                  </Link>
                </span>
              );
            })}
        </nav>
      )}
    </div>
  );
}
