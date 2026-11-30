# Milestone 1 — Staff Roles, Granular Permissions & Access Control Policy

## 1. Security Principles

1. **Backend-Enforced RBAC:** Every `/api/admin/*` route and Server Action verifies the staff session, active account status, MFA state (if required), and exact permission key(s) on the server. Hiding UI buttons is purely cosmetic and never treated as authorization.
2. **Default-Deny & Least Privilege:** Missing permission claims fail closed with HTTP `403 Forbidden`.
3. **Anti-Privilege-Escalation Guard:**
   - Staff cannot modify their own `UserRoles` or `RolePermissions`.
   - Only `SUPER_ADMIN` may grant or revoke roles, modify role permissions, or create/deactivate `SUPER_ADMIN` accounts.
4. **Private Data Scoping:**
   - **Customer Measurements & Private Design Attachments:** Accessible only to the owning customer (`CustomerProfileId`) OR staff holding `measurements.read` / `design_requests.read` (and for `TAILOR`, scoped only to orders assigned to them via `ProductionAssignments`, with customer contact PII masked unless `customers.read_contact` is granted).
   - **Financial Records & Refunds:** Strictly restricted to `SUPER_ADMIN`, `MANAGER` (read/request), and `ACCOUNTANT` (verify/refund approval per rules).

---

## 2. Default Staff Roles

| Role Code | Display Name | Intended Responsibilities | MFA Policy |
|---|---|---|---|
| `SUPER_ADMIN` | Super Admin (Owner) | Full system governance, business settings, staff/role management, financial & refund authority, audit logs. | **Mandatory** |
| `MANAGER` | Boutique Manager | Daily operations, orders, pickup confirmation, appointment capacity, customer support, inventory oversight, reviews/CMS. | **Mandatory** |
| `DESIGNER` | Head / Studio Designer | Custom Design Studio reviews, proposals, itemized quotations, measurement verification, design approvals. | Recommended (Configurable) |
| `TAILOR` | Tailor / Production Staff | View assigned production tasks, update stitching/quality stages, view garment measurement sheet for assigned orders only. | Optional |
| `ACCOUNTANT` | Accountant | Payments, Razorpay reconciliation, GST/revenue reports, advance verification, refund execution/approval. | **Mandatory** |

---

## 3. Granular Permission Matrix (`module.action`)

| Permission Code | Description | Super Admin | Manager | Designer | Tailor | Accountant |
|---|---|:---:|:---:|:---:|:---:|:---:|
| `dashboard.view` | View Admin Overview KPIs | Y | Y | Y (Scoped) | Y (Tasks) | Y (Finance) |
| `orders.read` | View orders list & details | Y | Y | Y | Assigned Only | Y |
| `orders.update_status` | Transition order workflow stages | Y | Y | Design Stages | Stitching/QC | Payment Stages |
| `orders.assign_production` | Assign tailors/designers to orders | Y | Y | Y | N | N |
| `pickup.verify` | Confirm in-store customer pickup | Y | Y | N | N | N |
| `customers.read` | View customer profiles & history | Y | Y | Y (Basic) | N (Masked) | Y (Billing) |
| `customers.write` | Create/edit customer profiles | Y | Y | N | N | N |
| `measurements.read` | View private customer measurements | Y | Y | Y | Assigned Orders | N |
| `measurements.write` | Create/update measurement sheets | Y | Y | Y | N | N |
| `measurements.verify` | Mark designer verification complete | Y | N | Y | N | N |
| `design_requests.read` | View studio requests & private attachments | Y | Y | Y | Assigned Only | N |
| `design_requests.respond` | Ask questions & upload design proposals | Y | Y | Y | N | N |
| `quotations.read` | View itemized quotations | Y | Y | Y | N | Y |
| `quotations.write` | Draft, send, revise quotations | Y | Y | Y | N | N |
| `appointments.read` | View in-store & video appointments | Y | Y | Y | N | N |
| `appointments.manage` | Confirm, reschedule, assign, slots, holidays | Y | Y | Y (Own Slots) | N | N |
| `products.read` | View products & categories | Y | Y | Y | N | Y |
| `products.write` | Manage products, variants, pricing, services | Y | Y | N | N | N |
| `inventory.read` | View product, fabric & material stock | Y | Y | Y | Y (Read Stock) | Y |
| `inventory.write` | Adjust stock, manage suppliers, restock | Y | Y | N | N | N |
| `payments.read` | View payment records & gateway logs | Y | Y | N | N | Y |
| `payments.record_offline` | Record verified in-store balance settlement | Y | Y | N | N | Y |
| `refunds.request` | Initiate refund requests | Y | Y | N | N | Y |
| `refunds.approve` | Approve & trigger gateway refunds | Y | N | N | N | Y |
| `coupons.manage` | Create/deactivate promo coupons | Y | Y | N | N | N |
| `cms.manage` | Manage content pages, FAQs, media, reviews | Y | Y | N | N | N |
| `reports.read` | Export sales, tax, production reports | Y | Y | N | N | Y |
| `staff.manage` | Create/deactivate staff & revoke sessions | Y | N | N | N | N |
| `roles.manage` | Modify roles & role-permission mappings | Y | N | N | N | N |
| `settings.manage` | Modify BusinessSettings, advance %, GST | Y | N | N | N | N |
| `audit_logs.read` | Inspect security & admin audit trails | Y | N | N | N | Y (Finance) |

---

## 4. Mandatory Audit-Logged Events (`dbo.AuditLogs`)

All of the following write `BeforeJson`, `AfterJson`, `ActorUserId`, `IpAddress`, and `CorrelationId`:
- Staff login success, failure, lockout, MFA enrollment, MFA failure, session revocation.
- Role or permission assignment/removal; staff account creation or deactivation.
- `BusinessSettings` changes (advance percentage, GST configuration, pickup policies).
- Service price overrides and Product pricing changes.
- Measurement edits and Designer verifications.
- Quotation creation, sending, approval, rejection, and conversion.
- Order status transitions, manual overrides, and cancellations.
- In-store pickup confirmation and final balance settlement.
- Refund requests, approvals, rejections, and gateway executions.
- Manual inventory adjustments (`InventoryAdjustments`) and stock releases.
- Private attachment downloads by staff (`DesignAttachments`).
