import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { getEnv } from "@/backend/config/env";
import { getMessages, pickLocalized, resolveLocale } from "@/frontend/lib/i18n";
import { formatPageMetadataAlternates } from "@/frontend/lib/storefront-data";
import {
  listPublishedProducts,
  type ProductCardItem,
} from "@/database/repositories/storefront.repository";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = resolveLocale(rawLocale);
  return {
    title: locale === "hi" ? "लुकबुक एवं पोर्टफोलियो" : "Portfolio & Lookbook",
    alternates: formatPageMetadataAlternates(getEnv().APP_URL, "/lookbook", locale),
  };
}

export default async function LookbookPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: rawLocale } = await params;
  const locale = resolveLocale(rawLocale);
  const m = getMessages(locale);

  const productsRes = await listPublishedProducts({ page: 1, pageSize: 12 }).catch(() => ({
    items: [] as ProductCardItem[],
    total: 0,
    page: 1,
    pageSize: 12,
  }));

  return (
    <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
      <div className="border-b border-[#B89A62]/30 pb-6">
        <p className="text-xs tracking-[0.2em] text-[#7A5C28] uppercase">{m.brand.madeInDelhi}</p>
        <h1 className="mt-2 font-serif text-3xl font-semibold text-[#292525] sm:text-5xl">
          {m.nav.lookbook}
        </h1>
        <p className="mt-3 max-w-2xl text-sm text-[#292525]/75">
          {locale === "hi"
            ? "नई दिल्ली एटेलियर से ब्राइडल, उत्सवी और हैंडलूम सिल्हूट की चयनित झलकियाँ।"
            : "Editorial silhouettes, archival handloom textiles, and custom couture studies from our New Delhi studio."}
        </p>
      </div>

      <div className="mt-10 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
        {productsRes.items.map((item) => (
          <Link
            key={item.productId}
            href={`/${locale}/products/${item.slug}`}
            className="group overflow-hidden border border-[#B89A62]/30 bg-white"
          >
            <div className="relative aspect-[3/4] overflow-hidden bg-[#F2E9DC]">
              <Image
                src={item.cardUrl}
                alt={pickLocalized(locale, item.altTextEn, item.altTextHi)}
                fill
                sizes="(max-width: 768px) 100vw, 33vw"
                className="object-cover transition-transform duration-500 group-hover:scale-[1.03]"
              />
            </div>
            <div className="p-4">
              <p className="text-[11px] tracking-widest text-[#7A5C28] uppercase">
                {pickLocalized(locale, item.categoryNameEn, item.categoryNameHi)}
              </p>
              <h2 className="mt-1 font-serif text-xl font-medium text-[#292525]">
                {pickLocalized(locale, item.nameEn, item.nameHi)}
              </h2>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
