import { closeDbPool } from "@/database/connection/pool";
import { logger } from "@/backend/config/logger";
import { runReservationMaintenanceJob } from "@/database/repositories/commerce.repository";

function loadLocalEnv(): void {
  const presetDbName = process.env.DB_NAME;
  if (typeof process.loadEnvFile === "function") {
    try {
      process.loadEnvFile(".env.local");
    } catch {
      // Optional in production when env is injected by process manager
    }
  }
  if (presetDbName) {
    process.env.DB_NAME = presetDbName;
  }
}

async function main() {
  loadLocalEnv();
  const batchSizeArg = Number(process.env.MAINTENANCE_BATCH_SIZE ?? "100");
  const batchSize = Number.isInteger(batchSizeArg) && batchSizeArg >= 10 ? batchSizeArg : 100;

  try {
    const result = await runReservationMaintenanceJob({
      batchSize,
      triggerSource: "CLI_SCHEDULER",
    });
    console.info(JSON.stringify(result));
  } catch (err) {
    logger.error("cli_maintenance_job_failed", err);
    process.exitCode = 1;
  } finally {
    await closeDbPool();
  }
}

void main();
