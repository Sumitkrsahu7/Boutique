import type { MetadataRoute } from "next";
import { getSafeAppUrl } from "@/frontend/lib/storefront-data";

export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  const baseUrl = getSafeAppUrl();
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/en", "/hi"],
        disallow: [
          "/admin",
          "/api",
          "/en/account",
          "/hi/account",
          "/en/auth",
          "/hi/auth",
          "/en/cart",
          "/hi/cart",
          "/en/checkout",
          "/hi/checkout",
        ],
      },
    ],
    ...(baseUrl ? { sitemap: `${baseUrl}/sitemap.xml` } : {}),
  };
}
