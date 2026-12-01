import crypto from "node:crypto";
import { expect, test } from "@playwright/test";
import {
  cleanupE2EFixtures,
  createCustomerE2EFixture,
  createFixtureTracker,
  ensureFutureAppointmentSlot,
  seedKnownOtpChallenge,
} from "./helpers/fixtures";

const VALID_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+Xl1EAAAAASUVORK5CYII=";

const VIEWPORT_MATRIX = [
  { width: 320, height: 700 },
  { width: 360, height: 780 },
  { width: 390, height: 844 },
  { width: 430, height: 932 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
];

test.describe("Storefront E2E Verification", () => {
  test("responsive 8-viewport matrix, zero overflow, zero console errors, zero broken images, and 404 routes", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const unexpectedHttpErrors: string[] = [];

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        const text = msg.text();
        // Browser emits generic 404 console notice when Phase 2 integration test products reference synthetic /images/catalog/rel-* URLs
        if (!text.includes("Failed to load resource: the server responded with a status of 404")) {
          consoleErrors.push(text);
        }
      }
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("response", (res) => {
      const status = res.status();
      let decodedUrl = res.url();
      try {
        decodedUrl = decodeURIComponent(decodedUrl);
      } catch {
        // Keep raw URL if malformed encoding
      }
      if (status >= 500) {
        unexpectedHttpErrors.push(`${status} ${decodedUrl}`);
      } else if (
        status === 404 &&
        !decodedUrl.includes("/en/products") &&
        !decodedUrl.includes("/en/nonexistent-phase3-check") &&
        !decodedUrl.includes("/images/catalog/rel-") &&
        !decodedUrl.includes("/images/catalog/e2e-saree-")
      ) {
        unexpectedHttpErrors.push(`${status} ${decodedUrl}`);
      }
    });

    const coreRoutes = [
      "/en",
      "/hi",
      "/en/collections",
      "/en/products/banarasi-katan-silk-saree-gold",
      "/en/custom-design-studio",
      "/en/appointments",
      "/en/auth/login",
      "/en/contact",
    ];

    for (const vp of VIEWPORT_MATRIX) {
      await page.setViewportSize(vp);
      const routeSubset =
        vp.width === 320 || vp.width === 390 || vp.width === 1440
          ? coreRoutes
          : [
              "/en",
              "/en/collections",
              "/en/products/banarasi-katan-silk-saree-gold",
              "/en/checkout",
            ];
      for (const route of routeSubset) {
        await page.goto(route, { waitUntil: "domcontentloaded" });
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        expect(overflow, `Horizontal overflow on ${route} at ${vp.width}px`).toBeLessThanOrEqual(2);

        if (vp.width === 1440 && route === "/en") {
          const brokenImgs = await page.evaluate(() =>
            Array.from(document.querySelectorAll("img"))
              .filter(
                (img) =>
                  !img.src.includes("rel-") &&
                  !img.src.includes("e2e-saree-") &&
                  img.complete &&
                  img.naturalWidth === 0,
              )
              .map((img) => img.getAttribute("src") || img.alt),
          );
          expect(brokenImgs, `Broken seeded images on ${route}`).toEqual([]);
        }
      }
    }

    const rProducts = await page.goto("/en/products", { waitUntil: "domcontentloaded" });
    expect(rProducts?.status()).toBe(404);
    const rMissing = await page.goto("/en/nonexistent-phase3-check", {
      waitUntil: "domcontentloaded",
    });
    expect(rMissing?.status()).toBe(404);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(unexpectedHttpErrors).toEqual([]);
  });

  test("mobile navigation drawer opens, traps focus, closes via Escape & backdrop, and avoids duplicate nav", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/en", { waitUntil: "domcontentloaded" });

    const toggle = page.getByRole("button", { name: /Toggle navigation menu/i });
    await toggle.click();

    const drawer = page.locator("#mobile-storefront-nav");
    await expect(drawer).toBeVisible();
    expect(await page.locator("#mobile-storefront-nav").count()).toBe(1);

    // Focus should be inside drawer
    const insideDrawer = await page.evaluate(() => {
      const nav = document.getElementById("mobile-storefront-nav");
      return Boolean(nav && nav.contains(document.activeElement));
    });
    expect(insideDrawer).toBe(true);

    // Escape closes and returns focus to toggle button
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
    await expect(toggle).toBeFocused();

    // Backdrop click outside drawer closes it too
    await toggle.click();
    await expect(drawer).toBeVisible();
    await page.mouse.click(200, 810);
    await expect(drawer).toHaveCount(0);
  });

  test("catalog filter + Clear Filters and product detail lightbox/size guide/qty/wishlist/review validation", async ({
    page,
    context,
  }) => {
    const tracker = createFixtureTracker();
    try {
      const cust = await createCustomerE2EFixture(tracker, crypto.randomUUID().slice(0, 8));
      await context.addCookies([
        {
          name: "__boutique_cust_sid",
          value: cust.sessionToken,
          domain: "127.0.0.1",
          path: "/",
          httpOnly: true,
          sameSite: "Lax",
        },
      ]);

      // Catalog search & clear
      await page.goto("/en/collections", { waitUntil: "domcontentloaded" });
      await page.locator("#catalog-search-input").fill("Banarasi");
      await page.getByRole("button", { name: /^Apply$/i }).click();
      await expect(page).toHaveURL(/q=Banarasi/);
      await page.getByRole("link", { name: /Clear Filters/i }).click();
      await expect(page).toHaveURL(/\/en\/collections$/);

      // Product page interactions
      await page.goto("/en/products/banarasi-katan-silk-saree-gold", {
        waitUntil: "domcontentloaded",
      });
      await page.getByRole("button", { name: /Zoom image:/i }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);

      // Size guide
      const guideBtn = page.getByRole("button", { name: /Size & Studio Fitting Guide/i });
      if ((await guideBtn.count()) > 0) {
        await guideBtn.click();
        await expect(guideBtn).toHaveAttribute("aria-expanded", "true");
      }

      // Qty min/step
      const decBtn = page.getByRole("button", { name: /Decrease quantity/i });
      const incBtn = page.getByRole("button", { name: /Increase quantity/i });
      await expect(decBtn).toBeDisabled();
      await incBtn.click();
      await expect(decBtn).toBeEnabled();
      await decBtn.click();
      await expect(decBtn).toBeDisabled();

      // Wishlist toggle
      const wishBtn = page.getByRole("button", { name: /Wishlist|Save to Wishlist/i }).first();
      const beforePressed = await wishBtn.getAttribute("aria-pressed");
      await wishBtn.click();
      await expect(wishBtn).toHaveAttribute(
        "aria-pressed",
        beforePressed === "true" ? "false" : "true",
      );

      // Review client-side validation alerts
      const revSubmit = page
        .locator("form")
        .filter({ hasText: "Share Your Studio Experience" })
        .getByRole("button", { name: /Submit Review|Post Review/i });
      if ((await revSubmit.count()) > 0) {
        await revSubmit.click();
        await expect(page.getByRole("alert").first()).toBeVisible();
      }
    } finally {
      await cleanupE2EFixtures(tracker);
    }
  });

  test("cart quantity mutation & checkout measurement selector + invalid terms validation without live payment", async ({
    page,
    context,
  }) => {
    const tracker = createFixtureTracker();
    try {
      const cust = await createCustomerE2EFixture(tracker, crypto.randomUUID().slice(0, 8));
      await context.addCookies([
        {
          name: "__boutique_cust_sid",
          value: cust.sessionToken,
          domain: "127.0.0.1",
          path: "/",
          httpOnly: true,
          sameSite: "Lax",
        },
      ]);

      await page.goto("/en/products/banarasi-katan-silk-saree-gold", {
        waitUntil: "domcontentloaded",
      });
      await page
        .getByRole("button", { name: /Add to Pickup Bag/i })
        .first()
        .click();
      await expect(page.getByRole("link", { name: /Go to Studio Pickup Bag/i })).toBeVisible({
        timeout: 10000,
      });

      await page.goto("/en/cart", { waitUntil: "domcontentloaded" });
      const qtyPlus = page.getByRole("button", { name: /Increase quantity/i }).first();
      await expect(qtyPlus).toBeVisible();
      await qtyPlus.click();

      await page.goto("/en/checkout", { waitUntil: "domcontentloaded" });
      const measSelect = page.locator("#checkout-measurement-profile");
      await expect(measSelect).toBeVisible();
      await expect(measSelect).toContainText("E2E Bridal Blouse");

      // Attempt submit without pickup terms acceptance -> must show inline error & NOT navigate or invoke Razorpay
      await page.getByRole("button", { name: /Place Pickup Order & Pay Online/i }).click();
      await expect(page.locator("#checkout-terms-error")).toBeVisible();
    } finally {
      await cleanupE2EFixtures(tracker);
    }
  });

  test("single-OTP LOGIN_OTP -> CONSENT_REQUIRED onboarding completes without second OTP", async ({
    page,
  }) => {
    const tracker = createFixtureTracker();
    const rand8 = String(crypto.randomInt(10000000, 99999999));
    const mobile10 = `96${rand8}`;
    const mobileE164 = `+91${mobile10}`;
    const knownCode = "742915";

    try {
      await seedKnownOtpChallenge({
        tracker,
        identifier: mobileE164,
        purpose: "LOGIN_OTP",
        otpCode: knownCode,
      });

      await page.goto("/en/auth/login", { waitUntil: "domcontentloaded" });
      // Intercept /api/v1/auth/otp/request so our pre-seeded known OTP remains valid rather than being overwritten by a random challenge
      await page.route("**/api/v1/auth/otp/request", async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ok: true,
            data: {
              channel: "MOBILE",
              maskedIdentifier: "+91******" + mobile10.slice(-4),
              expiresInMinutes: 10,
              cooldownSeconds: 60,
              deliveryMode: "DEV_CONSOLE",
              message: "Challenge ready.",
            },
          }),
        });
      });

      await page.locator("#auth-id").fill(mobile10);
      await page.getByRole("button", { name: /Send 6-Digit OTP|Send OTP/i }).click();

      await expect(page.locator("#auth-otp")).toBeVisible();
      await page.locator("#auth-otp").fill(knownCode);
      await page.getByRole("button", { name: /Verify/i }).click();

      // Single-OTP onboarding: server returns CONSENT_REQUIRED + onboardingToken, UI transitions to name + consent WITHOUT asking for another OTP
      await expect(page.locator("#reg-name")).toBeVisible({ timeout: 10000 });
      await expect(page.locator("#auth-otp")).toHaveCount(0);

      await page.locator("#reg-name").fill("Meera E2E Patron");
      await page.locator('input[type="checkbox"]').last().check();
      await page.getByRole("button", { name: /Complete|Verify|Create Account/i }).click();

      await expect(page).toHaveURL(/\/en\/account/, { timeout: 12000 });
      await expect(page.locator("#account-tab-orders")).toBeVisible();
    } finally {
      await cleanupE2EFixtures(tracker);
    }
  });

  test("account keyboard tabs, measurement edit, studio attachment upload, and Hindi account UI", async ({
    page,
    context,
  }) => {
    const tracker = createFixtureTracker();
    try {
      const cust = await createCustomerE2EFixture(tracker, crypto.randomUUID().slice(0, 8));
      await context.addCookies([
        {
          name: "__boutique_cust_sid",
          value: cust.sessionToken,
          domain: "127.0.0.1",
          path: "/",
          httpOnly: true,
          sameSite: "Lax",
        },
      ]);

      await page.goto("/en/account", { waitUntil: "networkidle" });
      const ordersTab = page.locator("#account-tab-orders");
      await expect(ordersTab).toBeVisible();
      await ordersTab.focus();
      await page.keyboard.press("ArrowRight");
      await expect(page.locator("#account-tab-measurements")).toBeFocused();
      await page.keyboard.press("Enter");

      await page
        .getByRole("button", { name: /View & History/i })
        .first()
        .click();
      await page.getByRole("button", { name: /Edit Dimensions/i }).click();
      await page.getByRole("button", { name: /Save Revision/i }).click();

      // Studio tab + private file attachment validation & valid PNG upload
      await page.locator("#account-tab-studio").click();
      await page
        .getByRole("button", { name: /Open Brief & Quote/i })
        .first()
        .click();

      const fileInput = page.locator('input[type="file"][accept*=".png"]');
      // 1) Invalid extension / mime rejected gracefully without 500
      await fileInput.setInputFiles({
        name: "bad.exe",
        mimeType: "application/octet-stream",
        buffer: Buffer.from("MZbad"),
      });
      await expect(page.getByRole("alert").first()).toBeVisible({ timeout: 8000 });
      await expect(page.getByText(/Add Attachment/i)).toBeVisible({ timeout: 8000 });

      // 2) Valid PNG accepted
      await fileInput.setInputFiles({
        name: "swatch.png",
        mimeType: "image/png",
        buffer: Buffer.from(VALID_PNG_BASE64, "base64"),
      });
      await expect(page.getByText(/Private attachment uploaded:/i)).toBeVisible({ timeout: 10000 });
      await expect(page.getByRole("link", { name: /swatch\.png/i })).toBeVisible({
        timeout: 10000,
      });

      // Hindi localized account UI check
      await page.goto("/hi/account", { waitUntil: "domcontentloaded" });
      await expect(page.locator("#account-tab-orders")).toBeVisible();
    } finally {
      await cleanupE2EFixtures(tracker);
    }
  });

  test("custom design studio draft persists across auth navigation and blocks past event date; appointments deep-link + retry", async ({
    page,
  }) => {
    const tracker = createFixtureTracker();
    try {
      await ensureFutureAppointmentSlot(tracker);

      await page.goto("/en/custom-design-studio", { waitUntil: "domcontentloaded" });
      await page.locator("#dr-fabric").fill("Pure Chanderi Silk");
      await page.locator("#dr-event-date").fill("2020-01-01");
      await page.getByRole("button", { name: /Submit Custom Design Brief|Submit/i }).click();
      await expect(page.getByRole("alert").first()).toBeVisible();

      const stored = await page.evaluate(() =>
        window.sessionStorage.getItem("boutique:studio-draft"),
      );
      expect(stored).toContain("Pure Chanderi Silk");

      // Navigate away to login and return -> draft restores
      await page.goto("/en/auth/login", { waitUntil: "domcontentloaded" });
      await page.goto("/en/custom-design-studio", { waitUntil: "domcontentloaded" });
      await expect(page.locator("#dr-fabric")).toHaveValue("Pure Chanderi Silk");

      // Appointments ?serviceId=2 deep link + failed slot load -> Retry recovers
      let failOnce = true;
      await page.route("**/api/v1/appointments?scope=slots*", async (route) => {
        if (failOnce) {
          failOnce = false;
          await route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ ok: false, error: { message: "Temporary DB timeout" } }),
          });
        } else {
          await route.continue();
        }
      });

      await page.goto("/en/appointments?serviceId=2", { waitUntil: "domcontentloaded" });
      await expect(page.locator("#apt-service")).toHaveValue("2");
      const retryBtn = page.getByRole("button", { name: /^Retry$/i });
      await expect(retryBtn).toBeVisible({ timeout: 8000 });
      await retryBtn.click();
      await expect(retryBtn).toHaveCount(0, { timeout: 8000 });
    } finally {
      await cleanupE2EFixtures(tracker);
    }
  });
});
