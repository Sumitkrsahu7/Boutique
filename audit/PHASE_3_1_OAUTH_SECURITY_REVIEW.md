# Phase 3.1 OAuth & Authentication Security Review

**Date:** `2026-12-01`  
**Branch:** `feature/phase-3-ui-auth-demo`  
**Scope:** Independent code, cryptographic, session, and route-level security audit of customer OTP onboarding, admin TOTP/lockout flows, and Google OIDC / Facebook OAuth implementation.

---

## 1. Security Invariants Verified

### Capability Honesty & Fail-Closed Configuration
- [`getOAuthCapabilities()`](file:///d:/GovindUncle/src/backend/auth/oauth.ts) checks explicit opt-in flags (`ENABLE_GOOGLE_LOGIN === "true"`, `ENABLE_FACEBOOK_LOGIN === "true"`) plus non-empty server credentials (`GOOGLE_OAUTH_CLIENT_ID`/`SECRET`, `FACEBOOK_OAUTH_APP_ID`/`SECRET`).
- Both [`/api/v1/auth/oauth/google/start`](file:///d:/GovindUncle/src/app/api/v1/auth/oauth/google/start/route.ts) and [`/api/v1/auth/oauth/facebook/start`](file:///d:/GovindUncle/src/app/api/v1/auth/oauth/facebook/start/route.ts) fail closed with HTTP `503 OAUTH_UNCONFIGURED` when disabled, while UI buttons remain honestly disabled in [`CustomerOtpAuthClient.tsx`](file:///d:/GovindUncle/src/frontend/features/auth/CustomerOtpAuthClient.tsx) and [`CustomerAccountClient.tsx`](file:///d:/GovindUncle/src/frontend/features/account/CustomerAccountClient.tsx).
- Database layer checks `OBJECT_ID(N'dbo.UserExternalLogins', N'U')` in [`oauth.repository.ts`](file:///d:/GovindUncle/src/database/repositories/oauth.repository.ts) before querying, returning structured `OAUTH_SCHEMA_PENDING` (`503`) while migration `007` remains unexecuted.

### Protocol Security & Token Binding
- **Google OIDC:** Enforces PKCE (`S256` `code_challenge`), HMAC-signed transient state cookie (`__boutique_oauth_tx`, `httpOnly`, `sameSite=lax`, 10-minute TTL), RS256 JWKS verification, `iss` allowlist, `aud === clientId`, expiration validation, constant-time `nonce` match (`crypto.timingSafeEqual`), and strict `email_verified === true` enforcement ([`verifyGoogleIdToken`](file:///d:/GovindUncle/src/backend/auth/oauth.ts)).
- **Facebook OAuth:** Computes server-side `appsecret_proof` (`HMAC-SHA256(accessToken, appSecret)`) and handles missing/phone-only `email` cleanly without fabricating verification (`email: null, emailVerified: false`).
- **Open Redirect Prevention:** [`sanitizeOAuthNextPath()`](file:///d:/GovindUncle/src/backend/auth/oauth.ts) constrains redirects to `/en...` or `/hi...`, blocking protocol-relative `//`, `/admin`, and external origins.
- **Role & Privilege Isolation:** [`findOrLinkCustomerByOAuth`](file:///d:/GovindUncle/src/database/repositories/oauth.repository.ts) explicitly blocks `STAFF` email/subject cross-login with `STAFF_OAUTH_FORBIDDEN` (`403`) and refuses unverified emails from auto-linking onto existing passwordless/OTP customer accounts.
- **Last-Credential Protection:** [`unlinkCustomerExternalLogin`](file:///d:/GovindUncle/src/database/repositories/oauth.repository.ts) inside [`DELETE /api/v1/account/external-logins`](file:///d:/GovindUncle/src/app/api/v1/account/external-logins/route.ts) checks remaining active mobile/email/external methods and refuses unlink (`LAST_AUTH_METHOD`) if it would lock out the patron.

---

## 2. Phase 3.1 Defects Found & Remediated

| Finding ID | Severity | Defect Discovered | Remediation Applied | Verification Evidence |
|---|---|---|---|---|
| `P3.1-AUTH-01` | **HIGH** | [`verifyGoogleIdToken`](file:///d:/GovindUncle/src/backend/auth/oauth.ts) cached Google JWKS for 1 hour without refreshing on an unknown `kid`, which would cause transient login failures during Google key rotation. | Added cache-bust retry (`loadJwks(true)`) once when no cached JWK matches the incoming header `kid`. | [`phase3-auth-oauth-demo.test.ts`](file:///d:/GovindUncle/tests/unit/phase3-auth-oauth-demo.test.ts) (`loadRotatingJwks` assertion passes). |
| `P3.1-AUTH-02` | **HIGH** | [`POST /api/v1/auth/oauth/complete`](file:///d:/GovindUncle/src/app/api/v1/auth/oauth/complete/route.ts) invoked `findOrLinkCustomerByOAuth` without `requireNewUser: true`, allowing an unexpired `oauth_complete` token to be replayed cleanly to mint sessions for an already-created account. | Enforced `requireNewUser: true` in `POST /api/v1/auth/oauth/complete`, returning HTTP `409 ONBOARDING_ALREADY_COMPLETED` without creating a session on replay. | [`phase3-1-oauth-route-guards.test.ts`](file:///d:/GovindUncle/tests/unit/phase3-1-oauth-route-guards.test.ts) (mocked route test asserts `409` + zero `createSession` calls). |
| `P3.1-AUTH-03` | **MEDIUM** | Google & Facebook callbacks in `mode === "LINK"` trusted `tx.linkUserId` inside the signed tx cookie without re-verifying the current active browser customer session at callback time. | Added active session verification (`getCustomerSession()?.userId === tx.linkUserId`) inside [`google/callback/route.ts`](file:///d:/GovindUncle/src/app/api/v1/auth/oauth/google/callback/route.ts) and [`facebook/callback/route.ts`](file:///d:/GovindUncle/src/app/api/v1/auth/oauth/facebook/callback/route.ts), failing closed with `oauth_error=INVALID_STATE`. | [`phase3-1-oauth-route-guards.test.ts`](file:///d:/GovindUncle/tests/unit/phase3-1-oauth-route-guards.test.ts) (`INVALID_STATE` redirect, `linkExternalLoginForCustomer` not called). |

---

## 3. Customer OTP & Admin Lockout Controls Verified

- **Single-OTP Registration:** Verified live in headless Chromium ([`storefront.spec.ts`](file:///d:/GovindUncle/tests/e2e/storefront.spec.ts)) and SQL integration ([`phase3-workflows.test.ts`](file:///d:/GovindUncle/tests/integration/phase3-workflows.test.ts)): `LOGIN_OTP` for a new user returns `409 CONSENT_REQUIRED` + single-use `onboardingToken`, allowing profile/consent completion without issuing a second OTP challenge, while rejecting replay (`ONBOARDING_ALREADY_COMPLETED`) and isolating unverified `extraEmail` in `CustomerProfiles.Notes`.
- **Admin Lockout Ordering & MFA Step-Up:** Verified `LockedUntilUtc` check precedes password comparison/attempt increment (`423 ACCOUNT_LOCKED`), and `PUT /api/admin/auth/mfa` rotates the admin session cookie cleanly.
