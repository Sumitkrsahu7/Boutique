import sql from "mssql";
import { getEnv } from "@/backend/config/env";
import { logger } from "@/backend/config/logger";

declare global {
  var __boutiqueSqlPoolPromise: Promise<sql.ConnectionPool> | undefined;
}

export function buildSqlConfig(overrides?: Partial<sql.config>): sql.config {
  const env = getEnv();

  return {
    server: env.DB_SERVER,
    port: env.DB_INSTANCE ? undefined : env.DB_PORT,
    database: env.DB_NAME,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    requestTimeout: env.DB_REQUEST_TIMEOUT_MS,
    connectionTimeout: 10000,
    pool: {
      max: env.DB_POOL_MAX,
      min: env.DB_POOL_MIN,
      idleTimeoutMillis: 30000,
    },
    options: {
      encrypt: env.DB_ENCRYPT === "true",
      trustServerCertificate: env.DB_TRUST_SERVER_CERT === "true",
      instanceName: env.DB_INSTANCE || undefined,
      enableArithAbort: true,
    },
    ...overrides,
  };
}

export async function getDbPool(): Promise<sql.ConnectionPool> {
  if (!globalThis.__boutiqueSqlPoolPromise) {
    const config = buildSqlConfig();
    if (!config.password) {
      throw new Error("DB_PASSWORD is not configured in environment.");
    }

    const pool = new sql.ConnectionPool(config);
    pool.on("error", (err) => {
      logger.error("sql_pool_error", err);
    });

    globalThis.__boutiqueSqlPoolPromise = pool.connect().catch((err) => {
      globalThis.__boutiqueSqlPoolPromise = undefined;
      logger.error("sql_pool_connect_failed", err);
      throw new Error("Database connection unavailable.");
    });
  }

  return globalThis.__boutiqueSqlPoolPromise;
}

export async function closeDbPool(): Promise<void> {
  const existing = globalThis.__boutiqueSqlPoolPromise;
  globalThis.__boutiqueSqlPoolPromise = undefined;
  if (existing) {
    const pool = await existing;
    await pool.close();
  }
}

export { sql };
