# Phase 3 Authentication, OTP, OAuth & RBAC Test Report

**Date:** `2026-12-01`  
**Verified Against:** Isolated SQL Server `BoutiqueStudioDB_Test` + Vitest Unit & Security Suites (`Mocked OAuth HTTP / Ephemeral RSA JWKS`)

---

## 1. Customer OTP Double-Prompt Elimination & Conflict Protections

### Implemented Behavior
1. **Single-OTP Registration Flow:**
   - When an unregistered patron verifies a 6-digit `LOGIN_OTP` code on `/api/v1/auth/otp/verify`, `verifyOtpChallenge()` validates and consumes the OTP challenge once, and `findOrCreateCustomerAccount()` throws `CONSENT_REQUIRED` when DPDP consent was not supplied.
   - Instead of forcing the patron back to `REQUEST` to enter a second OTP, the backend returns HTTP `409 CONSENT_REQUIRED` with a short-lived (`10` minute), HMAC-SHA256-signed `onboardingToken` (`signOtpOnboardingToken()` in `src/backend/auth/onboarding.ts`) bound to `{ typ: "otp_onboarding", channel, identifier, preferredLocale }`.
   - `CustomerOtpAuthClient.tsx` keeps the patron in onboarding completion mode without re-prompting for OTP, collecting `Full Name`, optional contact `Email`, and mandatory DPDP Privacy Policy consent before submitting `{ action: "COMPLETE_ONBOARDING", onboardingToken, ... }`.
2. **Single-Use Replay & Account Takeover Prevention:**
   - Completing onboarding calls `findOrCreateCustomerAccount(..., requireNewUser: true)` inside a `SERIALIZABLE` transaction; if an account already exists for that identifier, `ONBOARDING_ALREADY_COMPLETED` (`409`) rejects any replay attempt.
   - Optional `extraEmail` supplied on `MOBILE` registration is never written unverified into `dbo.Users.Email` (preventing `UX_Users_Email` squatting or pre-takeover) and is preserved safely in `dbo.CustomerProfiles.Notes`.
3. **Staff Email Conflict Guard:**
   - Email OTP registration checks `dbo.Users WHERE Email = @Identifier` inside the transaction and throws `EMAIL_ACCOUNT_CONFLICT` (`409`) before attempting insert if a `STAFF` user or existing record holds the email, preventing SQL `2627` crashes or cross-linking staff credentials.

---

## 2. Admin Authentication Hardening & MFA Step-Up Rotation

1. **Lockout Check Order Fix (`authenticateStaffLogin` in `src/database/repositories/auth.repository.ts`):**
   - Constant-time `verifyPasswordScryptAsync()` runs first, followed by account existence/status validation (`401`), then **lockout verification (`LockedUntilUtc > now` -> `423 ACCOUNT_LOCKED`) BEFORE checking `!validPw` or calling `recordFailedStaffAttempt()`**.
   - Locked staff accounts return `423` for both wrong and valid passwords without resetting or extending `FailedLoginAttempts`.
2. **MFA Enrollment / Secret Rotation:**
   - `PUT /api/admin/auth/mfa` now invokes `rotateCurrentSessionToken("ADMIN", auth.session.sessionId)` immediately after elevating `MfaVerified = 1`, invalidating any pre-MFA session token.
   - `AdminPortalClient.tsx` now captures `currentPassword` and `currentTotpCode` when rotating an active TOTP secret so requests satisfy `POST /api/admin/auth/mfa` re-authentication rules.

---

## 3. Google OIDC & Facebook OAuth Test Matrix (`Mocked HTTP & Synthetic RSA JWKS`)

All external provider exchanges and ID-token verifications run through unit tests in `tests/unit/phase3-auth-oauth-demo.test.ts` without live network calls:
- **Capability Honesty:** `getOAuthCapabilities()` and `GET /api/v1/auth/oauth/capabilities` return `{ enabled: false, configured: false }` when credentials or `ENABLE_*_LOGIN` flags are absent, returning HTTP `503 OAUTH_UNCONFIGURED` if `/start` routes are invoked unconfigured.
- **PKCE & CSRF State:** Verified S256 `code_challenge` generation, HMAC-signed transient cookie validation (`verifyOAuthTxToken`), provider mismatch rejection, and `sanitizeOAuthNextPath()` rejection of `/admin/*` and `//evil` redirects.
- **Google OIDC ID-Token Validation:** Generated ephemeral 2048-bit RSA keypair + JWK set to verify RS256 signatures, `iss`, `aud`, `exp`, constant-time `nonce` check, and `email_verified === true` enforcement (`verifyGoogleIdToken`).
- **Facebook Code Flow & Missing Email Handling:** Verified HMAC-SHA256 `appsecret_proof` computation and mocked `/me` responses with missing `email` (`email: null, emailVerified: false`), routing cleanly to optional contact-email + DPDP consent completion (`oauth_complete` token) rather than failing or fabricating a verified email.

---

## 4. Test Execution Evidence

| Suite | Command | Scope & Result | Notes |
|---|---|---|---|
| **Unit Auth/OAuth/Demo** | `npm run test:unit` | **48 / 48 PASS** (`6` files) | Includes `phase3-auth-oauth-demo.test.ts` (`9/9`) with mocked OAuth fetch & synthetic RSA JWKS. |
| **Security Controls** | `npm run test:security` | **19 / 19 PASS** (`1` file) | Env production guards, transport checks, CSP/proxy rules. |
| **SQL Integration** | `npm run test:integration` (`DB_NAME=BoutiqueStudioDB_Test`) | **28 / 28 PASS** (`4` files) | Includes `phase3-workflows.test.ts` (`3/3`): single-OTP onboarding + replay block + `Notes` storage, `STAFF` email collision + `423 ACCOUNT_LOCKED` before attempt increment, and `DESIGNER` null `FilteredRevenue` KPI check. |
| **Live Server API Probe** | `next start -p 3199` (`ALLOW_DEV_OTP_CONSOLE=false`) | **200 OK** on `/api/v1/auth/oauth/capabilities` & `/api/health` | Initial probe with `.env.local`'s `ALLOW_DEV_OTP_CONSOLE=true` confirmed `getEnv()` enforces fail-closed security (`500`) in production mode when dev OTP logging is enabled. |
