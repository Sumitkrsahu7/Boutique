import { defineConfig, devices } from "@playwright/test";
import {
  assertIsolatedTestDatabase,
  loadEnvLocalPreservingOverrides,
} from "./src/database/connection/env-loader";

// Force isolated local test database BEFORE loading .env.local overrides
process.env.DB_SERVER = "localhost";
process.env.DB_PORT = process.env.DB_PORT || "1433";
process.env.DB_NAME = "BoutiqueStudioDB_Test";
process.env.DB_ENCRYPT = "true";
process.env.DB_TRUST_SERVER_CERT = "true";
process.env.ALLOW_DEV_OTP_CONSOLE = "false";

loadEnvLocalPreservingOverrides();
assertIsolatedTestDatabase();

const PORT = 3105;
const BASE_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: "**/*.spec.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  expect: {
    timeout: 10_000,
  },
  reporter: [["list"]],
  use: {
    baseURL: BASE_URL,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    ...devices["Desktop Chrome"],
  },
  webServer: {
    command: `npx next start -p ${PORT}`,
    url: `${BASE_URL}/api/health`,
    reuseExistingServer: false,
    timeout: 90_000,
    env: {
      ...process.env,
      NODE_ENV: "production",
      APP_URL: BASE_URL,
      DB_SERVER: "localhost",
      DB_PORT: process.env.DB_PORT || "1433",
      DB_NAME: "BoutiqueStudioDB_Test",
      DB_USER: process.env.DB_USER || "boutique_app",
      DB_PASSWORD: process.env.DB_PASSWORD || "",
      DB_POOL_MIN: "0",
      DB_ENCRYPT: "true",
      DB_TRUST_SERVER_CERT: "true",
      ALLOW_DEV_OTP_CONSOLE: "false",
      ENABLE_GOOGLE_LOGIN: "false",
      ENABLE_FACEBOOK_LOGIN: "false",
    },
  },
});
