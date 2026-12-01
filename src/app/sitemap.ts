import type { MetadataRoute } from "next";
import { getSafeAppUrl } from "@/frontend/lib/storefront-data";
import {
  getCachedCategories,
  listPublishedProducts,
} from "@/database/repositories/storefront.repository";

export const dynamic = "force-dynamic";

const STATIC_PATHS = [
  "",
  "/collections",
  "/fabrics",
  "/custom-tailoring",
  "/custom-design-studio",
  "/alterations-repairs",
  "/appointments",
  "/about-designer",
  "/lookbook",
  "/reviews",
  "/contact",
  "/faqs",
  "/legal/privacy-policy",
  "/legal/terms-and-conditions",
  "/legal/cancellation-refund-policy",
];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const baseUrl = getSafeAppUrl();
  if (!baseUrl) return [];
  const entries: MetadataRoute.Sitemap = [];
  const locales = ["en", "hi"] as const;

  for (const locale of locales) {
    for (const p of STATIC_PATHS) {
      entries.push({
        url: `${baseUrl}/${locale}${p}`,
        changeFrequency: "weekly",
        priority: p === "" ? 1.0 : 0.8,
        alternates: {
          languages: {
            "en-IN": `${baseUrl}/en${p}`,
            "hi-IN": `${baseUrl}/hi${p}`,
          },
        },
      });
    }
  }

  try {
    const categories = await getCachedCategories();
    const allProducts: Awaited<ReturnType<typeof listPublishedProducts>>["items"] = [];
    for (let page = 1; page <= 25; page++) {
      const batch = await listPublishedProducts({ page, pageSize: 24 });
      allProducts.push(...batch.items);
      if (allProducts.length >= batch.total || batch.items.length === 0) break;
    }

    for (const locale of locales) {
      for (const c of categories) {
        if (c.categoryType === "GARMENT") {
          entries.push({
            url: `${baseUrl}/${locale}/collections/${c.slug}`,
            changeFrequency: "weekly",
            priority: 0.8,
            alternates: {
              languages: {
                "en-IN": `${baseUrl}/en/collections/${c.slug}`,
                "hi-IN": `${baseUrl}/hi/collections/${c.slug}`,
              },
            },
          });
        }
      }
      for (const item of allProducts) {
        entries.push({
          url: `${baseUrl}/${locale}/products/${item.slug}`,
          changeFrequency: "weekly",
          priority: 0.7,
          alternates: {
            languages: {
              "en-IN": `${baseUrl}/en/products/${item.slug}`,
              "hi-IN": `${baseUrl}/hi/products/${item.slug}`,
            },
          },
        });
      }
    }
  } catch {
    // Graceful fallback if DB is temporarily unreachable at build
  }

  return entries;
}
