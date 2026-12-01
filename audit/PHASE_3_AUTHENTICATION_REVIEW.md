# PHASE 3D — AUTHENTICATION, REGISTRATION, MFA & SOCIAL OAUTH ARCHITECTURE REVIEW

**Branch:** `feature/phase-3-ui-auth-demo` (based on `origin/main` `a3106f6`)
**Inspection Mode:** Strictly read-only audit of all authentication routes (`src/app/api/v1/auth/**`, `src/app/api/admin/auth/**`), UI components (`CustomerOtpAuthClient.tsx`, `AdminLoginClient.tsx`, `StaffSecuritySection.tsx`, `CustomerAccountClient.tsx`), auth core (`src/backend/auth/{crypto,guards,session}.ts`, `auth.repository.ts`, `src/shared/schemas/auth.ts`), `src/proxy.ts`, `src/backend/config/env.ts`, `.env.example`, and DB schema `001`–`006`.

---

## 1. Current Authentication & Session Inventory

### Customer Storefront Auth
- **Mechanism:** Strictly passwordless OTP (`MOBILE` or `EMAIL`) — `POST /api/v1/auth/otp/request` (`src/app/api/v1/auth/otp/request/route.ts:7-74`) + `POST /api/v1/auth/otp/verify` (`src/app/api/v1/auth/otp/verify/route.ts:16-118`).
- **Rate Limits & OTP Security (`auth.repository.ts:13-126`, `crypto.ts:32-49`):**
  - SQL-backed sliding window (`dbo.usp_ConsumeRateLimit`): `12/300s` per IP and `5/300s` per identifier on `request`; `20/300s` per IP and `10/300s` per identifier on `verify`.
  - `60s` resend cooldown (`ResendCooldownUntilUtc`), `5-minute` expiry, max `5` attempts, 6-digit CSPRNG OTP stored hashed via `HMAC-SHA256` (`OTP_HMAC_SECRET`), constant-time equality verification.
  - **Delivery Status (`src/backend/integrations/notifications.ts:7-38`):** Only `DEV_CONSOLE` is active in development (blocked in production by `env.ts:87-89`). External `MSG91`/`TWILIO` SMS and `SMTP`/`RESEND` email HTTP adapters return `{ delivered: false, mode: "NOT_IMPLEMENTED" }` / `"UNCONFIGURED"`.
- **Sessions, Cookies & Customer/Admin Separation (`src/backend/auth/session.ts:6-287`, `src/proxy.ts:37-176`):**
  - 32-byte `base64url` opaque tokens hashed (`SHA-256`) in `dbo.Sessions.TokenHash` (`CUSTOMER` TTL: `14d`; `ADMIN` TTL: `12h`; max `5` active concurrent sessions per `(UserId, SessionScope)`).
  - Cookie flags: `httpOnly: true`, `sameSite: "lax"`, `secure: isProd`, `path: "/"`, `__Host-` prefix in production (`__Host-boutique_cust_sid` vs `__Host-boutique_admin_sid`).
  - Cross-site mutation defense (`proxy.ts:37-77`): verifies `sec-fetch-site`, `origin`, and `referer` on `/api/**` mutations (`403 CSRF_ORIGIN_MISMATCH`).
  - **Unused Env Variable:** `SESSION_SIGNING_SECRET` is enforced in `env.ts:24-26,64,67` and `.env.example:51` even though `session.ts` uses DB-hashed opaque tokens (can remain required or power signed short-lived OAuth/onboarding tokens cleanly).
  - **Housekeeping Gap:** No background job prunes expired `dbo.Sessions` or `dbo.AuthChallenges` (`run-jobs.ts` runs only reservation/payment maintenance).

### Confirmed Customer & Admin Auth Bugs / Friction Discovered
1. **Double-OTP Registration Friction (`CustomerOtpAuthClient.tsx:179-189`, `auth.repository.ts:64-219`):**
   `verifyOtpChallenge` marks `AuthChallenges.ConsumedAtUtc` *before* `findOrCreateCustomerAccount` checks whether the user exists (`CONSENT_REQUIRED`). If a brand-new user enters their OTP on the `Sign In` tab, the OTP is consumed, `CONSENT_REQUIRED` fails the request, the UI switches to `REGISTER_OTP` and resets to step 1, forcing the user to wait/enter a **second** OTP!
2. **Optional Secondary Email Silently Discarded (`CustomerOtpAuthClient.tsx:172,468-504` vs `auth.repository.ts:181-183`):**
   The registration UI explicitly collects optional `extraEmail` during `MOBILE` signup and submits it to `/api/v1/auth/otp/verify`, yet `findOrCreateCustomerAccount` executes `const email = params.channel === "EMAIL" ? normalized : null` — silently discarding `params.email`.
3. **Staff Email Collision Error (`001_initial_schema.sql:44`, `auth.repository.ts:139-219`):**
   `UX_Users_Email` is unique globally across `CUSTOMER` and `STAFF`, while `findOrCreateCustomerAccount` filters `UserType = 'CUSTOMER'`. Registering as a customer with an existing staff email causes a SQL unique violation returning generic `400 AUTH_FAILED`.
4. **Resend OTP Lacks `catch` (`CustomerOtpAuthClient.tsx:387-391`):** Network errors on Resend produce unhandled rejections.
5. **Admin Lockout Check Order Reveals Password Correctness (`auth.repository.ts:280-297`):**
   `!validPw` is evaluated *before* `LockedUntilUtc > now`. During an active 15-minute lockout, a wrong password returns `401 INVALID_CREDENTIALS` (extending lockout), whereas the correct password returns `423 ACCOUNT_LOCKED`. Lockout check must run *before* incrementing or rejecting on mismatch cleanly without leaking credential validity.
6. **MFA Step-Up Lacks Session Rotation (`src/app/api/admin/auth/mfa/route.ts:198-204`):** Upgrading `MfaVerified = 1` does not call `rotateCurrentSessionToken`.
7. **Broken TOTP Rotation UI (`AdminPortalClient.tsx:526-537,862`):** Calls `POST /api/admin/auth/mfa` with an empty body when `mfaEnabled` is true, always triggering `403 REAUTH_REQUIRED` because the API mandates `{ currentPassword, currentTotpCode }`.

---

## 2. Login & Registration UX Audit (Sections 6.1 & 6.5)

| Requirement | Current Storefront UX | Current Admin UX | Recommended Improvement |
| :--- | :--- | :--- | :--- |
| **Email/Password + Unified Flow** | Passwordless OTP only, split confusingly into `Sign In` vs `Register` tabs causing `CONSENT_REQUIRED` failures. | Email + Password + hidden post-submit TOTP field (forces an initial failed submit consuming a rate-limit token). | Unify customer OTP entry (auto-detect existing vs new customer **without** consuming OTP twice) + add customer optional Email/Password sign-in *only* if desired, or keep clean passwordless OTP + Google OIDC. On `/admin/login`, add optional `"I have an authenticator code"` toggle. |
| **Show / Hide Password** | N/A | Missing on `AdminLoginClient.tsx:132-146` and `StaffSecuritySection.tsx:155-232,334-341`. | Add accessible eye toggle button (`aria-pressed`, `aria-label="Show password"`) everywhere password inputs exist. |
| **Password Strength & Confirm** | N/A | Missing on `StaffSecuritySection.tsx` (plus client validates `min 8` on login vs `min 12` on create/reset). | Add real-time strength checklist (12+ chars, upper/lower/digit/symbol) & confirm-password match before submit. |
| **Forgot Password / Account Recovery** | Unused `ACCOUNT_RECOVERY` enum in schema (`auth.ts:62`). | No guidance or recovery notice on `/admin/login`. | Show explicit Super Admin recovery instructions on `/admin/login`; expose `/account` contact verification & recovery options for verified customer email/mobile. |
| **Accessible Form Labels & Password Managers** | Good `autoComplete` (`tel`/`email`/`one-time-code`). Checkbox error lacks `aria-describedby` (`L511,547`); tabs lack `role="tablist"`. | `AdminLoginClient` labeled well; **`StaffSecuritySection` uses placeholder-only inputs lacking `<label>` and `autoComplete="new-password"`**. | Fix all `<label htmlFor>`, `autoComplete`, `aria-describedby`, and `role="tablist"` semantics across both portals. |
| **Progressive Profiling** | Captures Name + optional Email only at signup verify; `/account` cannot add/verify Email or Mobile later. | Staff profile provisioned by Super Admin; self MFA enrolled post-login. | Capture only Name + Consent at first social/OTP signup; add `/account` UI to add/verify missing Email or Mobile via OTP (`EMAIL_VERIFY` / `MOBILE_VERIFY`). |
| **`Or continue with` Divider & Honest Social Buttons** | Absent. | N/A (must remain isolated from customer social logins). | Render `Or continue with` + Google / Facebook buttons **driven strictly by server capability flags** (`googleEnabled`, `facebookEnabled`): show explicitly `disabled` (`aria-disabled="true"`) with honest `"Unavailable — provider credentials not configured in this environment"` state when keys are absent; never fake OAuth logins. |

---

## 3. Google OAuth (6.2), Facebook OAuth (6.3) & Social Account Linking Design (6.4)

### A. Required Database Migration (`database/migrations/007_oauth_external_logins.sql`)
*Note: Migrations `001`–`006` remain strictly unmodified.* Add `007_oauth_external_logins.sql` introducing:
1. **`dbo.UserExternalLogins`**:
   - `ExternalLoginId BIGINT IDENTITY(1,1) PRIMARY KEY`
   - `UserId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId)`
   - `Provider VARCHAR(20) NOT NULL CHECK (Provider IN ('GOOGLE', 'FACEBOOK'))`
   - `ProviderSubjectId VARCHAR(128) NOT NULL`
   - `ProviderEmail NVARCHAR(254) NULL`, `ProviderEmailVerified BIT NOT NULL DEFAULT 0`, `DisplayName NVARCHAR(150) NULL`, `LastUsedAtUtc DATETIME2(3) NULL`, `CreatedAtUtc DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()`, `UpdatedAtUtc DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()`
   - Constraints: `UQ_UserExternalLogins_Subject UNIQUE (Provider, ProviderSubjectId)` and `UQ_UserExternalLogins_UserProvider UNIQUE (UserId, Provider)`, plus `IX_UserExternalLogins_UserId (UserId)`.
2. **`dbo.OAuthTransactions`**:
   - `StateHash CHAR(64) PRIMARY KEY`, `Provider VARCHAR(20) NOT NULL`, `FlowMode VARCHAR(20) NOT NULL CHECK (FlowMode IN ('LOGIN', 'LINK', 'COMPLETE'))`, `InitiatingUserId BIGINT NULL FOREIGN KEY REFERENCES dbo.Users(UserId)`, `CodeVerifierEncrypted NVARCHAR(512) NOT NULL`, `NonceHash CHAR(64) NULL`, `NextPath NVARCHAR(300) NULL`, `PendingProfileJson NVARCHAR(MAX) NULL`, `ExpiresAtUtc DATETIME2(3) NOT NULL`, `ConsumedAtUtc DATETIME2(3) NULL`, `CreatedAtUtc DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()`.
3. **Least-privilege SQL grants (`boutique_app`)**: `SELECT, INSERT, UPDATE, DELETE` on `UserExternalLogins` (for account unlinking with sole-credential guard) and `SELECT, INSERT, UPDATE` (no `DELETE`) on `OAuthTransactions`.

### B. Security & Validation Architecture
- **Initiate Route (`GET /api/v1/auth/oauth/[provider]`):**
  - Verifies provider configured (`503 OAUTH_NOT_CONFIGURED` otherwise; UI already disables button when false).
  - Generates 32-byte `state`, PKCE `code_verifier` (`S256` challenge), and OIDC `nonce` (Google).
  - Encrypts `code_verifier` with `AES-256-GCM`, stores `SHA-256(state)` + `SHA-256(nonce)` in `dbo.OAuthTransactions` (`10m` TTL), sets `HttpOnly`, `SameSite=Lax`, `Secure` (prod), `Path=/` transaction cookie (`__Host-boutique_oauth_tx` in prod), and redirects to provider consent screen (`<a>` navigation preserves `form-action 'self'` CSP in `src/proxy.ts`).
- **Google OIDC Callback (`GET /api/v1/auth/oauth/google/callback` — 6.2):**
  - Enforces IP rate limiting (`enforceSharedRateLimit`).
  - Validates `state` cookie == `query.state` (`timingSafeEqual`) and atomically consumes `dbo.OAuthTransactions`.
  - Exchanges `code` + `code_verifier` server-side (`https://oauth2.googleapis.com/token` — secrets never reach browser).
  - Verifies Google `id_token` signature via Google JWKS (`https://www.googleapis.com/oauth2/v3/certs`, native Node `crypto.createPublicKey` + `RS256`), validates `iss` (`https://accounts.google.com` or `accounts.google.com`), `aud === GOOGLE_OAUTH_CLIENT_ID`, `exp`, and `SHA-256(payload.nonce) === NonceHash`.
  - Trusts email **only** if `email_verified === true`.
- **Facebook OAuth Callback (`GET /api/v1/auth/oauth/facebook/callback` — 6.3):**
  - Handles `?error=access_denied` (user cancellation/declined scopes) cleanly -> redirects back to `/${locale}/auth/login?oauth_error=cancelled`.
  - Exchanges `code` + `code_verifier` server-side at Graph `/oauth/access_token`, then queries `/me?fields=id,name,email` with `appsecret_proof = HMAC-SHA256(access_token, FACEBOOK_APP_SECRET)`.
  - **Missing Email & Unverified Email Rule:** Because Facebook does not guarantee an email address nor return an authoritative `email_verified` flag, **never** synthesize a fake email and **never** silently auto-link an existing account by unverified Facebook email alone. If `(FACEBOOK, id)` is not yet in `UserExternalLogins`, route the user through a short-lived completion screen (`pendingToken`, `10m`) requiring DPDP consent + verified Email or Mobile OTP (or signed-in `/account` linking).

### C. Safe Account Matching, Conflict & Unlinking Rules (6.4)
1. **Strict Staff Exclusion:** If the verified email matches any `UserType = 'STAFF'` account, reject with `403` (`CUSTOMER` portals cannot issue staff sessions or link external OAuth onto `STAFF`).
2. **Account Status Gate:** Any matched `Users.Status !== 'ACTIVE'` is rejected (`ACCOUNT_LOCKED`), audit-logged.
3. **Safe Auto-Link vs Explicit Link:**
   - **Existing `(Provider, ProviderSubjectId)` match:** Sign in directly and update `LastUsedAtUtc`.
   - **Google verified email matching existing `CUSTOMER` (`EmailVerified = 1`):** Safely link `(GOOGLE, sub)` (only one subject per `(UserId, Provider)`), record audit log, issue `CUSTOMER` session. If existing customer has `EmailVerified = 0`, **do not** auto-link; require authenticating via verified mobile OTP first or completing OTP verification.
   - **New Social Customer:** Require explicit **DPDP consent** (`ConsentAcceptedAtUtc`) on the lightweight completion card before inserting `Users` + `CustomerProfiles` + `UserExternalLogins` (or show consent note pre-redirect when appropriate, verifying server-side!).
   - **Account Linking from `/account`:** Authenticated customer visits `/account` -> Profile -> `"Link Google"` (`FlowMode = 'LINK'`, `InitiatingUserId = session.userId`). Reject `409 PROVIDER_ACCOUNT_ALREADY_LINKED` if `(Provider, ProviderSubjectId)` belongs to another user.
   - **Safe Unlinking:** Reject unlinking if `(UserExternalLogins count + verified Email + verified Mobile)` would drop to `0` (`CANNOT_REMOVE_LAST_AUTH_METHOD`).

---

## 4. Required Environment Configuration (`.env.example` Placeholders Only)

No real keys or secrets belong in code, Git, or docs. Add only placeholders to `.env.example` and optional Zod fields in `src/backend/config/env.ts`:

```env
# Optional OAuth Providers (Keep empty unless genuine app credentials are provisioned)
GOOGLE_OAUTH_CLIENT_ID=
GOOGLE_OAUTH_CLIENT_SECRET=
GOOGLE_OAUTH_REDIRECT_URI=
FACEBOOK_APP_ID=
FACEBOOK_APP_SECRET=
FACEBOOK_OAUTH_REDIRECT_URI=
```

*Activation steps when credentials are created:*
1. **Google:** Create OAuth 2.0 Web Client ID in Google Cloud Console; add authorized redirect URI `${APP_URL}/api/v1/auth/oauth/google/callback`; set `GOOGLE_OAUTH_CLIENT_ID` & `GOOGLE_OAUTH_CLIENT_SECRET`.
2. **Facebook:** Create Meta App (`Facebook Login`), add valid OAuth redirect URI `${APP_URL}/api/v1/auth/oauth/facebook/callback`, request `email` permission approval for Live Mode; set `FACEBOOK_APP_ID` & `FACEBOOK_APP_SECRET`.
3. **Never fake OAuth:** Until valid credentials exist, `getIntegrationsHealth()` reports `googleOAuth` / `facebookOAuth` as `UNCONFIGURED` (`ready: false`), APIs return `503 OAUTH_NOT_CONFIGURED`, and the UI clearly disables the unconfigured social options with honest explanatory copy.

---

## 5. Evaluation of Modern Auth Alternatives (Section 6.6)

| Option | Verdict | Security & UX Rationale |
| :--- | :--- | :--- |
| **Unified OTP + Adapter Wiring (`MSG91`/`Twilio` + `Resend`/`SMTP`)** | **Implement Flow Fix Now; Wire Vendors When Keys Provided** | Zero-password friction matches Indian mobile luxury shoppers; fixing the `CONSENT_REQUIRED` double-OTP loop and `extraEmail` persistence eliminates immediate UX breakage without new dependencies. |
| **Google OAuth / OIDC (PKCE + `state` + `nonce`)** | **Implement Architecture Now (Config-Gated UI)** | High desktop/NRI conversion, strong cryptographic email verification (`email_verified` + JWKS verification), cleanly implementable with Node's native `crypto` & `fetch` (zero external OAuth dependency bloat needed). |
| **Facebook OAuth** | **Design & Safe Unconfigured Placeholder Now; Full Live Activation Later** | Lower luxury conversion + Meta Live App Review + missing-email risk make full live activation lower priority than Google OIDC and SMS/Email OTP adapters. |
| **Email Magic Links** | **Future / Low Priority** | Email OTP + `autoComplete="one-time-code"` keeps users in the same tab/webview (especially inside Instagram/WhatsApp links on mobile) without cross-tab cookie splitting. |
| **Passkeys / WebAuthn** | **Future (Phase 4 — Priority for Admin Portal)** | Phishing-resistant WebAuthn passkeys are an ideal upgrade for `SUPER_ADMIN`/`MANAGER`/`ACCOUNTANT` MFA and repeat VIP clients, but require `@simplewebauthn/server`, attestation/credential storage, and device recovery UX. |
