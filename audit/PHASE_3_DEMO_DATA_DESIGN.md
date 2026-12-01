# PHASE 3F — REVERSIBLE DEMO DATA & SEED ARCHITECTURE DESIGN

**Branch:** `feature/phase-3-ui-auth-demo` (based on `origin/main` `a3106f6`)
**Inspection Mode:** Strictly read-only inspection of all 65 tables across migrations `001`–`006`, seeds `001`–`002`, setup scripts `00`–`01`, `src/database/*`, `src/shared/*`, `src/app/api/**`, and `package.json`. **Zero database mutations or seed executions have been performed.**

---

## 1. Verified Database Schema & Discrepancies Against Checklist

### Critical Schema Findings
1. **No `CustomerAddresses` Table Exists:** The database strictly enforces in-store pickup (`001_initial_schema.sql:606` — `CK_Ord_Fulfill CHECK (FulfillmentMethod = 'IN_STORE_PICKUP')`). Do **not** invent an addresses table or mock courier addresses.
2. **Actual Review Table Is `dbo.Reviews` (not `ProductReviews`):** Defined at `001_initial_schema.sql:934-945`.
   - *Bonus Bug Identified:* `src/app/api/v1/reviews/route.ts:59` queries `oi.ProductId` on `dbo.OrderItems`, whereas `dbo.OrderItems` stores `ProductVariantId` (`001:638`). Demo verification & Stage 3 fixes must address this join (`ProductVariants pv ON pv.ProductVariantId = oi.ProductVariantId`).
3. **Zero `ON DELETE CASCADE` Anywhere in Schema (`001`–`006`):** Every Foreign Key uses `NO ACTION`. Cleanup MUST delete strictly child-before-parent in topological order.
4. **Least-Privilege `boutique_app` Permissions (`005:539-625`, `006:762-774`, `01_create_app_login.sql:48-51`):**
   - `boutique_app` has `DENY UPDATE, DELETE` on `AuditLogs`, `OrderStatusHistory`, `StockMovements`, `InventoryAdjustments`, `DesignRequestHistory`, `MeasurementHistory`, `QuotationApprovals`, `CouponUsage`, plus explicit `DENY DELETE` on `Users`, `CustomerProfiles`, `StaffProfiles`, `Orders`, `OrderItems`, `Payments`, `PaymentTransactions`, `PaymentWebhookEvents`, `Refunds`, `PaymentReconciliations`, `ScheduledJobRuns`, and `NO DELETE` grant on operational tables (`Appointments`, `AvailabilitySlots`, `Products`, etc.).
   - **Architectural Requirement:** The demo seed/verify/cleanup CLI (`src/database/scripts/demo-seed.ts`) **must** authenticate using elevated `MIGRATION_DB_USER` / `MIGRATION_DB_PASSWORD` (the same isolation model as `src/database/scripts/migrate.ts:24-70`) so `boutique_app` remains strictly least-privilege at runtime while cleanup truly removes every demo row cleanly!

---

## 2. Critical Payment & Financial Integrity Rules (Section 8.5)

### How Reports Currently Compute Revenue & Orders
- `dbo.vw_AdminDashboardSummary` (`002_views_and_procedures.sql:19-45`) sums `PaidAmount` across **all** `dbo.Payments WHERE Status IN ('CAPTURED', 'PARTIALLY_REFUNDED')` without filtering by gateway or demo marker.
- `getAdminDashboardMetrics` (`admin.repository.ts:29-40`) sums all `Payments` with `Status IN ('CAPTURED', 'PARTIALLY_REFUNDED')`.
- `GET /api/admin/reports` (`reports/route.ts:25-46`) sums `TotalAmount`, `PaidAmount`, `TaxAmount`, and `DiscountAmount` across `dbo.Orders`.
- `dbo.sp_ExpireStaleReservations` (`006:574-596`) auto-cancels `Orders` in `AWAITING_ADVANCE` (`PaidAmount = 0`) if they own `MaterialReservations` with `Status = 'RESERVED'` and `ExpiresAtUtc < SYSUTCDATETIME()`.

### Strict Financial Safeguards for Demo Orders & Payments
1. **NEVER** create `Gateway = 'RAZORPAY'` rows with `Status = 'CAPTURED'` or `SignatureVerified = 1`, and **NEVER** fabricate `order_...` or `pay_...` Razorpay IDs.
2. **NEVER** call live Razorpay HTTP APIs or create real refunds from seed scripts.
3. **Recommended Isolation (`008_demo_marker_and_report_isolation.sql` OR Clean Zero-Capture Policy):**
   - **Without a new migration (`001`–`006` intact):** Demo orders can safely populate `'AWAITING_ADVANCE'` (`PaidAmount = 0.00`, `Payments.Status = 'CREATED'`, `Gateway = 'RAZORPAY'`, no capture transaction; if `MaterialReservations` exist, keep `ExpiresAtUtc = NULL` or far future) and `'CANCELLED'` (`PaidAmount = 0.00`), ensuring `TotalCapturedRevenue` / `FilteredRevenue` stay `₹0.00`. However, mid-lifecycle orders (`STITCHING_IN_PROGRESS`, `READY_FOR_PICKUP`, `COMPLETED`) enforce `PaidAmount >= RequiredAdvanceAmount` (`admin.repository.ts:252-259`), which would increment `TotalCapturedRevenue` in `vw_AdminDashboardSummary` unless isolated!
   - **Recommended Clean Solution (`008_demo_data_isolation.sql` or explicit `OrderNumber NOT LIKE 'DEMO-PH3-%'` / `IsDemo` filter + `Payments.Gateway = 'DEMO_OFFLINE'`):**
     - Add an additive `IsDemo BIT NOT NULL DEFAULT 0` flag (on `Orders` and `Payments`, optional or indexed cleanly, NEVER altering `001`–`006`!) **or** filter `OrderNumber NOT LIKE 'DEMO-PH3-%'` & `Payments.Gateway <> 'DEMO_OFFLINE'` inside `vw_AdminDashboardSummary`, `vw_OrderFinancialSummary`, `getAdminDashboardMetrics`, and `GET /api/admin/reports` (with an optional Admin toggle `"Include Demo Records"` off by default) + add clear `"DEMO DATA"` badge on demo records in `/admin`.
     - Using `Gateway = 'DEMO_OFFLINE'`, `Method = 'demo_offline'`, `SignatureVerified = 0`, `GatewayOrderId = NULL`, `GatewayPaymentId = NULL` cleanly lets us populate **all valid order lifecycle states** (`AWAITING_ADVANCE`, `DESIGN_REVIEW`, `STITCHING_IN_PROGRESS`, `READY_FOR_PICKUP`, `COMPLETED`, `CANCELLED`) while strictly guaranteeing zero fabricated Razorpay captures and zero pollution of real revenue KPIs!

---

## 3. Target Demo Dataset Volume & Variety (Adapted to Actual Schema)

*Note: Reuses core seeded `11` Categories (`001_seed_core_data.sql`) + `SUP-VARANASI-01` (or adds 1 `DEMO-PH3-SUP-01`), without adding duplicate category nav clutter; adds `1` extra demo category if desired, or seeds `8–10` curated subcategories/collections only if marked `DEMO_PHASE3_`.* Let's align exact counts to actual SQL tables (`CustomerAddresses` omitted because fulfillment is `IN_STORE_PICKUP`):

| Entity / Exact Table | Target Count | Prefix / Marker Convention | Variety Coverage |
| :--- | :---: | :--- | :--- |
| Categories (`dbo.Categories`) | Reuse `11` core + optional `0`–`1` demo (`8–12` total visible) | Reuse `001_seed_core_data.sql` | Covers Bridal Lehengas, Sarees, Salwar Suits, Fabrics, Tailoring, Alterations |
| Products (`dbo.Products`) | **`32`** demo (+ `6` core = `38` total) | `Slug`: `demo-phase3-...`, `SkuPrefix`: `DEMO-PH3-001`..`032` | `READY_MADE`, `DESIGNER_OUTFIT`, `FABRIC_MATERIAL`; `PUBLISHED` (`30`), `DRAFT` (`2`); Featured, New Arrivals, Customizable, Price tiers ₹2,500–₹1,85,000, multi-image `/images/catalog/*.webp` |
| Product Variants (`dbo.ProductVariants`) & Images (`dbo.ProductImages`) | **`72`** variants / **`64+`** images | `Sku`: `DEMO-PH3-001-S`, `-M`, `-L`, `-MTR` | Healthy stock, low stock (`<= ReorderThreshold`), out-of-stock (`OnHand = 0`), discounted prices (`DiscountPrice < SellingPrice`), color swatches, `METER` vs `PIECE` |
| Inventory (`dbo.InventoryItems`, `dbo.InventoryVariants`, `dbo.StockMovements`) | **`24`** items / **`72`** variants (`1:1` with product variants + standalone studio materials) | `InventoryItems.Sku`: `DEMO-PH3-INV-...`, `VariantCode`: `DEMO-PH3-...` | Healthy stock, Low stock, Out-of-stock, Studio trims/zari materials, `OPENING` stock ledger rows (`StockMovements`) |
| Users & Profiles (`dbo.Users`, `dbo.CustomerProfiles`, `dbo.StaffProfiles`) | **`18`** demo customers (+ `2` optional non-SuperAdmin demo staff: `DESIGNER`, `TAILOR`) | `Email`: `demo_phase3_cust01@example.com`..`18`, `Mobile`: `+919999900001`..`18`, `Notes`: `DEMO_PHASE3_CUSTOMER:01` | New single-visit clients, repeat VIPs, multi-order clients, bilingual `en`/`hi` preferences; demo passwords hashed via `hashPassword` and NEVER printed into Git (saved only in gitignored local doc if requested) |
| Measurement Profiles (`dbo.MeasurementProfiles`, `Entries`, `History`, `Confirmations`) | **`12`** profiles (`BLOUSE`, `LEHENGA`, `SALWAR_SUIT`, `GOWN`, `KURTI`) | `ProfileLabel`: `DEMO_PHASE3_FIT_...` | Mix of `INCH` and `CM`, designer-verified (`DesignerVerifiedByStaffId`), customer-confirmed, multi-version `MeasurementHistory` snapshots |
| Design Studio (`dbo.DesignRequests`, `DesignComments`, `DesignRequestHistory`, `Quotations`, `QuotationItems`) | **`8`** briefs / **`5`** quotations | `RequestCode`: `DEMO-PH3-DR-01`..`08`, `QuotationCode`: `DEMO-PH3-QT-01`..`05` | Covers `SUBMITTED`, `UNDER_REVIEW`, `QUOTED`, `CONVERTED_TO_ORDER`; bilingual line items, proportional GST & `15%` advance |
| Availability Slots & Appointments (`dbo.AvailabilitySlots`, `dbo.Appointments`) | **`18`** future/past slots / **`12`** appointments | `AppointmentCode`: `DEMO-PH3-APT-01`..`12`; non-colliding `19:00`–`19:45` slots | Upcoming `IN_STORE` & `VIDEO` (`CONFIRMED`, `PENDING`), `COMPLETED`, `CANCELLED` (respecting `BookedCount <= MaxCapacity`) |
| Coupons (`dbo.Coupons`, `dbo.CouponUsage`) | **`6`** coupons | `Code`: `DEMOPH3FESTIVE10`, `DEMOPH3FLAT500`, `DEMOPH3EXPIRED`, `DEMOPH3MAXED`, `DEMOPH3HIGHMIN`, `DEMOPH3VIP15` | Active `PERCENT` & `FLAT`, Expired (`ExpiresAtUtc < now`), Maxed (`UsedCount = MaxTotalUses`), High `MinOrderAmount` |
| Orders, Items & Reservations (`dbo.Orders`, `OrderItems`, `OrderStatusHistory`, `ProductionAssignments`, `MaterialReservations`, `PickupRecords`) | **`24`** orders / **`48`** items | `OrderNumber`: `DEMO-PH3-ORD-001`..`024`, `PickupReference`: `DEMO-PH3-PKP-...`, `IsDemo = 1` (if `008`) | Valid state-machine progression across `AWAITING_ADVANCE`, `DESIGN_REVIEW`, `CUTTING_STARTED`, `STITCHING_IN_PROGRESS`, `READY_FOR_PICKUP`, `COMPLETED`, `CANCELLED`, plus `PENDING_APPROVAL` demo refund scenario |
| Demo Payment Placeholders (`dbo.Payments`, `PaymentTransactions`, `Refunds`) | Strict non-gateway demo rows | `IdempotencyKey`: `DEMO_PHASE3_PAY_...`, `Gateway`: `'DEMO_OFFLINE'` (or unpaid `'CREATED'`) | **ZERO** fabricated `RAZORPAY` captures, **ZERO** fake `pay_...` / `order_...` gateway IDs, `SignatureVerified = 0` |
| Reviews (`dbo.Reviews`) | **`18`** reviews | `Title`: `[DEMO_PHASE3] ...` | Distributed across `'APPROVED'` (`14`), `'PENDING'` (`3`), `'HIDDEN'` (`1`); accurate `VerifiedPurchase` only when matching delivered/completed demo order item |
| Notifications & Wishlists (`dbo.Notifications`, `dbo.Wishlists`, `dbo.WishlistItems`, `dbo.Carts`, `dbo.CartItems`) | **`18`** notifications / **`18`** wishlist entries + `3` demo carts | `TemplateCode`: `DEMO_PHASE3_NOTIF` | Mix of `SENT`/`READ` `IN_APP` notifications and saved bridal wishlists across demo accounts |

---

## 4. Safety Guards, Manifest Tracking & Script Design

### A. Production Refusal Safeguards (`ENABLE_DEMO_DATA=true`)
`src/database/scripts/demo-seed.ts` MUST abort before opening a write transaction unless ALL pass:
1. `process.env.ENABLE_DEMO_DATA === "true"`
2. `process.env.NODE_ENV !== "production"`
3. `DB_SERVER` is strictly local (`localhost`, `127.0.0.1`, `::1`, `.`) — never `.databaseasp.net` or `.database.windows.net`
4. `DB_NAME` is explicitly confirmed (`BoutiqueStudioDB` or `BoutiqueStudioDB_Test`) — never remote production names
5. Credentials come from `MIGRATION_DB_USER` / `MIGRATION_DB_PASSWORD` (refuses running cleanup as `boutique_app` where `DENY DELETE` blocks clean removal)
6. Displays `NODE_ENV`, `DB_SERVER`, `DB_NAME`, and exact target record counts, and for `cleanup` requires `--confirm` CLI flag (or interactive `"YES"` prompt) before deleting anything!

### B. Dual Identification: Manifest + `DEMO_PHASE3_` Markers
- **Manifest File:** Writes gitignored `storage/demo-seed-manifest.json` storing `{ version, targetDb, seededAtUtc, records: { Users: [...], Products: [...], Orders: [...], ... } }`.
- **Deterministic Query Fallback:** Also resolves strictly by `DEMO-PH3-` / `DEMO_PHASE3_` prefixes & foreign keys to demo parents so cleanup still recovers cleanly if a previous seed failed mid-way or manifest was deleted.
- **Never** matches by generic heuristics like `"test"` or `"gmail.com"`, **never** runs `TRUNCATE TABLE`, **never** runs broad `DELETE FROM Orders`, and **never** deletes seeded rows from `001_seed_core_data.sql` / `002_seed_sample_catalog.sql` (`EMP-OWNER-001`, `SUP-VARANASI-01`, core `Categories`/`Services`/`BusinessSettings`/`ContentPages`).

### C. Package Scripts & Reverse-FK Cleanup Order
Proposed scripts in `package.json`:
- `"db:seed:demo": "tsx src/database/scripts/demo-seed.ts seed"`
- `"db:seed:demo:verify": "tsx src/database/scripts/demo-seed.ts verify"`
- `"db:seed:demo:cleanup": "tsx src/database/scripts/demo-seed.ts cleanup"`

Strict single-transaction dependency cleanup order (children -> parents):
`AuditLogs` (demo actor/entity IDs) -> `Notifications` / `NotificationPreferences` -> `Reviews` -> `WishlistItems` / `Wishlists` -> `CartItems` / `Carts` -> `PaymentReconciliations` / `Refunds` / `PaymentTransactions` / `Payments` (demo `OrderId`s) -> `CouponUsage` / `Coupons` (`DEMOPH3*`) -> `PickupRecords` / `ProductionAssignments` / `OrderStatusHistory` / `MaterialReservations` / `StockMovements` / `InventoryAdjustments` -> `OrderItems` / `Orders` -> `QuotationApprovals` / `QuotationItems` / `Quotations` -> `DesignAttachments` / `DesignComments` / `DesignRequestHistory` / `DesignRequests` -> `Appointments` / `AvailabilitySlots` (`DEMO-PH3-*` only) -> `MeasurementConfirmations` / `MeasurementHistory` / `MeasurementEntries` / `MeasurementProfiles` -> `InventoryVariants` / `InventoryItems` / `ProductImages` / `ProductVariants` / `Products` / `Suppliers` (demo only) -> `UserRoles` / `StaffProfiles` / `CustomerProfiles` / `Sessions` / `AuthChallenges` / `UserExternalLogins` / `OAuthTransactions` / `Users`.

---

## 5. Implementation Approval Gate Before Executing Seeds
1. Confirm whether **Phase 3 Stage 4** should include **`007_oauth_external_logins.sql`** (Google/Facebook OAuth tables) and **`008_demo_data_isolation.sql`** (`IsDemo` flag / report exclusion for `DEMO-PH3-` orders & `DEMO_OFFLINE` payments so admin KPIs never count demo orders as real revenue).
2. Confirm which local database target (`BoutiqueStudioDB_Test` and/or local `BoutiqueStudioDB`) is explicitly approved for running `db:seed:demo`, `verify`, and `cleanup` tests (never touching MonsterASP `db83994`).
