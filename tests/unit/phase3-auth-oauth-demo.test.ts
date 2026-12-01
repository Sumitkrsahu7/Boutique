import crypto from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearEnvCacheForTest } from "@/backend/config/env";
import {
  buildFacebookAuthUrl,
  buildGoogleAuthUrl,
  computeFacebookAppSecretProof,
  exchangeFacebookCodeForIdentity,
  exchangeGoogleCodeForIdentity,
  generatePkcePair,
  getOAuthCapabilities,
  sanitizeOAuthNextPath,
  signOAuthCompletionToken,
  signOAuthTxToken,
  verifyGoogleIdToken,
  verifyOAuthCompletionToken,
  verifyOAuthTxToken,
  type GoogleJwk,
} from "@/backend/auth/oauth";
import { signOtpOnboardingToken, verifyOtpOnboardingToken } from "@/backend/auth/onboarding";
import { getIntegrationsHealth } from "@/backend/integrations/status";
import {
  DEMO_CLEANUP_STEPS,
  parseDemoManifest,
  runDemoCli,
  validateDemoSafetyGate,
} from "@/database/scripts/demo-seed";
import {
  formatAppointmentStatus,
  formatOrderChannel,
  formatOrderStatus,
  formatPaymentStatus,
  formatQuoteItemType,
  formatQuoteStatus,
  formatServiceGroup,
  formatStudioStatus,
} from "@/frontend/lib/labels";

afterEach(() => {
  vi.unstubAllEnvs();
  clearEnvCacheForTest();
});

function createSignedJwt(
  payload: Record<string, unknown>,
  privateKey: crypto.KeyObject,
  kid = "test-kid-1",
): string {
  const headerB64 = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT", kid }), "utf8").toString(
    "base64url",
  );
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signature = crypto.sign(
    "RSA-SHA256",
    Buffer.from(`${headerB64}.${payloadB64}`, "ascii"),
    privateKey,
  );
  return `${headerB64}.${payloadB64}.${signature.toString("base64url")}`;
}

describe("Phase 3 Customer OTP Single-Step Onboarding Tokens", () => {
  it("issues and validates HMAC-signed onboarding token without double OTP", () => {
    const token = signOtpOnboardingToken({
      channel: "MOBILE",
      identifier: "+919876543210",
      preferredLocale: "hi",
      nowMs: 1_700_000_000_000,
    });

    const verified = verifyOtpOnboardingToken(token, 1_700_000_060_000);
    expect(verified).toMatchObject({
      typ: "otp_onboarding",
      channel: "MOBILE",
      identifier: "+919876543210",
      preferredLocale: "hi",
    });
  });

  it("rejects tampered, malformed, or expired onboarding tokens", () => {
    const token = signOtpOnboardingToken({
      channel: "EMAIL",
      identifier: "client@example.com",
      nowMs: 1_700_000_000_000,
    });

    expect(verifyOtpOnboardingToken(`${token}x`, 1_700_000_010_000)).toBeNull();
    expect(verifyOtpOnboardingToken("not-a-valid-token", 1_700_000_010_000)).toBeNull();
    // Expired past 10 minutes
    expect(verifyOtpOnboardingToken(token, 1_700_000_700_000)).toBeNull();
  });
});

describe("Phase 3 Google OIDC & Facebook OAuth Controls", () => {
  it("keeps social providers disabled honestly unless credentials and flags are present", () => {
    vi.stubEnv("ENABLE_GOOGLE_LOGIN", "false");
    vi.stubEnv("ENABLE_FACEBOOK_LOGIN", "false");
    clearEnvCacheForTest();

    expect(getOAuthCapabilities()).toEqual({
      google: { enabled: false, configured: false },
      facebook: { enabled: false, configured: false },
    });

    // Flag enabled without credentials must still report disabled
    vi.stubEnv("ENABLE_GOOGLE_LOGIN", "true");
    clearEnvCacheForTest();
    expect(getOAuthCapabilities().google.enabled).toBe(false);

    // Flag + ID + secret enables provider honestly
    vi.stubEnv("GOOGLE_OAUTH_CLIENT_ID", "test-client-id");
    vi.stubEnv("GOOGLE_OAUTH_CLIENT_SECRET", "test-client-secret");
    clearEnvCacheForTest();
    expect(getOAuthCapabilities().google).toEqual({ enabled: true, configured: true });

    const health = getIntegrationsHealth();
    const gHealth = health.find((h) => h.key === "google_oauth");
    const fbHealth = health.find((h) => h.key === "facebook_oauth");
    expect(gHealth?.ready).toBe(true);
    expect(fbHealth?.ready).toBe(false);
    expect(fbHealth?.status).toBe("CONFIGURATION_MISSING");
  });

  it("generates PKCE S256 challenge and safe authorization URLs without leaking admin redirect targets", () => {
    const { codeVerifier, codeChallenge } = generatePkcePair();
    expect(codeVerifier.length).toBeGreaterThanOrEqual(43);
    expect(codeChallenge).not.toBe(codeVerifier);

    const gUrl = new URL(
      buildGoogleAuthUrl({
        clientId: "gid-123",
        redirectUri: "http://localhost:3000/api/v1/auth/oauth/google/callback",
        state: "state-abc",
        nonce: "nonce-xyz",
        codeChallenge,
        locale: "hi",
      }),
    );
    expect(gUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(gUrl.searchParams.get("nonce")).toBe("nonce-xyz");
    expect(gUrl.searchParams.get("scope")).toBe("openid email profile");

    const fbUrl = new URL(
      buildFacebookAuthUrl({
        appId: "fb-456",
        redirectUri: "http://localhost:3000/api/v1/auth/oauth/facebook/callback",
        state: "state-fb",
      }),
    );
    expect(fbUrl.searchParams.get("scope")).toBe("email,public_profile");

    expect(sanitizeOAuthNextPath("/en/checkout", "en")).toBe("/en/checkout");
    expect(sanitizeOAuthNextPath("//evil.example/steal", "en")).toBe("/en/account");
    expect(sanitizeOAuthNextPath("/admin/finance", "hi")).toBe("/hi/account");
  });

  it("verifies Google OIDC RS256 ID tokens against JWKS and rejects bad nonce, aud, or unverified email", async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    const jwk: GoogleJwk = {
      ...(publicKey.export({ format: "jwk" }) as GoogleJwk),
      kid: "test-kid-1",
      alg: "RS256",
      use: "sig",
    };
    const loadJwks = async () => [jwk];
    const nowSec = 1_700_000_000;

    const validJwt = createSignedJwt(
      {
        iss: "https://accounts.google.com",
        aud: "google-client-1",
        sub: "google-sub-999",
        nonce: "nonce-match",
        email: "Patron@Example.com",
        email_verified: true,
        name: "Meera Kapoor",
        exp: nowSec + 300,
      },
      privateKey,
    );

    const verified = await verifyGoogleIdToken({
      idToken: validJwt,
      expectedNonce: "nonce-match",
      clientId: "google-client-1",
      nowSeconds: nowSec,
      loadJwks,
    });
    expect(verified).toEqual({
      subject: "google-sub-999",
      email: "patron@example.com",
      emailVerified: true,
      fullName: "Meera Kapoor",
    });

    await expect(
      verifyGoogleIdToken({
        idToken: validJwt,
        expectedNonce: "wrong-nonce",
        clientId: "google-client-1",
        nowSeconds: nowSec,
        loadJwks,
      }),
    ).rejects.toThrow(/nonce mismatch/i);

    await expect(
      verifyGoogleIdToken({
        idToken: validJwt,
        expectedNonce: "nonce-match",
        clientId: "different-aud",
        nowSeconds: nowSec,
        loadJwks,
      }),
    ).rejects.toThrow(/audience mismatch/i);

    const unverifiedJwt = createSignedJwt(
      {
        iss: "https://accounts.google.com",
        aud: "google-client-1",
        sub: "google-sub-888",
        nonce: "nonce-match",
        email: "unverified@example.com",
        email_verified: false,
        exp: nowSec + 300,
      },
      privateKey,
    );

    await expect(
      verifyGoogleIdToken({
        idToken: unverifiedJwt,
        expectedNonce: "nonce-match",
        clientId: "google-client-1",
        nowSeconds: nowSec,
        loadJwks,
      }),
    ).rejects.toThrow(/verified email/i);

    // Validates JWKS key rotation recovery (forces refresh on unknown kid)
    const { publicKey: rotPub, privateKey: rotPriv } = crypto.generateKeyPairSync("rsa", {
      modulusLength: 2048,
    });
    const rotatedJwk: GoogleJwk = {
      ...(rotPub.export({ format: "jwk" }) as GoogleJwk),
      kid: "rotated-kid-2",
      alg: "RS256",
      use: "sig",
    };
    const rotatedJwt = createSignedJwt(
      {
        iss: "https://accounts.google.com",
        aud: "google-client-1",
        sub: "google-sub-rotated",
        nonce: "nonce-match",
        email: "rotated@example.com",
        email_verified: true,
        exp: nowSec + 300,
      },
      rotPriv,
      "rotated-kid-2",
    );
    const loadRotatingJwks = vi.fn(async (forceRefresh?: boolean) =>
      forceRefresh ? [rotatedJwk] : [jwk],
    );
    const rotVerified = await verifyGoogleIdToken({
      idToken: rotatedJwt,
      expectedNonce: "nonce-match",
      clientId: "google-client-1",
      nowSeconds: nowSec,
      loadJwks: loadRotatingJwks,
    });
    expect(rotVerified.email).toBe("rotated@example.com");
    expect(loadRotatingJwks).toHaveBeenNthCalledWith(1, false);
    expect(loadRotatingJwks).toHaveBeenNthCalledWith(2, true);
  });

  it("exchanges Google and Facebook authorization codes using mocked provider HTTP calls and handles missing Facebook email", async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    const jwk: GoogleJwk = {
      ...(publicKey.export({ format: "jwk" }) as GoogleJwk),
      kid: "test-kid-1",
      alg: "RS256",
      use: "sig",
    };
    const nowSec = Math.floor(Date.now() / 1000);
    const idToken = createSignedJwt(
      {
        iss: "accounts.google.com",
        aud: "cid-1",
        sub: "g-user-1",
        nonce: "n-1",
        email: "riya@example.com",
        email_verified: true,
        name: "Riya",
        exp: nowSec + 600,
      },
      privateKey,
    );

    const mockGoogleFetch = (async () =>
      new Response(JSON.stringify({ id_token: idToken }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })) as unknown as typeof fetch;

    const gIdentity = await exchangeGoogleCodeForIdentity({
      code: "auth-code-1",
      codeVerifier: "verifier-1",
      expectedNonce: "n-1",
      clientId: "cid-1",
      clientSecret: "sec-1",
      redirectUri: "http://localhost:3000/callback",
      fetchImpl: mockGoogleFetch,
      loadJwks: async () => [jwk],
    });
    expect(gIdentity.subject).toBe("g-user-1");

    const mockFbFetch = (async (input: string | URL | Request) => {
      const urlStr = String(input);
      if (urlStr.includes("/oauth/access_token")) {
        return new Response(JSON.stringify({ access_token: "fb-access-tok" }), { status: 200 });
      }
      expect(urlStr).toContain(
        `appsecret_proof=${computeFacebookAppSecretProof("fb-access-tok", "fb-secret")}`,
      );
      return new Response(JSON.stringify({ id: "fb-900", name: "Phone Only User" }), {
        status: 200,
      });
    }) as unknown as typeof fetch;

    const fbIdentity = await exchangeFacebookCodeForIdentity({
      code: "fb-code",
      appId: "fb-app",
      appSecret: "fb-secret",
      redirectUri: "http://localhost:3000/fb-callback",
      fetchImpl: mockFbFetch,
    });
    expect(fbIdentity).toEqual({
      subject: "fb-900",
      email: null,
      emailVerified: false,
      fullName: "Phone Only User",
    });
  });

  it("validates signed transient OAuth tx tokens and post-OAuth completion tokens", () => {
    const txToken = signOAuthTxToken(
      {
        provider: "GOOGLE",
        state: "state-1234",
        nonce: "nonce-1234",
        codeVerifier: "verifier-1234",
        mode: "SIGN_IN",
        locale: "en",
        nextPath: "/en/account",
      },
      1_700_000_000_000,
    );
    expect(verifyOAuthTxToken(txToken, "GOOGLE", "state-1234", 1_700_000_010_000)?.nonce).toBe(
      "nonce-1234",
    );
    expect(verifyOAuthTxToken(txToken, "FACEBOOK", "state-1234", 1_700_000_010_000)).toBeNull();
    expect(verifyOAuthTxToken(txToken, "GOOGLE", "wrong-state", 1_700_000_010_000)).toBeNull();

    const comp = signOAuthCompletionToken(
      {
        provider: "FACEBOOK",
        providerSubject: "fb-sub-1",
        providerEmail: null,
        providerEmailVerified: false,
        fullName: "Neha",
        requiresEmailInput: true,
        locale: "hi",
        nextPath: "/hi/account",
      },
      1_700_000_000_000,
    );
    expect(verifyOAuthCompletionToken(comp, 1_700_000_020_000)?.requiresEmailInput).toBe(true);
    expect(verifyOAuthCompletionToken(`${comp}bad`, 1_700_000_020_000)).toBeNull();
  });
});

describe("Phase 3 Demo Data CLI Safety Gates & Localization Helpers", () => {
  it("refuses unsafe production, missing flag, remote host, and protected database targets", async () => {
    expect(() =>
      validateDemoSafetyGate({
        nodeEnv: "production",
        enableDemoData: "true",
        dbServer: "localhost",
        dbName: "BoutiqueStudioDB_Test",
        migrationDbUser: "sa",
        migrationDbPassword: "Secret!",
      }),
    ).toThrow(/NODE_ENV=production/i);

    expect(() =>
      validateDemoSafetyGate({
        nodeEnv: "development",
        enableDemoData: "false",
        dbServer: "localhost",
        dbName: "BoutiqueStudioDB_Test",
        migrationDbUser: "sa",
        migrationDbPassword: "Secret!",
      }),
    ).toThrow(/ENABLE_DEMO_DATA=true/i);

    expect(() =>
      validateDemoSafetyGate({
        nodeEnv: "development",
        enableDemoData: "true",
        dbServer: "db83994.public.databaseasp.com",
        dbName: "BoutiqueStudioDB_Test",
        migrationDbUser: "sa",
        migrationDbPassword: "Secret!",
      }),
    ).toThrow(/non-local host/i);

    expect(() =>
      validateDemoSafetyGate({
        nodeEnv: "development",
        enableDemoData: "true",
        dbServer: "localhost",
        dbName: "db83994",
        migrationDbUser: "sa",
        migrationDbPassword: "Secret!",
      }),
    ).toThrow(/protected database/i);

    expect(() =>
      validateDemoSafetyGate({
        nodeEnv: "development",
        enableDemoData: "true",
        dbServer: "localhost",
        dbName: "BoutiqueStudioDB",
        migrationDbUser: "sa",
        migrationDbPassword: "Secret!",
      }),
    ).toThrow(/BoutiqueStudioDB/i);

    expect(() =>
      validateDemoSafetyGate({
        nodeEnv: "development",
        enableDemoData: "true",
        dbServer: "localhost",
        dbName: "BoutiqueStudioDB_Test",
        migrationDbUser: "boutique_app",
        migrationDbPassword: "Secret!",
      }),
    ).toThrow(/boutique_app/i);

    // Valid isolated test DB dry-run succeeds without touching any DB
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("ENABLE_DEMO_DATA", "true");
    vi.stubEnv("DB_SERVER", "localhost");
    vi.stubEnv("MIGRATION_DB_SERVER", "localhost");
    vi.stubEnv("DB_NAME", "BoutiqueStudioDB_Test");
    vi.stubEnv("MIGRATION_DB_USER", "sa");
    vi.stubEnv("MIGRATION_DB_PASSWORD", "test-pass");

    await expect(runDemoCli(["up", "--dry-run"])).resolves.toBeUndefined();

    // Reverse FK cleanup puts child payment/order/measurement/slot tables before Users
    const tables = DEMO_CLEANUP_STEPS.map((s) => s.table);
    expect(tables.indexOf("dbo.PaymentReconciliations")).toBeLessThan(tables.indexOf("dbo.Orders"));
    expect(tables.indexOf("dbo.Orders")).toBeLessThan(tables.indexOf("dbo.Users"));
    expect(tables).toContain("dbo.AvailabilitySlots");
    expect(tables).toContain("dbo.MeasurementConfirmations");
    expect(tables).not.toContain("dbo.AppointmentSlots");

    // Corrupted or schema-invalid manifest rejects cleanly before touching DB
    expect(() => parseDemoManifest("{bad-json")).toThrow(/DEMO_MANIFEST_CORRUPT/);
    expect(() => parseDemoManifest(JSON.stringify({ version: "1.0" }))).toThrow(
      /DEMO_MANIFEST_CORRUPT/,
    );
  });

  it("formats customer-facing status labels cleanly in English and Hindi", () => {
    expect(formatOrderStatus("STITCHING_IN_PROGRESS", "hi")).toBe("सिलाई प्रगति पर");
    expect(formatOrderChannel("CUSTOM_DESIGN", "hi")).toBe("कस्टम कॉउचर");
    expect(formatStudioStatus("QUOTED", "en")).toBe("Quotation Sent");
    expect(formatQuoteStatus("REVISION_REQUESTED", "hi")).toBe("संशोधन अनुरोधित");
    expect(formatQuoteItemType("EMBROIDERY", "hi")).toBe("हस्त कढ़ाई");
    expect(formatAppointmentStatus("CONFIRMED", "hi")).toBe("पुष्ट");
    expect(formatServiceGroup("TAILORING", "hi")).toBe("कस्टम टेलरिंग");
    expect(formatPaymentStatus("CAPTURED", "en")).toBe("Paid / Captured");
  });
});
