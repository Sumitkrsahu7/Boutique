import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearEnvCacheForTest, getEnv } from "@/backend/config/env";
import { proxy } from "@/proxy";
import robots from "@/app/robots";
import { enforceRateLimit, requiresPrivilegedMfa, resolveClientIp } from "@/backend/auth/guards";
import { generateOpaqueToken, sha256Hex } from "@/backend/auth/crypto";
import { validateRazorpayCapturedPayment } from "@/backend/integrations/razorpay";
import { getIntegrationsHealth } from "@/backend/integrations/status";
import { dispatchOtpMessage } from "@/backend/integrations/notifications";
import { serializeJsonLd } from "@/shared/utils/seo";

afterEach(() => {
  vi.unstubAllEnvs();
  clearEnvCacheForTest();
});

describe("Environment Security Guards & Production TLS Enforcement", () => {
  it("rejects dev-only secrets when NODE_ENV is production", () => {
    clearEnvCacheForTest();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DB_SERVER", "sql.production.internal");
    vi.stubEnv("DB_TRUST_SERVER_CERT", "false");
    vi.stubEnv("SESSION_SIGNING_SECRET", "dev-only-session-secret-not-for-production-use");
    vi.stubEnv("OTP_HMAC_SECRET", "a".repeat(64));
    vi.stubEnv("MFA_ENCRYPTION_KEY", "b".repeat(64));

    expect(() => getEnv()).toThrow(/Production secrets must be configured/i);
  });

  it("blocks disabling SQL Server certificate verification for remote production hosts", () => {
    clearEnvCacheForTest();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DB_SERVER", "boutiquedb.database.windows.net");
    vi.stubEnv("DB_TRUST_SERVER_CERT", "true");
    vi.stubEnv("SESSION_SIGNING_SECRET", "a".repeat(64));
    vi.stubEnv("OTP_HMAC_SECRET", "b".repeat(64));
    vi.stubEnv("MFA_ENCRYPTION_KEY", "c".repeat(64));

    expect(() => getEnv()).toThrow(/DB_TRUST_SERVER_CERT must be false/i);
  });

  it("rejects ALLOW_DEV_OTP_CONSOLE=true in production", () => {
    clearEnvCacheForTest();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DB_SERVER", "localhost");
    vi.stubEnv("DB_TRUST_SERVER_CERT", "true");
    vi.stubEnv("ALLOW_DEV_OTP_CONSOLE", "true");
    vi.stubEnv("SESSION_SIGNING_SECRET", "a".repeat(64));
    vi.stubEnv("OTP_HMAC_SECRET", "b".repeat(64));
    vi.stubEnv("MFA_ENCRYPTION_KEY", "c".repeat(64));

    expect(() => getEnv()).toThrow(/ALLOW_DEV_OTP_CONSOLE must be false/i);
  });

  it("permits loopback local SQL Server TLS trust while enforcing non-dev secrets in local prod build", () => {
    clearEnvCacheForTest();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DB_SERVER", "localhost");
    vi.stubEnv("DB_TRUST_SERVER_CERT", "true");
    vi.stubEnv("SESSION_SIGNING_SECRET", "a".repeat(64));
    vi.stubEnv("OTP_HMAC_SECRET", "b".repeat(64));
    vi.stubEnv("MFA_ENCRYPTION_KEY", "c".repeat(64));

    const env = getEnv();
    expect(env.DB_SERVER).toBe("localhost");
    expect(env.DB_TRUST_SERVER_CERT).toBe("true");
  });
});

describe("Session Token & Rate-Limiting Security Controls", () => {
  it("issues high-entropy opaque tokens whose SHA-256 hash differs from plaintext", () => {
    const token = generateOpaqueToken(32);
    const digest = sha256Hex(token);

    expect(token.length).toBeGreaterThanOrEqual(40);
    expect(digest).toMatch(/^[a-f0-9]{64}$/);
    expect(digest).not.toBe(token);
  });

  it("enforces sliding-window rate limits per key without cross-key interference", () => {
    const keyA = `sec-test-a-${Date.now()}`;
    const keyB = `sec-test-b-${Date.now()}`;

    expect(enforceRateLimit(keyA, 2, 60)).toBe(true);
    expect(enforceRateLimit(keyA, 2, 60)).toBe(true);
    expect(enforceRateLimit(keyA, 2, 60)).toBe(false);
    expect(enforceRateLimit(keyB, 2, 60)).toBe(true);
  });

  it("identifies privileged staff roles subject to mandatory MFA enforcement", () => {
    expect(requiresPrivilegedMfa(["SUPER_ADMIN"])).toBe(true);
    expect(requiresPrivilegedMfa(["MANAGER"])).toBe(true);
    expect(requiresPrivilegedMfa(["ACCOUNTANT"])).toBe(true);
    expect(requiresPrivilegedMfa(["TAILOR"])).toBe(false);
  });

  it("escapes script breakout characters when serializing JSON-LD structured data", () => {
    const escaped = serializeJsonLd({
      name: "</script><script>alert(1)</script>",
      note: "Velvet & Zardozi",
    });

    expect(escaped).not.toContain("</script>");
    expect(escaped).toContain("\\u003c/script\\u003e");
    expect(escaped).toContain("\\u0026");
  });
});

describe("Architectural Layer Isolation Boundaries", () => {
  it("ensures zero admin imports inside public storefront pages and frontend modules", () => {
    const scanDirs = [
      path.resolve(process.cwd(), "src", "frontend"),
      path.resolve(process.cwd(), "src", "app", "(storefront)"),
    ];

    const files: string[] = [];
    for (const root of scanDirs) {
      const walk = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) files.push(full);
        }
      };
      walk(root);
    }

    expect(files.length).toBeGreaterThan(10);
    for (const file of files) {
      const content = fs.readFileSync(file, "utf8");
      expect(content).not.toMatch(/@\/admin\//);
      expect(content).not.toMatch(/\/api\/admin\//);
    }
  });

  it("omits 'unsafe-eval' and insecure WebSocket allowances from production Content-Security-Policy", () => {
    const proxyPath = path.resolve(process.cwd(), "src", "proxy.ts");
    const proxySource = fs.readFileSync(proxyPath, "utf8");
    expect(proxySource).toContain('const isDev = process.env.NODE_ENV === "development";');
    expect(proxySource).toContain('${isDev ? " \'unsafe-eval\'" : ""}');
    expect(proxySource).toContain('${isDev ? " ws: wss:" : ""}');
    expect(proxySource).not.toMatch(/script-src 'self' 'unsafe-inline' 'unsafe-eval'/);
    expect(proxySource).toContain('process.env.TRUSTED_PROXY_HEADERS === "true"');
  });
});

describe("Stage 2 Proxy IP Resolution & Razorpay Webhook Validation", () => {
  it("ignores spoofed X-Forwarded-For headers when TRUSTED_PROXY_HEADERS is disabled", () => {
    const headers = new Headers({
      "x-forwarded-for": "203.0.113.99, 198.51.100.2",
      "x-real-ip": "203.0.113.5",
    });
    expect(
      resolveClientIp({
        headers,
        remoteAddress: "198.51.100.10",
        trustProxyHeaders: false,
      }),
    ).toBe("198.51.100.10");
  });

  it("walks X-Forwarded-For right-to-left skipping trusted proxies to resist client-injected prefixes", () => {
    const headers = new Headers({
      "x-forwarded-for": "1.2.3.4, 198.51.100.77, 10.0.0.5",
    });
    expect(
      resolveClientIp({
        headers,
        remoteAddress: "127.0.0.1",
        trustProxyHeaders: true,
        trustedProxyIps: ["127.0.0.1", "::1", "10.0.0.5"],
      }),
    ).toBe("198.51.100.77");
  });

  it("ignores forwarding headers if direct remoteAddress is not an allowlisted proxy", () => {
    const headers = new Headers({ "x-forwarded-for": "8.8.8.8" });
    expect(
      resolveClientIp({
        headers,
        remoteAddress: "203.0.113.44",
        trustProxyHeaders: true,
        trustedProxyIps: ["127.0.0.1", "10.0.0.5"],
      }),
    ).toBe("203.0.113.44");
  });

  it("enforces exact INR integer paise matching on captured Razorpay webhook payloads", () => {
    expect(
      validateRazorpayCapturedPayment({
        entityAmount: 315000,
        entityCurrency: "INR",
        expectedPaise: 315000,
      }).ok,
    ).toBe(true);

    expect(
      validateRazorpayCapturedPayment({
        entityAmount: undefined,
        entityCurrency: "INR",
        expectedPaise: 315000,
      }).ok,
    ).toBe(false);

    expect(
      validateRazorpayCapturedPayment({
        entityAmount: 315000,
        entityCurrency: "USD",
        expectedPaise: 315000,
      }).ok,
    ).toBe(false);

    expect(
      validateRazorpayCapturedPayment({
        entityAmount: 314900,
        entityCurrency: "INR",
        expectedPaise: 315000,
      }).ok,
    ).toBe(false);
  });
});

describe("Stage 3 Honest Integration Readiness & Transport Verification", () => {
  it("reports NOT_IMPLEMENTED and ready=false for unimplemented cloud/OTP adapters", async () => {
    clearEnvCacheForTest();
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("OTP_PROVIDER", "MSG91");
    vi.stubEnv("EMAIL_PROVIDER", "RESEND");
    vi.stubEnv("WHATSAPP_PROVIDER", "META_CLOUD");
    vi.stubEnv("MEDIA_PROVIDER", "S3");
    vi.stubEnv("VIDEO_PROVIDER", "DAILY");

    const health = getIntegrationsHealth();
    const byKey = new Map(health.map((item) => [item.key, item]));

    for (const key of ["otp", "email", "whatsapp", "storage", "video"]) {
      expect(byKey.get(key)?.ready).toBe(false);
      expect(byKey.get(key)?.status).toBe("NOT_IMPLEMENTED");
    }

    const otpAttempt = await dispatchOtpMessage({
      destination: "+919800000001",
      channel: "SMS",
      otpCode: "123456",
      purpose: "LOGIN_OTP",
    });
    expect(otpAttempt).toEqual({ delivered: false, mode: "NOT_IMPLEMENTED" });
  });

  it("reports READY for implemented local disk + manual video and DEVELOPMENT_ONLY for dev console OTP", async () => {
    clearEnvCacheForTest();
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("OTP_PROVIDER", "UNCONFIGURED");
    vi.stubEnv("ALLOW_DEV_OTP_CONSOLE", "true");
    vi.stubEnv("MEDIA_PROVIDER", "LOCAL_DISK");
    vi.stubEnv("VIDEO_PROVIDER", "MANUAL_LINK");

    const health = getIntegrationsHealth();
    const byKey = new Map(health.map((item) => [item.key, item]));
    expect(byKey.get("otp")?.status).toBe("DEVELOPMENT_ONLY");
    expect(byKey.get("otp")?.ready).toBe(true);
    expect(byKey.get("storage")?.status).toBe("READY");
    expect(byKey.get("video")?.status).toBe("READY");
  });
});

describe("Stage 4 Remediation Security Controls (Production Fail-Closed, Proxy & Robots)", () => {
  it("enforces REQUIRE_PRIVILEGED_MFA, DB_ENCRYPT, and >=32 char secrets in production", () => {
    clearEnvCacheForTest();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DB_SERVER", "sql.production.internal");
    vi.stubEnv("DB_TRUST_SERVER_CERT", "false");
    vi.stubEnv("DB_ENCRYPT", "true");
    vi.stubEnv("SESSION_SIGNING_SECRET", "a".repeat(64));
    vi.stubEnv("OTP_HMAC_SECRET", "b".repeat(64));
    vi.stubEnv("MFA_ENCRYPTION_KEY", "c".repeat(64));
    vi.stubEnv("REQUIRE_PRIVILEGED_MFA", "false");

    expect(() => getEnv()).toThrow(/REQUIRE_PRIVILEGED_MFA/i);

    vi.stubEnv("REQUIRE_PRIVILEGED_MFA", "true");
    vi.stubEnv("DB_ENCRYPT", "false");
    expect(() => getEnv()).toThrow(/DB_ENCRYPT/i);

    vi.stubEnv("DB_ENCRYPT", "true");
    vi.stubEnv("OTP_HMAC_SECRET", "short-secret-value");
    expect(() => getEnv()).toThrow(/minimum 32 characters/i);
  });

  it("blocks cross-origin API mutations via proxy and attaches strict security & cache headers", async () => {
    vi.stubEnv("APP_URL", "https://atelier.boutiquestudio.in");
    vi.stubEnv("TRUSTED_PROXY_HEADERS", "false");

    const crossSiteReq = new NextRequest("https://atelier.boutiquestudio.in/api/v1/cart", {
      method: "POST",
      headers: {
        origin: "https://evil.example.com",
        host: "atelier.boutiquestudio.in",
      },
    });
    const blockedRes = await proxy(crossSiteReq);
    expect(blockedRes.status).toBe(403);
    expect(blockedRes.headers.get("Content-Security-Policy")).toContain("object-src 'none'");

    const sameSiteAuthReq = new NextRequest("https://atelier.boutiquestudio.in/api/v1/auth/me", {
      method: "GET",
      headers: { host: "atelier.boutiquestudio.in" },
    });
    const authRes = await proxy(sameSiteAuthReq);
    expect(authRes.status).toBe(200);
    expect(authRes.headers.get("Cache-Control")).toContain("no-store");
    expect(authRes.headers.get("X-Robots-Tag")).toContain("noindex");

    const webhookReq = new NextRequest("https://atelier.boutiquestudio.in/api/webhooks/razorpay", {
      method: "POST",
      headers: { origin: "https://api.razorpay.com", host: "atelier.boutiquestudio.in" },
    });
    const webhookRes = await proxy(webhookReq);
    expect(webhookRes.status).toBe(200);
  });

  it("disallows auth, account, cart, checkout, admin, and api routes in robots()", () => {
    clearEnvCacheForTest();
    vi.stubEnv("APP_URL", "https://atelier.boutiquestudio.in");
    const cfg = robots();
    const firstRule = Array.isArray(cfg.rules) ? cfg.rules[0] : cfg.rules;
    expect(firstRule?.disallow).toEqual(
      expect.arrayContaining([
        "/admin",
        "/api",
        "/en/auth",
        "/hi/auth",
        "/en/account",
        "/en/checkout",
      ]),
    );
  });
});
