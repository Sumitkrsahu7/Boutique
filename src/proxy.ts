import { NextRequest, NextResponse } from "next/server";

const LOCALES = new Set(["en", "hi"]);
const BYPASS_PREFIXES = [
  "/_next",
  "/api",
  "/admin",
  "/images",
  "/favicon.ico",
  "/sitemap.xml",
  "/robots.txt",
];

function resolveTrustedRequestHosts(request: NextRequest): Set<string> {
  const hosts = new Set<string>();
  const configuredAppUrl = process.env.APP_URL;
  if (configuredAppUrl) {
    try {
      hosts.add(new URL(configuredAppUrl).host.toLowerCase());
    } catch {
      // Ignore malformed APP_URL
    }
  }
  const directHost = request.headers.get("host")?.split(",")[0]?.trim().toLowerCase();
  if (directHost) hosts.add(directHost);
  if (request.nextUrl.host) hosts.add(request.nextUrl.host.toLowerCase());
  if (process.env.TRUSTED_PROXY_HEADERS === "true") {
    const xfHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim().toLowerCase();
    // Only accept forwarded host when it matches configured APP_URL (prevents Host spoofing)
    if (xfHost && (!configuredAppUrl || hosts.has(xfHost))) {
      hosts.add(xfHost);
    }
  }
  return hosts;
}

function isCrossSiteApiMutation(request: NextRequest, pathname: string): boolean {
  if (!pathname.startsWith("/api/") || pathname.startsWith("/api/webhooks/")) {
    return false;
  }
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return false;
  }

  const secFetchSite = request.headers.get("sec-fetch-site");
  if (secFetchSite === "cross-site") {
    return true;
  }

  const allowedHosts = resolveTrustedRequestHosts(request);
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      return !allowedHosts.has(originHost);
    } catch {
      return true;
    }
  }

  const referer = request.headers.get("referer");
  if (referer) {
    try {
      const refHost = new URL(referer).host.toLowerCase();
      return !allowedHosts.has(refHost);
    } catch {
      return true;
    }
  }

  if (secFetchSite && secFetchSite !== "same-origin") {
    return true;
  }

  return false;
}

const PRIVATE_NOINDEX_PREFIXES = [
  "/admin",
  "/api/admin",
  "/api/files/private",
  "/api/health",
  "/api/v1/auth",
  "/api/v1/account",
  "/api/v1/cart",
  "/api/v1/checkout",
  "/api/v1/orders",
  "/api/v1/design-requests",
  "/api/v1/appointments",
  "/api/v1/payments",
  "/api/v1/quotations",
  "/api/v1/reviews",
  "/api/v1/notifications",
];

function getOptionalCdnImgOrigin(): string {
  const cdnUrl = process.env.PUBLIC_MEDIA_CDN_URL?.trim();
  if (!cdnUrl) return "";
  try {
    return ` ${new URL(cdnUrl).origin}`;
  } catch {
    return "";
  }
}

function applySecurityHeaders(res: NextResponse, pathname: string): NextResponse {
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("X-Frame-Options", "DENY");
  res.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  res.headers.set(
    "Permissions-Policy",
    'geolocation=(), payment=(self "https://api.razorpay.com")',
  );
  if (process.env.NODE_ENV === "production") {
    res.headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }

  const isDev = process.env.NODE_ENV === "development";
  const cdnImgOrigin = getOptionalCdnImgOrigin();
  // Development requires 'unsafe-eval' (React 19 / Next.js dev overlays) and ws:/wss: (HMR); production strictly omits both.
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""} https://checkout.razorpay.com`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: https://res.cloudinary.com https://*.amazonaws.com${cdnImgOrigin}`,
    "font-src 'self' data:",
    `connect-src 'self'${isDev ? " ws: wss:" : ""} https://api.razorpay.com https://lumberjack.razorpay.com`,
    "frame-src 'self' https://api.razorpay.com https://checkout.razorpay.com",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
  res.headers.set("Content-Security-Policy", csp);

  if (
    PRIVATE_NOINDEX_PREFIXES.some((prefix) => pathname.startsWith(prefix)) ||
    pathname.includes("/account") ||
    pathname.includes("/auth/login") ||
    pathname.endsWith("/cart") ||
    pathname.endsWith("/checkout")
  ) {
    res.headers.set("X-Robots-Tag", "noindex, nofollow");
    res.headers.set("Cache-Control", "private, no-store, max-age=0");
  }

  return res;
}

function resolveCorrelationId(request: NextRequest): string {
  const incoming = request.headers.get("x-correlation-id")?.trim();
  if (incoming && /^[a-zA-Z0-9._-]{8,64}$/.test(incoming)) {
    return incoming;
  }
  return crypto.randomUUID();
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const correlationId = resolveCorrelationId(request);

  if (isCrossSiteApiMutation(request, pathname)) {
    const blocked = applySecurityHeaders(
      NextResponse.json(
        {
          ok: false,
          error: { code: "CSRF_ORIGIN_MISMATCH", message: "Cross-site mutation rejected." },
        },
        { status: 403 },
      ),
      pathname,
    );
    blocked.headers.set("x-correlation-id", correlationId);
    return blocked;
  }

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-correlation-id", correlationId);

  if (BYPASS_PREFIXES.some((prefix) => pathname.startsWith(prefix)) || pathname.includes(".")) {
    const res = applySecurityHeaders(
      NextResponse.next({ request: { headers: requestHeaders } }),
      pathname,
    );
    res.headers.set("x-correlation-id", correlationId);
    return res;
  }

  const firstSegment = pathname.split("/")[1] ?? "";
  if (LOCALES.has(firstSegment)) {
    requestHeaders.set("x-boutique-locale", firstSegment);
    const res = NextResponse.next({ request: { headers: requestHeaders } });
    res.cookies.set("BOUTIQUE_LOCALE", firstSegment, {
      httpOnly: false,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
    });
    res.headers.set("x-correlation-id", correlationId);
    return applySecurityHeaders(res, pathname);
  }

  const cookieLocale = request.cookies.get("BOUTIQUE_LOCALE")?.value;
  const targetLocale = cookieLocale && LOCALES.has(cookieLocale) ? cookieLocale : "en";
  const url = request.nextUrl.clone();
  url.pathname = pathname === "/" ? `/${targetLocale}` : `/${targetLocale}${pathname}`;

  const redirected = applySecurityHeaders(NextResponse.redirect(url), url.pathname);
  redirected.headers.set("x-correlation-id", correlationId);
  return redirected;
}

export const config = {
  matcher: ["/((?!_next/|favicon\\.ico|icon\\.svg|robots\\.txt|sitemap\\.xml|__nextjs).*)"],
};
