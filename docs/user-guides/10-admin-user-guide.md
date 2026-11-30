# Boutique Admin & Staff Operations User Guide

## 1. Bootstrapping & Signing In

1. **First-Time Super Admin Bootstrap:**
   Configure `ADMIN_BOOTSTRAP_EMAIL` and `ADMIN_BOOTSTRAP_PASSWORD` (minimum 12 characters) in your shell session and execute:
   ```powershell
   npm run db:seed-admin
   ```
   This inserts/updates the `SUPER_ADMIN` account in `dbo.Users`, `dbo.StaffProfiles`, and `dbo.UserRoles` (`EMP-OWNER-001`). Never commit staff credentials to Git.
2. **Admin Portal URL:** `/admin/login` (isolated from customer `/en/auth/login` and marked `noindex, nofollow`).
3. **MFA Security:** Accounts with `MfaEnabled = 1` require a 6-digit TOTP authenticator code alongside email and password.

---

## 2. Role-Based Access Control (Least Privilege)

Access to every Admin Portal tab and `/api/admin/*` route is enforced server-side by the RBAC matrix (`docs/security/03-roles-and-permissions.md`):

- **SUPER_ADMIN / STORE_MANAGER:** Full operational management across orders, pickup desk, inventory, catalog, customers, appointments, finance, settings, staff, and audit logs.
- **DESIGNER:** Views Custom Design Studio submissions, customer measurements, and private sketches; creates and sends itemized quotations (automatically applying configurable `15%` advance); cannot manage roles, staff, or boutique settings.
- **TAILOR:** Advances stitching/production stages on assigned orders and views confirmed measurement profiles; cannot access financial refunds, offline balance settlement, or boutique configuration.
- **PICKUP_DESK / CASHIER:** Operates the In-Store Pickup verification desk (`pickup.verify` + `payments.record_offline`).
- **ACCOUNTANT:** Views orders, financial ledger, and reports (`payments.read`, `reports.read`); cannot modify catalog SKUs or inventory stock.

---

## 3. Daily Operational Workflows by Admin Tab

The Admin Portal (`/admin`) organizes studio operations across 12 tabs:

1. **Overview (`overview`):**
   - Displays live SQL Server KPIs (filtered order volume, revenue, active orders, awaiting-approval quotations, total customers, today's appointments, low-stock variants, pending refunds), low-stock alerts, upcoming consultations, and third-party integration readiness (`Razorpay`, `OTP/SMS`, `Email`, `WhatsApp`, `Media`, `Video`).
2. **Orders (`orders`):**
   - Tracks custom studio orders and ready-made/fabric pickup orders across all 17 lifecycle stages.
   - Changing an order to `READY_FOR_PICKUP` automatically generates a secure 6-digit customer pickup code and `PKP-*` reference number.
3. **In-Store Pickup Desk (`pickup`):**
   - Enter the customer's `PickupReference` (`PKP-...`) and 6-digit `PickupCode` (optional authorized pickup delegate name/phone if collecting on someone's behalf).
   - If any `RemainingBalance > 0`, select the in-store settlement mode (`UPI_IN_STORE`, `CASH`, `CARD_POS`, `BANK_TRANSFER`). Only staff holding `payments.record_offline` can settle balances; finalizing pickup deducts `OnHandQuantity` & `ReservedQuantity` and generates a pickup receipt (`RCPT-...`).
4. **Custom Design Studio & Quotations (`studio`):**
   - Inspect incoming `DesignRequests`, view customer-uploaded sketches via secure authenticated links (`/api/files/private/[id]`), and create itemized `Quotations` (stitching, fabric, embroidery, GST rate, validity, terms).
   - Submitting sends a revision-tracked quotation (`QT-... v1`) with server-computed advance (`15%` by default). Customers approve directly from `/en/account` or `/hi/account`.
5. **Inventory (`inventory`):**
   - Displays ready-made garment variants and fabrics (in meters/rolls) with `OnHandQuantity`, `ReservedQuantity`, and persisted `AvailableQuantity`.
   - Record restocks or stock corrections with a mandatory audit reason (`dbo.StockMovements`); negative net stock is blocked by database constraints.
6. **Appointments (`appointments`):**
   - View upcoming In-Store Bridal Trials, Measurement Sessions, and Online Video Consultations.
   - Update appointment status (`CONFIRMED`, `COMPLETED`, `NO_SHOW`, `CANCELLED`), add staff consultation notes, or paste a secure video meeting link when operating in `MANUAL_LINK` mode.
7. **Catalog, Services, Reviews & Coupons (`catalog`):**
   - Create/update published garments & fabrics, adjust service pricing rules (`FIXED`, `STARTING_FROM`, or `CUSTOM_QUOTATION`), moderate customer reviews (`APPROVED` / `HIDDEN`), and issue percentage or flat promo coupons. Changing catalog items automatically invalidates storefront caches.
8. **Customers (`customers`):**
   - Search customer profiles, view lifetime orders, and verify customer consent status.
9. **Finance & Refunds (`finance`):**
   - Review payment history, remaining pickup balances, and process cancellation/refund approvals (`refunds.approve`).
10. **Staff & Roles (`staff`):**
    - Provision new staff accounts with employee codes and least-privilege roles (`DESIGNER`, `TAILOR`, `ACCOUNTANT`, `STORE_MANAGER`, etc.) or deactivate departed staff (revoking sessions).
11. **Business Settings (`settings`):**
    - Configure white-label Boutique Name, Tagline, New Delhi Studio Address, Contact Phone/Email, GSTIN, default Custom Studio advance `%` (`15%`), Ready-Made/Fabric advance `%` (`25%`), GST mode (`INCLUSIVE`/`EXCLUSIVE`), studio operating hours, and same-day cutoff hour without code edits.
12. **Audit Logs (`audit`):**
    - Read-only chronological security & financial trail (logins, quotation issuances, status transitions, pickup confirmations, offline payments, settings updates).
