# Testing & Coverage Audit (`audit/TESTING_AND_COVERAGE.md`)

**Test Runner:** Vitest `^3.1.3` (`vitest.config.ts`, `environment: "node"`).  
**Existing Test Files (`6` total):**
- Unit (`tests/unit/`): `money.test.ts`, `validation-schemas.test.ts`, `security-workflows.test.ts`
- Security (`tests/security/`): `security-controls.test.ts`
- Integration (`tests/integration/`): `db-concurrency.test.ts`, `end-to-end-workflows.test.ts`

---

## 1. Execution Results from This Audit

| Command | Outcome | Scope / Notes |
|---|---|---|
| `npm run typecheck` (`tsc --noEmit`) | **PASSED** (exit `0`) | Verified across full TypeScript project |
| `npm run lint` (`eslint .`) | **PASSED** (exit `0`) | ESLint 9 flat config check |
| `npm run format:check` | **PASSED** (exit `0`) | Prettier check across `src/**/*.{ts,tsx,css}` and `tests/**/*.ts` |
| `npm run test:unit` | **PASSED** (`3` files, `20` tests) | `money.test.ts` (`6`), `validation-schemas.test.ts` (`5`), `security-workflows.test.ts` (`9`) |
| `npm run test:security` | **PASSED** (`1` file, `16` tests) | `security-controls.test.ts` (`16` tests) |
| `npm run test:integration` | **NOT EXECUTED** | Skips if `!process.env.DB_PASSWORD`; connects to live SQL Server and executes `INSERT`/`DELETE` operations (`Phase 0` read-only rule) |
| `npm run build` | **NOT EXECUTED** | Writes/overwrites `.next/` build artifacts (`Phase 0` non-modification rule) |

---

## 2. Critical Coverage Gaps (`AUD-041`)

Despite passing unit and static security tests, **none of the `47` HTTP route handlers, `src/proxy.ts`, or UI flows have automated tests**:

1. **Zero HTTP Route Handler & Middleware (`proxy.ts`) Integration Tests:**
   - No tests send HTTP requests to `/api/v1/**`, `/api/admin/**`, `/api/webhooks/razorpay`, or `/api/files/private/[id]`.
   - As a result, `GET /api/admin/production` has an undetected broken SQL column (`oi.TitleSnapshotEn`, `AUD-010`) that compiles cleanly in TypeScript and passes `typecheck`/`lint`/`unit`/`security` while failing at runtime!
   - `proxy.ts` CSRF origin/host checks, `X-Robots-Tag`, `Cache-Control`, CSP headers, and locale redirects are untested.
2. **Zero Payment & Webhook End-to-End Tests:**
   - `verifyAndCaptureRazorpayPayment` and `/api/webhooks/razorpay` are untested for concurrent overpayment (`AUD-004`), terminal-order capture, `IdempotencyKey` collisions (`AUD-012`), `payment.failed` / `refund.*` webhooks (`AUD-013`), and refund DB/gateway consistency (`AUD-011`).
3. **Zero RBAC Endpoint Matrix Tests:**
   - Existing `end-to-end-workflows.test.ts` tests repository functions (`admin.repository.ts`), not the HTTP route guards (`dashboard` leak `AUD-008`, `catalog-meta` leak `AUD-008`, `orders/[id]/status` missing `TAILOR` scoping & state machine `AUD-003`).
4. **Zero OTP Abuse & Account Takeover Tests:**
   - No tests cover unverified-email pre-takeover (`AUD-005`), OTP cooldown race (`AUD-024`), MFA brute force/secret overwrite (`AUD-007`), or TOTP replay (`AUD-022`).
5. **Zero Frontend Component, Accessibility & Browser E2E Tests:**
   - No React Testing Library, Playwright, or axe-core tests exist (`.gitignore` mentions `playwright-report/`, but Playwright is not installed).
   - No tests verify SEO metadata (`canonical`, `hreflang`, `sitemap.ts` > 24 products, `robots.ts`).
6. **Silent Skip Behavior in DB Integration Suites:**
   - `db-concurrency.test.ts:15` and `end-to-end-workflows.test.ts:46` use `describe.skipIf(!hasDbPassword)`, which reports green/skipped in CI if `DB_PASSWORD` is unset instead of failing when DB verification is expected.

---

## 3. Recommended New Test Suites

1. **HTTP Route & Proxy Security Suite (Vitest + mocked DB/session or test DB):**
   - Test all `47` routes for `401` unauthenticated, `403` wrong role/permission (`5`-role matrix), `400` invalid Zod/query `NaN`/invalid dates, `429` rate limit, and `Cache-Control: no-store`.
   - Test `src/proxy.ts` with missing `Origin`, cross-site `Origin`, spoofed `X-Forwarded-Host`, and `resolveClientIp` with `TRUSTED_PROXY_HEADERS=true/false`.
2. **Payment, Webhook & Concurrency Suite (SQL Integration):**
   - Concurrent `create-order` + `verify` + webhook replay guaranteeing `PaidAmount <= TotalAmount`.
   - Payment rejection on `CANCELLED`/`REFUNDED`/`COMPLETED` orders.
   - Reservation expiry release (`ExpiresAtUtc < SYSUTCDATETIME()`).
   - Partial and full refund reconciliation without double gateway refunds.
3. **Auth, MFA & File Upload Security Suite:**
   - Pre-account takeover prevention (`MOBILE` + unverified `EMAIL`).
   - MFA `POST`/`PUT` rate limiting, password/TOTP re-auth, and TOTP step replay rejection.
   - PDF active-content rejection and Sharp decompression bomb (`limitInputPixels`) rejection.
4. **Browser E2E & Accessibility Suite (Playwright + `@axe-core/playwright`):**
   - Bilingual `/en` & `/hi` storefront -> cart -> checkout -> pickup desk flow; WCAG 2.2 AA contrast, keyboard navigation, and mobile `320px`–`1920px` layout assertions.
