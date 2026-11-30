import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import sql from "mssql";

function loadLocalEnv(): void {
  const envLocalPath = path.resolve(process.cwd(), ".env.local");
  if (fs.existsSync(envLocalPath) && typeof process.loadEnvFile === "function") {
    process.loadEnvFile(envLocalPath);
  }
}

function splitBatches(sqlText: string): string[] {
  return sqlText
    .split(/^\s*GO\s*;?\s*$/gim)
    .map((b) => b.trim())
    .filter((b) => b.length > 0);
}

function sha256(content: string): string {
  return crypto.createHash("sha256").update(content, "utf8").digest("hex");
}

async function createMigrationPool(): Promise<sql.ConnectionPool> {
  const server = process.env.MIGRATION_DB_SERVER ?? process.env.DB_SERVER ?? "localhost";
  const port = Number(process.env.DB_PORT ?? "1433");
  const database = process.env.DB_NAME ?? "BoutiqueStudioDB";
  const user = process.env.MIGRATION_DB_USER ?? process.env.DB_USER;
  const password = process.env.MIGRATION_DB_PASSWORD ?? process.env.DB_PASSWORD;
  const useTrustedEnv = !user || !password;

  if (useTrustedEnv) {
    throw new Error(
      "Set MIGRATION_DB_USER/MIGRATION_DB_PASSWORD (or DB_USER/DB_PASSWORD) in .env.local before running migrations.",
    );
  }

  const isLocalSqlServer = ["localhost", "127.0.0.1", "::1", "."].includes(
    server.trim().toLowerCase(),
  );
  const encrypt = (process.env.DB_ENCRYPT ?? "true") === "true";
  const trustServerCertificate =
    (process.env.DB_TRUST_SERVER_CERT ?? (isLocalSqlServer ? "true" : "false")) === "true";

  if (process.env.NODE_ENV === "production") {
    if (!encrypt) {
      throw new Error("DB_ENCRYPT must be true for production migrations.");
    }
    if (trustServerCertificate && !isLocalSqlServer) {
      throw new Error("DB_TRUST_SERVER_CERT must be false for non-local SQL Server in production.");
    }
  }

  const pool = new sql.ConnectionPool({
    server,
    port: process.env.DB_INSTANCE ? undefined : port,
    database,
    user,
    password,
    requestTimeout: 60000,
    options: {
      encrypt,
      trustServerCertificate,
      instanceName: process.env.DB_INSTANCE || undefined,
      enableArithAbort: true,
    },
  });

  return pool.connect();
}

async function runUp(pool: sql.ConnectionPool): Promise<void> {
  const migrationsDir = path.resolve(process.cwd(), "database", "migrations");
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  await pool.request().query(`
    IF OBJECT_ID(N'dbo.SchemaMigrations', N'U') IS NULL
    CREATE TABLE dbo.SchemaMigrations (
        MigrationId  VARCHAR(100) NOT NULL PRIMARY KEY,
        Checksum     CHAR(64)     NOT NULL,
        AppliedAtUtc DATETIME2(3) NOT NULL CONSTRAINT DF_SchemaMigrations_Applied DEFAULT SYSUTCDATETIME()
    );
  `);

  const appliedRows = await pool
    .request()
    .query<{ MigrationId: string; Checksum: string }>(
      "SELECT MigrationId, Checksum FROM dbo.SchemaMigrations",
    );
  const appliedMap = new Map(appliedRows.recordset.map((r) => [r.MigrationId, r.Checksum]));

  for (const file of files) {
    const fullPath = path.join(migrationsDir, file);
    const content = fs.readFileSync(fullPath, "utf8");
    const checksum = sha256(content);
    const existingChecksum = appliedMap.get(file);

    if (existingChecksum) {
      if (existingChecksum !== checksum) {
        throw new Error(
          `Checksum mismatch for already-applied migration ${file}. Create a new migration instead.`,
        );
      }
      console.info(`[SKIP] ${file} already applied`);
      continue;
    }

    const batches = splitBatches(content);
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      for (const batch of batches) {
        await new sql.Request(tx).batch(batch);
      }
      await new sql.Request(tx)
        .input("MigrationId", sql.VarChar(100), file)
        .input("Checksum", sql.Char(64), checksum)
        .query(
          "INSERT INTO dbo.SchemaMigrations (MigrationId, Checksum) VALUES (@MigrationId, @Checksum)",
        );
      await tx.commit();
      console.info(`[APPLIED] ${file}`);
    } catch (err) {
      await tx.rollback();
      throw err;
    }
  }
}

async function runSeed(pool: sql.ConnectionPool): Promise<void> {
  const seedsDir = path.resolve(process.cwd(), "database", "seeds");
  const files = fs
    .readdirSync(seedsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  for (const file of files) {
    const content = fs.readFileSync(path.join(seedsDir, file), "utf8");
    const batches = splitBatches(content);
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      for (const batch of batches) {
        await new sql.Request(tx).batch(batch);
      }
      await tx.commit();
      console.info(`[SEEDED] ${file}`);
    } catch (err) {
      await tx.rollback();
      throw err;
    }
  }
}

async function main(): Promise<void> {
  loadLocalEnv();
  const command = process.argv[2] ?? "up";
  const pool = await createMigrationPool();

  try {
    if (command === "up") {
      await runUp(pool);
    } else if (command === "seed") {
      await runSeed(pool);
    } else {
      throw new Error(`Unknown command: ${command}. Use 'up' or 'seed'.`);
    }
  } finally {
    await pool.close();
  }
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
