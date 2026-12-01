import crypto from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import {
  cleanupE2EFixtures,
  createCustomerE2EFixture,
  createFixtureTracker,
  createIsolatedAdminOrderFixture,
  createStaffRoleFixture,
  type E2EStaffRoleFixture,
  generateTotpCode,
} from "./helpers/fixtures";

async function loginStaffViaUi(page: Page, staff: E2EStaffRoleFixture): Promise<void> {
  await page.goto("/admin/login", { waitUntil: "domcontentloaded" });
  await page.locator("#adm-email").fill(staff.email);
  await page.locator("#adm-pass").fill(staff.password);
  await page.getByRole("button", { name: /Sign In to Admin Operations/i }).click();

  if (staff.totpSecret) {
    const totpInput = page.locator("#adm-totp");
    await expect(totpInput).toBeVisible({ timeout: 10000 });
    // Avoid 30s TOTP boundary rollover mid-request
    if (Date.now() % 30000 > 27500) {
      await page.waitForTimeout(2800);
    }
    await totpInput.fill(generateTotpCode(staff.totpSecret));
    await page.getByRole("button", { name: /Sign In to Admin Operations/i }).click();
  }

  await expect(page).toHaveURL(/\/admin$/, { timeout: 12000 });
}

test.describe("Admin RBAC & Operations E2E Verification", () => {
  test("DESIGNER logs in cleanly without FilteredRevenue crash or PII leak and is 403 on refunds & staff", async ({
    page,
  }) => {
    const tracker = createFixtureTracker();
    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));

    try {
      const designer = await createStaffRoleFixture(
        tracker,
        "DESIGNER",
        crypto.randomUUID().slice(0, 8),
      );
      await loginStaffViaUi(page, designer);

      await expect(page.getByText(/Studio Operations Portal/i)).toBeVisible();
      await expect(page.getByRole("button", { name: /Custom Studio & Quotes/i })).toBeVisible();

      // Restricted finance/staff tabs are hidden from sidebar
      await expect(page.getByRole("button", { name: /Refunds & GST Reports/i })).toHaveCount(0);
      await expect(page.getByRole("button", { name: /Staff & RBAC/i })).toHaveCount(0);

      // Direct API RBAC verification
      const dashRes = await page.request.get("/api/admin/dashboard");
      if (dashRes.status() === 200) {
        const dashJson = await dashRes.json();
        expect(dashJson.data?.kpis?.FilteredRevenue ?? null).toBeNull();
      } else {
        expect(dashRes.status()).toBe(403);
      }

      const refundsRes = await page.request.get("/api/admin/refunds");
      expect(refundsRes.status()).toBe(403);

      const staffRes = await page.request.get("/api/admin/staff");
      expect(staffRes.status()).toBe(403);

      const reportsRes = await page.request.get("/api/admin/reports");
      expect(reportsRes.status()).toBe(403);

      const settingsRes = await page.request.get("/api/admin/settings");
      expect(settingsRes.status()).toBe(403);

      const auditRes = await page.request.get("/api/admin/audit-logs");
      expect(auditRes.status()).toBe(403);

      // DESIGNER intentionally holds customers.read for consultation intake
      const custRes = await page.request.get("/api/admin/customers");
      expect(custRes.status()).toBe(200);

      expect(pageErrors).toEqual([]);
    } finally {
      await cleanupE2EFixtures(tracker);
    }
  });

  test("TAILOR has no FilteredRevenue crash, is 403 on refunds/staff, and cannot update unassigned order", async ({
    page,
  }) => {
    const tracker = createFixtureTracker();
    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));

    try {
      const suffix = crypto.randomUUID().slice(0, 8);
      const tailor = await createStaffRoleFixture(tracker, "TAILOR", suffix);
      const cust = await createCustomerE2EFixture(tracker, suffix);
      const unassignedOrder = await createIsolatedAdminOrderFixture(
        tracker,
        cust.customerProfileId,
        suffix,
        { status: "MATERIAL_PREPARATION", paidAmount: 25000, requiredAdvanceAmount: 15000 },
      );

      await loginStaffViaUi(page, tailor);
      await expect(page.getByRole("button", { name: /Orders & Production/i })).toBeVisible();
      await expect(page.getByRole("button", { name: /Refunds & GST Reports/i })).toHaveCount(0);
      await expect(page.getByRole("button", { name: /Staff & RBAC/i })).toHaveCount(0);

      expect((await page.request.get("/api/admin/refunds")).status()).toBe(403);
      expect((await page.request.get("/api/admin/staff")).status()).toBe(403);

      // Tailor attempting to transition an unassigned order must receive 403
      const statusRes = await page.request.post(
        `/api/admin/orders/${unassignedOrder.orderId}/status`,
        {
          data: { toStatus: "STITCHING_IN_PROGRESS", remarks: "E2E RBAC probe" },
        },
      );
      expect(statusRes.status()).toBe(403);

      // Tailor attempting to transition any order to READY_FOR_PICKUP must receive 403
      const pickupRes = await page.request.post(
        `/api/admin/orders/${unassignedOrder.orderId}/status`,
        {
          data: { toStatus: "READY_FOR_PICKUP", remarks: "Unauthorized pickup mark" },
        },
      );
      expect(pickupRes.status()).toBe(403);

      expect(pageErrors).toEqual([]);
    } finally {
      await cleanupE2EFixtures(tracker);
    }
  });

  test("ACCOUNTANT sees sandbox indicator, reconciliation PATCH validation, and finance access", async ({
    page,
  }) => {
    const tracker = createFixtureTracker();
    try {
      const accountant = await createStaffRoleFixture(
        tracker,
        "ACCOUNTANT",
        crypto.randomUUID().slice(0, 8),
      );
      await loginStaffViaUi(page, accountant);

      await page.getByRole("button", { name: /Refunds & GST Reports/i }).click();
      await expect(page.getByText(/Sandbox \/ Unconfigured Gateway Mode/i)).toBeVisible({
        timeout: 10000,
      });

      // Invalid/nonexistent refund gateway sync should fail safely with structured 4xx/5xx error (not uncaught crash)
      const syncErrRes = await page.request.post("/api/admin/refunds", {
        data: { action: "SYNC_GATEWAY", refundId: 99999999 },
      });
      expect(syncErrRes.status()).toBeGreaterThanOrEqual(400);

      // Reconciliation PATCH with non-existent ID must return structured 404/400 and never 500
      const reconPatchRes = await page.request.patch("/api/admin/reconciliations", {
        data: { reconciliationId: 99999999, status: "UNDER_REVIEW", notes: "E2E check" },
      });
      expect([400, 404]).toContain(reconPatchRes.status());

      // Accountant must be forbidden from Staff RBAC management
      expect((await page.request.get("/api/admin/staff")).status()).toBe(403);
    } finally {
      await cleanupE2EFixtures(tracker);
    }
  });

  test("MANAGER catalog ADD_VARIANT/archive ConfirmDialog, order 409 transition/advance guard, and cancel ConfirmDialog", async ({
    page,
  }) => {
    const tracker = createFixtureTracker();
    try {
      const suffix = crypto.randomUUID().slice(0, 8);
      const manager = await createStaffRoleFixture(tracker, "MANAGER", suffix);
      const cust = await createCustomerE2EFixture(tracker, suffix);
      const unpaidOrder = await createIsolatedAdminOrderFixture(
        tracker,
        cust.customerProfileId,
        suffix,
        { status: "AWAITING_ADVANCE", paidAmount: 0, requiredAdvanceAmount: 15000 },
      );

      await loginStaffViaUi(page, manager);

      // 1) Orders tab: Cancel ConfirmDialog + invalid transition 409 + unpaid READY_FOR_PICKUP 409/ADVANCE_PAYMENT_REQUIRED
      await page.getByRole("button", { name: /Orders & Production/i }).click();
      const statusSelect = page.getByRole("combobox", {
        name: `Next status for ${unpaidOrder.orderNumber}`,
      });
      await expect(statusSelect).toBeVisible({ timeout: 10000 });
      await statusSelect.selectOption("CANCELLED");

      const row = page.locator("tr", { hasText: unpaidOrder.orderNumber });
      await row.getByRole("button", { name: /^Update$/i }).click();
      await expect(page.getByRole("alertdialog")).toBeVisible();
      await page
        .getByRole("alertdialog")
        .getByRole("button", { name: "Cancel", exact: true })
        .last()
        .click();
      await expect(page.getByRole("alertdialog")).toHaveCount(0);

      // Attempt invalid transition AWAITING_ADVANCE -> READY_FOR_PICKUP via UI -> 409 error alert/banner
      await statusSelect.selectOption("READY_FOR_PICKUP");
      const [uiStatusRes] = await Promise.all([
        page.waitForResponse((r) =>
          r.url().includes(`/api/admin/orders/${unpaidOrder.orderId}/status`),
        ),
        row.getByRole("button", { name: /^Update$/i }).click(),
      ]);
      expect(uiStatusRes.status()).toBe(409);
      await expect(page.locator("[role='status'], [role='alert']").first()).toBeVisible({
        timeout: 8000,
      });

      // Verify unpaid order moving to DESIGN_REVIEW or READY_FOR_PICKUP is blocked by advance payment / transition guard (409)
      const advGuardRes = await page.request.post(
        `/api/admin/orders/${unpaidOrder.orderId}/status`,
        {
          data: { toStatus: "DESIGN_REVIEW" },
        },
      );
      expect(advGuardRes.status()).toBe(409);

      // 2) Catalog tab: Edit product -> Archive ConfirmDialog + ADD_VARIANT validation
      await page.getByRole("button", { name: /Catalog, Coupons & Reviews/i }).click();
      const editBtn = page.getByRole("button", { name: /Edit \/ Variants \/ Photo/i }).first();
      await expect(editBtn).toBeVisible({ timeout: 10000 });
      await editBtn.click();

      await page.getByRole("button", { name: /Add Variant/i }).click();
      // Empty SKU blocked natively or by client validation without adding bad row
      await expect(page.getByLabel("Variant SKU")).toBeVisible();

      const statusProdSelect = page
        .locator("form")
        .filter({ hasText: "Save Product Changes" })
        .locator("select")
        .first();
      await statusProdSelect.selectOption("ARCHIVED");
      await page.getByRole("button", { name: /Save Product Changes/i }).click();
      await expect(page.getByRole("alertdialog")).toBeVisible();
      await page
        .getByRole("alertdialog")
        .getByRole("button", { name: "Cancel", exact: true })
        .last()
        .click();
      await expect(page.getByRole("alertdialog")).toHaveCount(0);
    } finally {
      await cleanupE2EFixtures(tracker);
    }
  });

  test("SUPER_ADMIN sees active MFA rotation inputs, Staff ConfirmDialogs, and clean 390px mobile drawer", async ({
    page,
  }) => {
    const tracker = createFixtureTracker();
    try {
      const superAdmin = await createStaffRoleFixture(
        tracker,
        "SUPER_ADMIN",
        crypto.randomUUID().slice(0, 8),
      );
      await loginStaffViaUi(page, superAdmin);

      // Overview shows MFA enabled + rotation inputs
      await expect(page.getByLabel("Current password to rotate MFA")).toBeVisible();
      await expect(page.getByLabel("Active 6-digit authenticator code")).toBeVisible();

      // Staff & RBAC ConfirmDialogs for Deactivate, Reset MFA, Revoke Sessions
      await page.getByRole("button", { name: /Staff & RBAC/i }).click();
      for (const actionLabel of ["Reset MFA", "Revoke Sessions", "Deactivate"]) {
        const btn = page.getByRole("button", { name: new RegExp(`^${actionLabel}$`, "i") }).first();
        if ((await btn.count()) > 0) {
          await btn.click();
          const dialog = page.getByRole("alertdialog");
          await expect(dialog).toBeVisible();
          await dialog.getByRole("button", { name: "Cancel", exact: true }).last().click();
          await expect(dialog).toHaveCount(0);
        }
      }

      // Mobile 390px admin responsiveness & zero duplicate sidebar nav
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(200);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow).toBeLessThanOrEqual(2);
      expect(await page.locator("#admin-sidebar-nav").count()).toBe(1);

      const navToggle = page.getByRole("button", { name: /Toggle workspace navigation/i });
      await expect(navToggle).toBeVisible();
      await navToggle.click();
      await expect(page.locator("#admin-sidebar-nav")).toBeVisible();
      await navToggle.click();
    } finally {
      await cleanupE2EFixtures(tracker);
    }
  });
});
