# Admin Panel Operations, RBAC Matrix & Super Admin Management Guide

> **Scope & Truth Policy:** Every role name, permission key, UI tab, API route, validation rule, and limitation in this guide reflects the **verified current codebase** (`src/admin/modules/AdminPortalClient.tsx`, `src/admin/components/AdminLoginClient.tsx`, `src/app/api/admin/**`, `src/database/scripts/seed-admin.ts`) and live `BoutiqueStudioDB` metadata (`dbo.Roles`, `dbo.Permissions`, `dbo.RolePermissions`).
>
> **Important Correction vs. Earlier Draft Docs:** Earlier draft [`docs/user-guides/10-admin-user-guide.md`](./user-guides/10-admin-user-guide.md) mentions `STORE_MANAGER` and `PICKUP_DESK / CASHIER` roles. Those roles **do not exist** in SQL Server `dbo.Roles`. Use the exact `5` roles verified in Section 6 below.

---

## Table of Contents

1. [Admin Access, Authentication & TOTP MFA](#1-admin-access-authentication--totp-mfa)
2. [Current Database Account State](#2-current-database-account-state)
3. [Admin Dashboard Workspace (`12` Modules) & Backend Capabilities](#3-admin-dashboard-workspace-12-modules--backend-capabilities)
4. [Operational Guides for Core Workflows](#4-operational-guides-for-core-workflows)
5. [Reporting, Customers & Audit Trail](#5-reporting-customers--audit-trail)
6. [Exact Live RBAC Permission Matrix (`5` Roles x `31` Permissions)](#6-exact-live-rbac-permission-matrix-5-roles-x-31-permissions)
7. [Super Admin Creation, Bootstrap, Recovery & Staff Provisioning](#7-super-admin-creation-bootstrap-recovery--staff-provisioning)
8. [Implemented Hardening & Completed Operational Coverage](#8-implemented-hardening--completed-operational-coverage)

---

## 1. Admin Access, Authentication & TOTP MFA

### Login URL & Credential Flow

- **Portal Sign-In Page:** `/admin/login` (`src/app/(admin)/admin/login/page.tsx` + `src/admin/components/AdminLoginClient.tsx`).
- **Authenticated Workspace:** `/admin` (`src/app/(admin)/admin/page.tsx` checks `getAdminSession()` server-side and redirects unauthenticated browsers to `/admin/login`).
- **Separation from Customers:** Staff login uses **email + scrypt password** (`scrypt$16384$8$1$...`) + optional/required **6-digit TOTP**, completely separate from customer OTP login (`/api/v1/auth/otp/*`). Staff sessions set the HTTP-only cookie `__boutique_admin_sid` (`12 hours` TTL, stored SHA-256 hashed in `dbo.Sessions` with `SessionScope = 'ADMIN'`).

### Security Lockout & MFA Enforcement

- **Rate Limit:** `POST /api/admin/auth/login` allows `10` requests per `300` seconds per client IP (`enforceSharedRateLimit`).
- **Account Lockout:** `5` consecutive wrong passwords in `authenticateStaffLogin()` (`src/database/repositories/auth.repository.ts:262-263`) lock the account for **`15` minutes** (`LockedUntilUtc`), returning HTTP `423 ACCOUNT_LOCKED`.
- **When TOTP MFA Is Already Enrolled (`StaffProfiles.MfaEnabled = 1`):**
  - Entering valid email + password without `totpCode` returns `401 MFA_REQUIRED`; `AdminLoginClient` then reveals the 6-digit authenticator input.
  - Entering invalid TOTP returns `401 INVALID_MFA`.
  - Verification uses RFC-6238 SHA-1 TOTP (`30s` period, `±1` step drift tolerance = `90s` window), with secrets encrypted at rest using AES-256-GCM (`MFA_ENCRYPTION_KEY`).
- **Privileged MFA Gate (`REQUIRE_PRIVILEGED_MFA`):**
  - Privileged roles requiring MFA when enabled: **`SUPER_ADMIN`**, **`MANAGER`**, **`ACCOUNTANT`** (`PRIVILEGED_MFA_ROLES` in `src/backend/auth/guards.ts:17`).
  - When `REQUIRE_PRIVILEGED_MFA=true` in `.env.local` / production env and a privileged staff member has `MfaEnabled = 0`, they can log in and access `GET / POST / PUT /api/admin/auth/mfa` (to enroll TOTP) **only** — all other `/api/admin/**` operational routes return `403 MFA_ENROLLMENT_REQUIRED` until TOTP enrollment completes.
  - Inside `/admin`, an amber MFA setup card lets any signed-in staff user generate a `secretBase32` + `otpauth://` URI (`POST /api/admin/auth/mfa`) and verify their first 6-digit code (`PUT /api/admin/auth/mfa`).
- **Signing Out:** `POST /api/admin/auth/logout` revokes `dbo.Sessions.RevokedAtUtc` and clears `__boutique_admin_sid`.

---

## 2. Current Database Account State

> Verified directly against `BoutiqueStudioDB` during audit: **`dbo.Users` = `0` rows**, **`dbo.StaffProfiles` = `0` rows**. No default or hard-coded demo admin accounts exist in SQL seeds. You must run the initial Super Admin bootstrap before logging in to `/admin` for the first time (see [Section 7](#7-super-admin-creation-bootstrap-recovery--staff-provisioning)).

---

## 3. Admin Dashboard Workspace (`12` Modules) & Backend Capabilities

`src/admin/modules/AdminPortalClient.tsx` renders a responsive topbar + collapsible mobile drawer + desktop left sidebar (`navItems = allNavItems.filter((n) => n.allowed)`), filtering navigation tabs strictly by the signed-in staff member's RBAC permissions while backend routes also enforce permission & MFA guards (`403 FORBIDDEN` / `403 MFA_ENROLLMENT_REQUIRED`):

| # | UI Module Key (`AdminPortalClient.tsx`) | Navigation Label | Backing API Endpoint(s) | Status & Implementation Notes |
|---|---|---|---|---|
| `1` | `overview` | `Overview & Health` | `GET /api/admin/dashboard`, `GET/POST/PUT /api/admin/auth/mfa` | **Working.** KPI cards, revenue/order stats, low-stock count, live integration readiness (`status.ts`), and self-service TOTP MFA enrollment/status card. |
| `2` | `orders` | `Orders & Production` | `GET /api/admin/orders`, `POST /api/admin/orders/[id]/status`, `GET/POST/PATCH /api/admin/production` | **Working (`OrdersProductionSection.tsx`).** Order search/status filter, 14-status updates, and `ProductionAssignments` delegation & stage progress tracking (`orders.assign_production`). |
| `3` | `pickup` | `In-Store Pickup Desk` | `POST /api/admin/pickup/verify` | **Working end-to-end.** Counter verification by `PickupReference` (`PKP-...`) + 6-digit pickup code, offline Cash/Card/UPI balance settlement, `RCPT-<OrderNumber>`, `SALE_DEDUCT`. |
| `4` | `studio` | `Custom Studio & Quotes` | `GET/POST/PATCH /api/admin/design-requests`, `POST /api/admin/quotations`, `GET /api/files/private/[id]` | **Working (`StudioDesignerSection.tsx`).** Inspect design requests & private attachments, post bilingual staff comments (`DesignComments`), update request status (`DesignRequestHistory`), and issue itemized quotations. |
| `5` | `inventory` | `Inventory & Fabrics` | `GET/POST /api/admin/inventory` | **Working end-to-end.** Filterable inventory stock table (`READY_MADE`, `FABRIC`, `MATERIAL`) and stock delta adjustments with `StockMovements` + `AuditLogs`. |
| `6` | `appointments` | `Appointments & Slots` | `GET/PATCH/POST /api/admin/appointments` | **Working end-to-end.** Manage consultations, `MANUAL_LINK` video URLs, staff notes, and create new `AvailabilitySlots` (`IN_STORE` or `VIDEO`). |
| `7` | `catalog` | `Catalog, Coupons & Reviews` | `GET/POST /api/admin/catalog-meta`, `GET/POST /api/admin/products`, `GET/PUT /api/admin/cms` | **Working (`CatalogCmsSection.tsx`).** Create/manage products & variants with WebP media upload, update `service_price` rates, moderate reviews, create coupons, and edit bilingual `ContentPages` CMS content. |
| `8` | `customers` | `Clients` | `GET /api/admin/customers` | **Working (Read-Only).** Search customer profiles, verification flags, order counts, and measurement counts. |
| `9` | `finance` | `Refunds & GST Reports` | `GET/POST /api/admin/refunds`, `GET /api/admin/reports` | **Working.** Approve/reject `PENDING_APPROVAL` refund requests (with Razorpay capture refund when applicable) and run date-filtered channel/status/GST revenue summaries. |
| `10` | `staff` | `Staff & RBAC` | `GET/POST/PATCH /api/admin/staff`, `POST /api/admin/auth/password`, `DELETE /api/admin/auth/mfa` | **Working (`StaffSecuritySection.tsx`).** Create staff (including `SUPER_ADMIN` when authorized), edit roles/activation/sessions, reset another staff member's MFA, reset temporary staff passwords, and self-service password rotation. |
| `11` | `settings` | `Settings` | `GET/PUT /api/admin/settings` | **Working end-to-end** (`settings.manage`, `SUPER_ADMIN` only). Updates singleton `BusinessSettings` and invalidates storefront cache. |
| `12` | `audit` | `Audit Logs` | `GET /api/admin/audit-logs` | **Working (Read-Only)** (`audit_logs.read`: `SUPER_ADMIN` & `ACCOUNTANT`). Displays latest `100` immutable entries in `dbo.AuditLogs`. |

---

## 4. Operational Guides for Core Workflows

### A. Complete Order Lifecycle (`17` Database Statuses vs. `14` Admin Dropdown Options)

| Order Status (`dbo.Orders` `CK_Ord_Status`) | Available in Admin Status Dropdown? | How Entered / Operational Meaning |
|---|---|---|
| `ORDER_RECEIVED` | Yes | Initial/manual receipt state. |
| `AWAITING_APPROVAL` | Yes | Pending boutique confirmation before payment/work. |
| `AWAITING_ADVANCE` | Yes | Set automatically on checkout or quotation approval; awaiting customer advance/full payment. |
| `PAYMENT_VERIFICATION` | Yes | Payment created / awaiting capture or manual check. |
| `DESIGN_REVIEW` | Yes | Auto-set when advance is captured on a `QUOTATION_CUSTOM` order. |
| `DESIGN_APPROVED` | Yes | Design specifications finalized by boutique & patron. |
| `MATERIAL_PREPARATION` | Yes | Auto-set when payment is captured on a cart order; fabric/trims sourced & cut. |
| `STITCHING_IN_PROGRESS` | Yes | Active atelier tailoring & embroidery work. |
| `QUALITY_CHECK` | Yes | Finishing, pressing, and measurement/quality verification. |
| `READY_FOR_PICKUP` | Yes *(Triggers code generation)* | Selecting `READY_FOR_PICKUP` automatically generates a `PickupRecords` row (`PKP-...`), hashes a new 6-digit pickup code, and queues `PICKUP_READY` in `dbo.Notifications`. |
| `PICKED_UP` | **No** *(Automated)* | Recorded in `OrderStatusHistory` automatically when staff verify pickup at `/api/admin/pickup/verify`. |
| `COMPLETED` | **No** *(Automated)* | Set automatically immediately after `PICKED_UP` with digital receipt `RCPT-<OrderNumber>` inside `verifyAndConfirmPickup()`. |
| `ON_HOLD` | Yes | Customer hold, fitting delay, or measurement clarification. |
| `CANCELLATION_REQUESTED` | **No** *(Customer-triggered)* | Set when customer submits `POST /api/v1/orders/[id]/cancel` (unless order auto-cancels). |
| `CANCELLED` | Yes | Order cancelled; inventory release via `sp_ReleaseInventoryForOrder` when cancelled directly by customer/flow *(manual admin status change to `CANCELLED` in `updateOrderStatusAdmin()` updates status + `OrderStatusHistory` only — inspect/release reservations carefully if cancelling stocked items)*. |
| `REFUND_PENDING` | Yes | Awaiting finance review/refund initiation. |
| `REFUNDED` | Yes *(Auto-set by Razorpay refund)* | Automatically set when `POST /api/admin/refunds` captures a Razorpay refund (`Status = 'REFUNDED'`). |

### B. In-Store Pickup Verification (`pickup` Tab)

1. Patron arrives at the New Delhi boutique with their `PickupReference` (`PKP-...`) and 6-digit pickup code.
2. Staff member (`pickup.verify` permission) opens **Pickup Verification**, enters Reference, Code, and optional third-party collector Name/Phone.
3. If `RemainingBalance > 0`, staff **must** collect the balance at the counter (`Cash`, `Card`, or `UPI`) and select the offline settlement method (requires **both** `pickup.verify` AND `payments.record_offline` — `SUPER_ADMIN` or `MANAGER` satisfy both). Otherwise the backend rejects completion with `400 BALANCE_DUE` or `403 FORBIDDEN_PAYMENT`.
4. Upon confirmation, `verifyAndConfirmPickup()` marks `MaterialReservations` as `CONSUMED`, permanently decrements `InventoryVariants.OnHandQuantity` & `ReservedQuantity`, logs `StockMovements` (`SALE_DEDUCT`), records `PickedUpAtUtc`, issues `RCPT-<OrderNumber>`, and transitions the order to `COMPLETED`.

### C. Custom Design Studio & Quotation Issuing (`studio` Tab)

1. Open **Design Studio** (`design_requests.read`) to view all pending/quoted bespoke inquiries (`DR-...`).
2. Click an inquiry to inspect customer notes, budget range, attached measurement snapshot, and private attachment links (`/api/files/private/[id]` — viewing is audit-logged as `PRIVATE_ATTACHMENT_VIEWED`).
3. Fill the **Create Quotation** panel (`quotations.write`): add itemized line rows (stitching, fabric, embroidery, GST `%`), optional discount, `estimatedDeliveryDays`, `validDays` (default `14`), and advance payment terms (policy defaults to **`15%` advance** in `Quotations.AdvancePercentage`).
4. Submitting creates `dbo.Quotations` (`SENT`) + `dbo.QuotationItems`, updates `DesignRequests.Status = 'QUOTED'`, and logs `QUOTATION_SENT` in `AuditLogs`. Customer approval (`POST /api/v1/quotations/[id]/decision`) converts the quote into a `QUOTATION_CUSTOM` order in `AWAITING_ADVANCE`.

### D. Appointments (`appointments` Tab) & Inventory (`inventory` Tab)

- **Creating Consultation Slots:** Under **Appointments**, use `POST /api/admin/appointments` via the slot creation form (`slotDate` `YYYY-MM-DD`, `startTime` `HH:MM`, `endTime` `HH:MM`, `consultationMode` `IN_STORE` | `VIDEO`, `maxCapacity` `1–20`).
- **Managing Bookings:** Update booking `status` (`PENDING`, `CONFIRMED`, `RESCHEDULED`, `COMPLETED`, `CANCELLED`, `NO_SHOW`), paste a `meetingJoinUrl` for `VIDEO` sessions (`MANUAL_LINK` mode), and save `staffNotes`.
- **Inventory Adjustments:** Under **Inventory**, select an `InventoryVariant`, enter a non-zero positive or negative delta, and enter a mandatory `reason` (`>= 4` chars). Negative adjustments resulting in `OnHand - Reserved < 0` or `OnHand < 0` are rejected (`STOCK_ADJUSTMENT_REJECTED`).

---

## 5. Reporting, Customers & Audit Trail

- **Financial & Tax Reports (`finance` Tab / `reports.read`):** Filter by `fromDate` and `toDate` (`GET /api/admin/reports`) to inspect gross totals vs. collected amounts grouped by `OrderChannel`, order counts + `RemainingBalance` grouped by `Status`, and net `TotalGstRecorded` / `TotalDiscounts` excluding `CANCELLED` & `REFUNDED` orders.
- **Customer Directory (`customers` Tab / `customers.read`):** Search top `60` customers by name, email, or E.164 phone; view verification badges, total orders, and active measurement profile count.
- **Immutable Audit Logs (`audit` Tab / `audit_logs.read`):** Displays the latest `100` security & operational audit records (`ActorUserId`, `ActorRole`, `Action`, `EntityType`, `EntityId`, `BeforeJson`, `AfterJson`, `IpAddress`, `CorrelationId`, timestamp). Restricted strictly to `SUPER_ADMIN` and `ACCOUNTANT`.

---

## 6. Exact Live RBAC Permission Matrix (`5` Roles x `31` Permissions)

Extracted directly from `dbo.Roles`, `dbo.Permissions`, and `dbo.RolePermissions` in `BoutiqueStudioDB`:

| Permission Code | `SUPER_ADMIN` (`31`) | `MANAGER` (`25`) | `DESIGNER` (`16`) | `ACCOUNTANT` (`13`) | `TAILOR` (`6`) | Operational Notes |
|---|:---:|:---:|:---:|:---:|:---:|---|
| `appointments.read` | Yes | Yes | Yes | — | — | View consultation schedule & bookings |
| `appointments.manage` | Yes | Yes | Yes | — | — | Create slots, confirm/update appointments, add video link |
| `audit_logs.read` | Yes | — | — | Yes | — | Read `dbo.AuditLogs` (`MANAGER` intentionally excluded) |
| `cms.manage` | Yes | Yes | — | — | — | Moderate customer reviews (`ContentPages` edit UI pending) |
| `coupons.manage` | Yes | Yes | — | — | — | Create promo coupons in `catalog` tab |
| `customers.read` | Yes | Yes | Yes | Yes | — | Search & inspect customer profiles |
| `customers.write` | Yes | Yes | — | — | — | Granted in DB; no admin customer mutation endpoint exists yet |
| `dashboard.view` | Yes | Yes | Yes | Yes | Yes | Access `/api/admin/dashboard` KPIs & integration health |
| `design_requests.read` | Yes | Yes | Yes | — | Yes | Read custom design requests & view private attachments |
| `design_requests.respond` | Yes | Yes | Yes | — | — | Granted in DB; no admin design-reply endpoint exists yet |
| `inventory.read` | Yes | Yes | Yes | Yes | Yes | Read variant stock levels & low-stock metrics |
| `inventory.write` | Yes | Yes | — | — | — | Perform manual stock adjustments (`StockMovements`) |
| `measurements.read` | Yes | Yes | Yes | — | Yes | Read customer measurements attached to studio/orders |
| `measurements.verify` | Yes | — | Yes | — | — | Tailoring verification (`DESIGNER` & `SUPER_ADMIN` only) |
| `measurements.write` | Yes | Yes | Yes | — | — | Manage measurements (`Orders`/`Studio` support) |
| `orders.assign_production` | Yes | Yes | Yes | — | — | Granted in DB; no `ProductionAssignments` UI/route yet |
| `orders.read` | Yes | Yes | Yes | Yes | Yes* | `*TAILOR` scoped strictly to assigned orders with phone masked |
| `orders.update_status` | Yes | Yes | Yes | Yes | Yes | Advance orders across `14` permitted workflow statuses |
| `payments.read` | Yes | Yes | — | Yes | — | Read `Refunds` & payment summaries |
| `payments.record_offline` | Yes | Yes | — | Yes | — | Required at pickup desk whenever `RemainingBalance > 0` |
| `pickup.verify` | Yes | Yes | — | — | — | Verify `PickupReference` + 6-digit code at counter |
| `products.read` | Yes | Yes | Yes | Yes | — | Read admin product list & catalog metadata |
| `products.write` | Yes | Yes | — | — | — | Create products (`/api/admin/products`) & service pricing |
| `quotations.read` | Yes | Yes | Yes | Yes | — | Read itemized design quotations |
| `quotations.write` | Yes | Yes | Yes | — | — | Build & send bespoke quotations (`15%` advance default) |
| `refunds.approve` | Yes | — | — | Yes | — | Approve/reject `PENDING_APPROVAL` refunds (`MANAGER` excluded) |
| `refunds.request` | Yes | Yes | — | Yes | — | Initiate refund requests |
| `reports.read` | Yes | Yes | — | Yes | — | View financial/GST/channel revenue reports |
| `roles.manage` | **Yes** | — | — | — | — | **SUPER_ADMIN only** — required by `POST /api/admin/staff` & `DELETE /api/admin/auth/mfa` |
| `settings.manage` | **Yes** | — | — | — | — | **SUPER_ADMIN only** — required by `GET/PUT /api/admin/settings` |
| `staff.manage` | **Yes** | — | — | — | — | **SUPER_ADMIN only** — list, create, activate/deactivate, revoke staff sessions |

---

## 7. Super Admin Creation, Bootstrap, Recovery & Staff Provisioning

### How Super Admin Works in This Codebase (Critical Nuances)

1. **`npm run db:seed-admin` (`src/database/scripts/seed-admin.ts`) is strictly for the FIRST / OWNER Super Admin:**
   - Reads `ADMIN_BOOTSTRAP_EMAIL`, `ADMIN_BOOTSTRAP_PASSWORD` (`min 12 chars`), and optional `ADMIN_BOOTSTRAP_NAME` (defaults to `"Boutique Super Admin"`).
   - If the email **already exists** in `dbo.Users`, it updates `PasswordHash`, activates the user (`Status='ACTIVE'`), and ensures the `SUPER_ADMIN` role is attached.
   - If the email does **not** exist yet, it inserts `StaffProfiles` with the **hardcoded `EmployeeCode = 'EMP-OWNER-001'`** (`seed-admin.ts:65`).
   - **CRITICAL WARNING:** `dbo.StaffProfiles.EmployeeCode` has a `UNIQUE` constraint. Running `db:seed-admin` with a **second, different email** after `'EMP-OWNER-001'` already exists will **FAIL with a SQL UNIQUE KEY violation**! Do **not** use `db:seed-admin` to create a second Super Admin.
2. **`POST /api/admin/staff` (`src/app/api/admin/staff/route.ts`) DOES allow creating additional `SUPER_ADMIN` accounts — via API, NOT via UI:**
   - The backend `CreateStaffSchema` explicitly accepts `roleCode: z.enum(["SUPER_ADMIN", "MANAGER", "DESIGNER", "TAILOR", "ACCOUNTANT"])` and enforces **both** `staff.manage` AND `roles.manage` (held solely by `SUPER_ADMIN`).
   - However, the Admin UI dropdown (`src/admin/modules/AdminPortalClient.tsx:1819-1828`) only renders `MANAGER`, `DESIGNER`, `TAILOR`, and `ACCOUNTANT`, hiding `SUPER_ADMIN` from the dropdown.

---

### Procedure 1: Initial First Super Admin Bootstrap (Clean Setup)

1. Ensure migrations (`001`–`004`) and core seeds (`001_seed_core_data.sql` which seeds `dbo.Roles` and `dbo.Permissions`) are applied:
   ```powershell
   npm run db:migrate
   ```
   *(If `dbo.Roles` is empty on a fresh DB, run `npm run db:seed` first.)*
2. Temporarily supply bootstrap variables in your local `.env.local` or one-off PowerShell process environment (never commit these to Git!):
   ```powershell
   $env:ADMIN_BOOTSTRAP_EMAIL="founder@example.com"
   $env:ADMIN_BOOTSTRAP_PASSWORD="<STRONG_16_PLUS_CHAR_PASSWORD>"
   $env:ADMIN_BOOTSTRAP_NAME="Founder Super Admin"
   npm run db:seed-admin
   ```
3. Immediately clear the temporary shell/env password:
   ```powershell
   Remove-Item Env:ADMIN_BOOTSTRAP_PASSWORD -ErrorAction SilentlyContinue
   Remove-Item Env:ADMIN_BOOTSTRAP_EMAIL -ErrorAction SilentlyContinue
   ```
4. Sign in at `http://localhost:3000/admin/login`, open the **Overview** tab MFA panel, scan/copy the secret into an authenticator app, and verify a 6-digit TOTP code (`PUT /api/admin/auth/mfa`).
5. Once enrolled, set `REQUIRE_PRIVILEGED_MFA=true` in production environments.

---

### Procedure 2: Creating an Additional `SUPER_ADMIN` (Two Verified Paths)

Because the UI `<select>` omits `SUPER_ADMIN` and `db:seed-admin` hardcodes `'EMP-OWNER-001'`, use either **Option A (Preferred — Authenticated Admin API)** or **Option B (SQL + `SUPER_ADMIN` Role Assignment)**.

#### Option A — Authenticated `POST /api/admin/staff` Request (Recommended)

1. Log in as an existing `SUPER_ADMIN` at `/admin/login` (and verify MFA if enabled) so your browser or session cookie `__boutique_admin_sid` is active.
2. Call `POST /api/admin/staff` (for example from an authenticated PowerShell `Invoke-RestMethod` passing the `__boutique_admin_sid` cookie, or browser fetch on the same `/admin` origin) with a **unique `employeeCode`** (`>= 3` chars), valid `email`, `fullName`, `titleEn`, `department: "MANAGEMENT"`, `roleCode: "SUPER_ADMIN"`, and a strong `temporaryPassword` (`>= 12` chars):
   ```json
   {
     "email": "co-owner@example.com",
     "fullName": "Co-Founder Admin",
     "employeeCode": "EMP-OWNER-002",
     "titleEn": "Co-Founder & Super Admin",
     "department": "MANAGEMENT",
     "roleCode": "SUPER_ADMIN",
     "temporaryPassword": "<UNIQUE_STRONG_16_CHAR_PASSWORD>"
   }
   ```
3. The backend executes `createStaffAccountAdmin()` inside a SQL transaction (`Users` + `StaffProfiles` + `UserRoles`), writes `STAFF_CREATED` to `dbo.AuditLogs`, and returns `201 Created` (`{ userId }`).
4. The new `SUPER_ADMIN` signs in at `/admin/login` and enrolls TOTP MFA immediately.

#### Option B — Create Staff via UI (`MANAGER`), Then Promote Role in SSMS *(Transactional Audit Fallback)*

1. In `/admin` → **Staff & Roles**, create the new account with a unique `employeeCode` (e.g. `EMP-OWNER-002`) under temporary role `MANAGER`.
2. In SSMS (`BoutiqueStudioDB`), replace their `MANAGER` role mapping with `SUPER_ADMIN` inside an explicit transaction:
   ```sql
   BEGIN TRANSACTION;
   DECLARE @TargetEmail NVARCHAR(254) = N'co-owner@example.com';
   DECLARE @TargetUserId BIGINT = (SELECT UserId FROM dbo.Users WHERE Email = @TargetEmail AND UserType = 'STAFF');
   DECLARE @SuperAdminRoleId INT = (SELECT RoleId FROM dbo.Roles WHERE Code = 'SUPER_ADMIN');
   DECLARE @ActorUserId BIGINT = (SELECT TOP 1 UserId FROM dbo.StaffProfiles WHERE EmployeeCode = 'EMP-OWNER-001');

   IF @TargetUserId IS NULL OR @SuperAdminRoleId IS NULL
   BEGIN
       ROLLBACK TRANSACTION;
       THROW 50001, 'Target staff user or SUPER_ADMIN role not found.', 1;
   END

   DELETE FROM dbo.UserRoles WHERE UserId = @TargetUserId;
   INSERT INTO dbo.UserRoles (UserId, RoleId, AssignedByUserId) VALUES (@TargetUserId, @SuperAdminRoleId, @ActorUserId);
   -- Force re-login so cached session claims reload on next sign-in:
   UPDATE dbo.Sessions SET RevokedAtUtc = SYSUTCDATETIME() WHERE UserId = @TargetUserId AND RevokedAtUtc IS NULL;
   COMMIT TRANSACTION;
   ```

---

### Procedure 3: Provisioning Regular Staff (`MANAGER`, `DESIGNER`, `TAILOR`, `ACCOUNTANT`)

1. Sign in as `SUPER_ADMIN` → navigate to `/admin` → **Staff & Roles** (`staff` tab).
2. Enter: `Full Name`, unique `Email`, unique `Employee Code` (e.g., `EMP-DES-001`), `Title`, `Department` (`MANAGEMENT`, `DESIGN`, `TAILORING`, `ACCOUNTS`, `OPERATIONS`), `Role` (`MANAGER`, `DESIGNER`, `TAILOR`, `ACCOUNTANT`), and temporary password (`>= 12` chars).
3. Submit (`POST /api/admin/staff`). Share the one-time password securely out-of-band.
4. For `MANAGER` and `ACCOUNTANT`, instruct the staff member to enroll TOTP MFA on first login before `REQUIRE_PRIVILEGED_MFA=true` is enforced.

---

### Procedure 4: Emergency Recovery, MFA Reset & Lockout Handling

| Scenario | Exact Resolution Steps |
|---|---|
| **Staff Locked Out (`5` Wrong Passwords or TOTP Codes)** | Wait `15` minutes for `LockedUntilUtc` to expire, or as `SUPER_ADMIN`/DBA clear lockout on verified identity: `UPDATE dbo.Users SET FailedLoginAttempts = 0, LockedUntilUtc = NULL WHERE Email = N'...';`. |
| **Lost Authenticator Device (Non-Sole Super Admin / Staff)** | In the **Staff & RBAC** workspace (`StaffSecuritySection.tsx`), another active `SUPER_ADMIN` (`roles.manage`) clicks **Reset MFA** (calling `DELETE /api/admin/auth/mfa` with `{ "targetUserId": <id> }`). This blocks self-resets and last-Super-Admin MFA removals, clears `MfaEnabled = 0`, wipes `MfaSecretEncrypted`, revokes all active sessions, and logs `STAFF_MFA_RESET` in `AuditLogs`. |
| **Locked Out of Sole `SUPER_ADMIN` Account (Email Already Matches `EMP-OWNER-001`)** | Set temporary `ADMIN_BOOTSTRAP_EMAIL` (matching that exact existing email) and a new `ADMIN_BOOTSTRAP_PASSWORD` (`>= 12` chars), then run `npm run db:seed-admin`. It updates `PasswordHash`, sets `Status = 'ACTIVE'`, and re-ensures `SUPER_ADMIN`. Also reset MFA via SSMS (`MfaEnabled = 0, MfaSecretEncrypted = NULL`) + clear `LockedUntilUtc = NULL` + revoke old `Sessions` if the MFA device was lost, then re-enroll TOTP immediately. |
| **Emergency Staff Revocation / Offboarding** | In **Staff & RBAC** (`staff` tab), click **Revoke Sessions** (immediate token invalidation) and **Deactivate** (`Users.Status = 'DEACTIVATED'`, `StaffProfiles.IsActive = 0`, revokes all sessions, logs `STAFF_DEACTIVATE`). |

---

## 8. Implemented Hardening & Completed Operational Coverage

Previous operational gaps have been implemented and verified:

1. **Self-Service & Admin Password Controls:** `POST /api/admin/auth/password` + self-service password rotation and admin temporary-password reset controls live in `StaffSecuritySection.tsx`.
2. **Super Admin Hierarchy & Peer Protection:** `PATCH /api/admin/staff` and `DELETE /api/admin/auth/mfa` prevent non-`SUPER_ADMIN` roles from modifying `SUPER_ADMIN` targets, block self-MFA removal, and prevent deactivating/demoting/removing MFA on the last active `SUPER_ADMIN`.
3. **Completed Admin UI Modules:** Orders & `ProductionAssignments` (`OrdersProductionSection.tsx`), Studio replies/status transitions (`StudioDesignerSection.tsx`), Product/Variant/WebP Upload/Service Pricing/Bilingual CMS Editor (`CatalogCmsSection.tsx`), and Staff/Role/`SUPER_ADMIN`/MFA/Password controls (`StaffSecuritySection.tsx`) inside a responsive sidebar workspace (`AdminPortalClient.tsx`).
