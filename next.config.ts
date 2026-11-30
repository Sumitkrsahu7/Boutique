import os from "node:os";
import type { NextConfig } from "next";

function collectDevOrigins(): string[] {
  const origins = new Set<string>(["localhost", "127.0.0.1"]);
  const envOrigins = process.env.NEXT_ALLOWED_DEV_ORIGINS;
  if (envOrigins) {
    for (const item of envOrigins.split(",")) {
      const trimmed = item.trim();
      if (trimmed) origins.add(trimmed);
    }
  }
  if (process.env.NODE_ENV !== "production") {
    for (const ifaces of Object.values(os.networkInterfaces())) {
      for (const iface of ifaces ?? []) {
        if (iface.family === "IPv4" && !iface.internal) {
          origins.add(iface.address);
        }
      }
    }
  }
  return Array.from(origins);
}

function collectRemoteImagePatterns() {
  const patterns: Array<{ protocol: "https" | "http"; hostname: string }> = [];
  const rawCdn = process.env.PUBLIC_MEDIA_CDN_URL?.trim();
  if (rawCdn) {
    try {
      const u = new URL(rawCdn);
      if (u.protocol === "https:" || u.protocol === "http:") {
        patterns.push({
          protocol: u.protocol === "https:" ? "https" : "http",
          hostname: u.hostname,
        });
      }
    } catch {
      // ignore invalid optional URL
    }
  }
  return patterns;
}

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  serverExternalPackages: ["mssql", "tedious", "sharp", "razorpay"],
  experimental: {
    optimizePackageImports: ["lucide-react"],
  },
  allowedDevOrigins: process.env.NODE_ENV !== "production" ? collectDevOrigins() : undefined,
  images: {
    formats: ["image/avif", "image/webp"],
    minimumCacheTTL: 3600,
    remotePatterns: collectRemoteImagePatterns(),
  },
};

export default nextConfig;
