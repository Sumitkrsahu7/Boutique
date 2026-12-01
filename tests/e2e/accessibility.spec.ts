import crypto from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import {
  cleanupE2EFixtures,
  createCustomerE2EFixture,
  createFixtureTracker,
  createStaffRoleFixture,
  createStaffSessionTokenForTest,
  type E2ECustomerFixture,
  type E2EFixtureTracker,
  type E2EStaffRoleFixture,
} from "./helpers/fixtures";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

test.describe("WCAG 2.2 AA Automated Axe-Core Audits (Rendered Storefront & Admin)", () => {
  const tracker: E2EFixtureTracker = createFixtureTracker();
  const suffix = crypto.randomBytes(3).toString("hex");
  let customer!: E2ECustomerFixture;
  let superAdmin!: E2EStaffRoleFixture;
  let designer!: E2EStaffRoleFixture;

  test.beforeAll(async () => {
    customer = await createCustomerE2EFixture(tracker, `axe-${suffix}`);
    superAdmin = await createStaffRoleFixture(tracker, "SUPER_ADMIN", `axesa${suffix}`);
    designer = await createStaffRoleFixture(tracker, "DESIGNER", `axeds${suffix}`);
  });

  test.afterAll(async () => {
    await cleanupE2EFixtures(tracker);
  });

  test("storefront public pages pass WCAG 2.2 AA axe-core scan", async ({ page }) => {
    const publicRoutes = [
      "/en",
      "/hi",
      "/en/collections",
      "/en/products/banarasi-katan-silk-saree-gold",
      "/en/cart",
      "/en/checkout",
      "/en/auth/login",
      "/en/custom-design-studio",
      "/en/appointments",
      "/admin/login",
    ];

    for (const route of publicRoutes) {
      await page.goto(route, { waitUntil: "networkidle" });
      const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
      expect(results.violations, `Axe violations on ${route}`).toEqual([]);
    }
  });

  test("authenticated Customer Account & keyboard landmarks pass WCAG 2.2 AA", async ({
    page,
    context,
  }) => {
    await context.addCookies([
      {
        name: "__boutique_cust_sid",
        value: customer.sessionToken,
        domain: "127.0.0.1",
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);

    await page.goto("/en/account", { waitUntil: "networkidle" });
    await page.locator('[role="tablist"]').waitFor();

    // Check keyboard navigation between account tabs
    const firstTab = page.locator('[role="tab"]').first();
    await firstTab.focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.locator("#account-tab-measurements")).toBeFocused();

    const accountAxe = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(accountAxe.violations, "Axe violations on /en/account").toEqual([]);
  });

  test("authenticated Admin dashboard, Finance & Catalog tabs pass WCAG 2.2 AA", async ({
    page,
    context,
  }) => {
    const token = await createStaffSessionTokenForTest(superAdmin.userId, true);
    await context.addCookies([
      {
        name: "__boutique_admin_sid",
        value: token,
        domain: "127.0.0.1",
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
    await page.goto("/admin", { waitUntil: "networkidle" });

    const overviewAxe = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(overviewAxe.violations, "Axe violations on /admin Overview").toEqual([]);

    await page
      .locator("#admin-sidebar-nav")
      .getByRole("button", { name: /Refunds & GST Reports/i })
      .click();
    await page.getByText(/Refund Approval Queue/i).waitFor();
    const financeAxe = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(financeAxe.violations, "Axe violations on /admin Finance").toEqual([]);

    await page
      .locator("#admin-sidebar-nav")
      .getByRole("button", { name: /Catalog, Coupons & Reviews/i })
      .click();
    await page.getByText(/Products, Variants & WebP Imagery/i).waitFor();
    const catalogAxe = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(catalogAxe.violations, "Axe violations on /admin Catalog").toEqual([]);
  });

  test("DESIGNER role admin overview renders without crashes or axe violations", async ({
    page,
    context,
  }) => {
    const token = await createStaffSessionTokenForTest(designer.userId, false);
    await context.addCookies([
      {
        name: "__boutique_admin_sid",
        value: token,
        domain: "127.0.0.1",
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
    await page.goto("/admin", { waitUntil: "networkidle" });

    const designerAxe = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(designerAxe.violations, "Axe violations on /admin DESIGNER").toEqual([]);
  });
});
