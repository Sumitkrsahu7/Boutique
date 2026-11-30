import fs from "node:fs";
import path from "node:path";

const APPROVED_TEST_DB_NAME = "BoutiqueStudioDB_Test";

/**
 * Loads `.env.local` for local scripts and integration tests WITHOUT overwriting
 * any environment variables already supplied by the caller/shell (e.g., DB_SERVER, DB_NAME, DB_USER, DB_PASSWORD).
 */
export function loadEnvLocalPreservingOverrides(
  envFilePath: string = path.resolve(process.cwd(), ".env.local"),
): void {
  if (!fs.existsSync(envFilePath)) {
    return;
  }

  const raw = fs.readFileSync(envFilePath, "utf8");
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }

    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) {
      continue;
    }

    const key = line
      .slice(0, eqIdx)
      .replace(/^export\s+/i, "")
      .trim();
    if (!key || process.env[key] !== undefined) {
      continue;
    }

    let value = line.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

/**
 * Hard safety guard preventing integration test suites from accidentally mutating
 * local `BoutiqueStudioDB` or remote MonsterASP/production databases.
 */
export function assertIsolatedTestDatabase(): void {
  const dbName = (process.env.DB_NAME ?? "").trim();
  const dbServer = (process.env.DB_SERVER ?? "localhost").trim().toLowerCase();

  if (dbName !== APPROVED_TEST_DB_NAME) {
    throw new Error(
      `REFUSED INTEGRATION RUN: DB_NAME must be "${APPROVED_TEST_DB_NAME}" (got "${dbName || "<empty>"}"). Never run integration tests against BoutiqueStudioDB or production.`,
    );
  }

  if (
    dbServer.includes("databaseasp.net") ||
    dbServer.includes("database.windows.net") ||
    !["localhost", "127.0.0.1", "::1", "."].includes(dbServer)
  ) {
    throw new Error(
      `REFUSED INTEGRATION RUN: DB_SERVER must target local isolated test SQL Server (got "${dbServer}"). Override DB_SERVER/DB_USER/DB_PASSWORD/DB_TRUST_SERVER_CERT explicitly when .env.local targets remote hosts.`,
    );
  }
}
