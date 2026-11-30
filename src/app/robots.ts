import type { MetadataRoute } from "next";
import { getEnv } from "@/backend/config/env";

export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  const baseUrl = getEnv().APP_URL.replace(/\/$/, "");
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
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}
