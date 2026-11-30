import { getDbPool, sql } from "./pool";
import { logger } from "@/backend/config/logger";

export type IsolationMode = "READ_COMMITTED" | "SERIALIZABLE" | "REPEATABLE_READ";

export class AppDatabaseError extends Error {
  public readonly code:
    | "INSUFFICIENT_STOCK"
    | "SLOT_UNAVAILABLE"
    | "CONFLICT"
    | "CONSTRAINT_VIOLATION"
    | "NOT_FOUND"
    | "ACCOUNT_LOCKED"
    | "CONSENT_REQUIRED"
    | "EMPTY_CART"
    | "DB_ERROR";

  constructor(code: AppDatabaseError["code"], message: string) {
    super(message);
    this.name = "AppDatabaseError";
    this.code = code;
  }
}

function toIsolationConstant(mode: IsolationMode): number {
  switch (mode) {
    case "SERIALIZABLE":
      return sql.ISOLATION_LEVEL.SERIALIZABLE;
    case "REPEATABLE_READ":
      return sql.ISOLATION_LEVEL.REPEATABLE_READ;
    case "READ_COMMITTED":
    default:
      return sql.ISOLATION_LEVEL.READ_COMMITTED;
  }
}

export function mapSqlError(err: unknown): AppDatabaseError {
  if (err instanceof AppDatabaseError) return err;

  const num =
    typeof err === "object" && err !== null && "number" in err
      ? Number((err as { number: unknown }).number)
      : undefined;

  if (num === 50001) {
    return new AppDatabaseError(
      "INSUFFICIENT_STOCK",
      "Requested quantity exceeds available inventory.",
    );
  }
  if (num === 50002) {
    return new AppDatabaseError(
      "SLOT_UNAVAILABLE",
      "Selected appointment slot is no longer available.",
    );
  }
  if (num === 50003 || num === 50005) {
    return new AppDatabaseError("NOT_FOUND", "Requested record was not found.");
  }
  if (num === 2601 || num === 2627) {
    return new AppDatabaseError("CONFLICT", "A conflicting record already exists.");
  }
  if (num === 547) {
    return new AppDatabaseError(
      "CONSTRAINT_VIOLATION",
      "Database integrity constraint prevented this change.",
    );
  }

  logger.error("unmapped_sql_error", err, { sqlErrorNumber: num });
  return new AppDatabaseError("DB_ERROR", "An unexpected database error occurred.");
}

const DEADLOCK_ERROR_NUMBER = 1205;
const MAX_DEADLOCK_RETRIES = 2;

export async function withTransaction<T>(
  fn: (tx: sql.Transaction) => Promise<T>,
  isolation: IsolationMode = "READ_COMMITTED",
): Promise<T> {
  const pool = await getDbPool();

  for (let attempt = 0; attempt <= MAX_DEADLOCK_RETRIES; attempt++) {
    const tx = new sql.Transaction(pool);
    let begun = false;

    try {
      await tx.begin(toIsolationConstant(isolation));
      begun = true;
      const result = await fn(tx);
      await tx.commit();
      return result;
    } catch (err) {
      if (begun) {
        try {
          await tx.rollback();
        } catch (rbErr) {
          const msg = rbErr instanceof Error ? rbErr.message : "";
          if (!msg.includes("aborted") && !msg.includes("never started")) {
            logger.error("sql_tx_rollback_failed", rbErr);
          }
        }
      }
      const sqlNum =
        typeof err === "object" && err !== null && "number" in err
          ? Number((err as { number: unknown }).number)
          : undefined;
      if (sqlNum === DEADLOCK_ERROR_NUMBER && attempt < MAX_DEADLOCK_RETRIES) {
        logger.warn("sql_deadlock_retry", { attempt: attempt + 1, isolation });
        await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
        continue;
      }
      if (
        err instanceof Error &&
        "preserveDomainError" in err &&
        (err as { preserveDomainError?: boolean }).preserveDomainError === true
      ) {
        throw err;
      }
      throw mapSqlError(err);
    }
  }

  throw new AppDatabaseError("DB_ERROR", "Transaction failed after deadlock retries.");
}
