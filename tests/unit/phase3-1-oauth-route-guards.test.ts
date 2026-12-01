import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  findOrLinkCustomerByOAuth: vi.fn(),
  linkExternalLoginForCustomer: vi.fn(),
  createSession: vi.fn(),
  setSessionCookie: vi.fn(),
  getCustomerSession: vi.fn(),
  consumeOAuthTxCookie: vi.fn(),
  exchangeGoogleCodeForIdentity: vi.fn(),
  getOAuthCapabilities: vi.fn(),
}));

vi.mock("@/backend/auth/guards", async () => {
  const actual =
    await vi.importActual<typeof import("@/backend/auth/guards")>("@/backend/auth/guards");
  return {
    ...actual,
    enforceSharedRateLimit: vi.fn(async () => true),
    recordAuditLog: vi.fn(async () => undefined),
  };
});

vi.mock("@/backend/auth/session", async () => {
  const actual =
    await vi.importActual<typeof import("@/backend/auth/session")>("@/backend/auth/session");
  return {
    ...actual,
    createSession: mocks.createSession,
    setSessionCookie: mocks.setSessionCookie,
    getCustomerSession: mocks.getCustomerSession,
  };
});

vi.mock("@/database/repositories/oauth.repository", () => ({
  findOrLinkCustomerByOAuth: mocks.findOrLinkCustomerByOAuth,
  linkExternalLoginForCustomer: mocks.linkExternalLoginForCustomer,
}));

vi.mock("@/backend/auth/oauth", async () => {
  const actual =
    await vi.importActual<typeof import("@/backend/auth/oauth")>("@/backend/auth/oauth");
  return {
    ...actual,
    consumeOAuthTxCookie: mocks.consumeOAuthTxCookie,
    exchangeGoogleCodeForIdentity: mocks.exchangeGoogleCodeForIdentity,
    getOAuthCapabilities: mocks.getOAuthCapabilities,
  };
});

import { signOAuthCompletionToken } from "@/backend/auth/oauth";
import { POST as completePost } from "@/app/api/v1/auth/oauth/complete/route";
import { GET as googleCallbackGet } from "@/app/api/v1/auth/oauth/google/callback/route";

describe("Phase 3.1 OAuth Route Security Guards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("SESSION_SECRET", "unit-test-secret-phase-3-1-oauth-routes-0123456789");
    vi.stubEnv("GOOGLE_OAUTH_CLIENT_ID", "google-cid");
    vi.stubEnv("GOOGLE_OAUTH_CLIENT_SECRET", "google-csec");
  });

  it("enforces requireNewUser=true and rejects OAuth onboarding token replay with 409", async () => {
    const token = signOAuthCompletionToken({
      provider: "GOOGLE",
      providerSubject: "google-sub-replay",
      providerEmail: "patron@example.com",
      providerEmailVerified: true,
      fullName: "Patron",
      requiresEmailInput: false,
      locale: "en",
      nextPath: "/en/account",
    });

    mocks.findOrLinkCustomerByOAuth.mockResolvedValueOnce({
      ok: false,
      code: "ONBOARDING_ALREADY_COMPLETED",
      message: "This account has already finished onboarding. Please sign in normally.",
    });

    const req = new NextRequest("http://localhost:3105/api/v1/auth/oauth/complete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token,
        fullName: "Patron Replay",
        consentAccepted: true,
      }),
    });

    const res = await completePost(req);
    const json = await res.json();

    expect(res.status).toBe(409);
    expect(json.ok).toBe(false);
    expect(json.error.code).toBe("ONBOARDING_ALREADY_COMPLETED");
    expect(mocks.findOrLinkCustomerByOAuth).toHaveBeenCalledWith(
      expect.objectContaining({ requireNewUser: true }),
    );
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("rejects Google LINK callback when active customer session mismatches tx.linkUserId", async () => {
    mocks.consumeOAuthTxCookie.mockResolvedValueOnce({
      provider: "GOOGLE",
      state: "state-1",
      nonce: "nonce-1",
      codeVerifier: "verifier-1",
      mode: "LINK",
      linkUserId: 101,
      locale: "en",
      nextPath: "/en/account",
    });
    mocks.getOAuthCapabilities.mockReturnValueOnce({
      google: { enabled: true },
      facebook: { enabled: false },
    });
    mocks.exchangeGoogleCodeForIdentity.mockResolvedValueOnce({
      subject: "google-sub-victim",
      email: "victim@example.com",
      emailVerified: true,
      fullName: "Victim",
    });
    // Attacker / mismatched browser customer session (userId 999 instead of 101)
    mocks.getCustomerSession.mockResolvedValueOnce({
      userId: 999,
      userType: "CUSTOMER",
      roles: ["CUSTOMER"],
      permissions: [],
    });

    const req = new NextRequest(
      "http://localhost:3105/api/v1/auth/oauth/google/callback?state=state-1&code=code-1",
    );
    const res = await googleCallbackGet(req);

    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toContain("/en/auth/login?oauth_error=INVALID_STATE");
    expect(mocks.linkExternalLoginForCustomer).not.toHaveBeenCalled();
  });
});
