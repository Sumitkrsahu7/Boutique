import Image from "next/image";
import Link from "next/link";
import type { Locale } from "@/frontend/lib/i18n";
import { pickLocalized } from "@/frontend/lib/i18n";
import { formatInr, parseInrToPaise } from "@/shared/utils/money";
import type { ProductCardItem } from "@/database/repositories/storefront.repository";

export function ProductCard({
  item,
  locale,
  inStockLabel,
  outOfStockLabel,
  customLabel,
  priority = false,
}: {
  item: ProductCardItem;
  locale: Locale;
  inStockLabel: string;
  outOfStockLabel: string;
  customLabel: string;
  priority?: boolean;
}) {
  const title = pickLocalized(locale, item.nameEn, item.nameHi);
  const categoryName = pickLocalized(locale, item.categoryNameEn, item.categoryNameHi);
  const fabric = pickLocalized(locale, item.fabricEn, item.fabricHi);
  const displayPrice = formatInr(
    parseInrToPaise(item.minDiscountPrice ?? item.startingPrice),
    locale,
  );
  const regularPrice = item.minDiscountPrice
    ? formatInr(parseInrToPaise(item.startingPrice), locale)
    : null;
  const unitSuffix =
    item.productType === "FABRIC_MATERIAL" ? (locale === "hi" ? " / मीटर" : " / m") : "";

  return (
    <article className="group flex flex-col overflow-hidden border border-[#B89A62]/30 bg-white shadow-[0_1px_2px_rgba(41,37,37,0.03)] transition-all duration-300 hover:-translate-y-0.5 hover:border-[#B89A62] hover:shadow-[0_14px_30px_-14px_rgba(101,30,53,0.18)]">
      <Link
        href={`/${locale}/products/${item.slug}`}
        className="relative block aspect-[3/4] overflow-hidden bg-[#F2E9DC]"
      >
        <Image
          src={item.cardUrl}
          alt={pickLocalized(locale, item.altTextEn, item.altTextHi)}
          width={480}
          height={640}
          sizes="(max-width: 640px) 92vw, (max-width: 1024px) 46vw, 400px"
          className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-[1.035]"
          loading={priority ? "eager" : "lazy"}
          priority={priority}
        />
        <span className="pointer-events-none absolute inset-2 border border-[#FAF7F0]/35" />
        {item.isCustomizable && (
          <span className="absolute left-3 top-3 border border-[#B89A62]/70 bg-[#FAF7F0]/95 px-2.5 py-1 text-[10px] font-semibold tracking-[0.14em] text-[#651E35] uppercase">
            {customLabel}
          </span>
        )}
      </Link>
      <div className="flex flex-1 flex-col justify-between p-4 sm:p-5">
        <div>
          <p className="text-[11px] font-semibold tracking-[0.16em] text-[#7A5C28] uppercase">
            {categoryName}
          </p>
          <h3 className="mt-1.5 font-serif text-lg leading-snug font-medium text-[#292525] sm:text-xl">
            <Link
              href={`/${locale}/products/${item.slug}`}
              className="transition-colors hover:text-[#651E35]"
            >
              {title}
            </Link>
          </h3>
          {fabric && <p className="mt-1.5 line-clamp-1 text-xs text-[#292525]/70">{fabric}</p>}
        </div>
        <div className="mt-4 flex items-center justify-between border-t border-[#F2E9DC] pt-3">
          <div className="flex items-baseline gap-2">
            <span className="text-sm font-semibold text-[#651E35] sm:text-base">
              {displayPrice}
              {unitSuffix}
            </span>
            {regularPrice && (
              <span className="text-xs text-[#292525]/50 line-through">{regularPrice}</span>
            )}
          </div>
          <span
            className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-medium ${
              item.totalAvailableStock > 0
                ? "bg-[#F2E9DC]/70 text-[#292525]/80"
                : "bg-[#651E35]/10 text-[#651E35]"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                item.totalAvailableStock > 0 ? "bg-emerald-700" : "bg-[#651E35]"
              }`}
            />
            {item.totalAvailableStock > 0 ? inStockLabel : outOfStockLabel}
          </span>
        </div>
      </div>
    </article>
  );
}
