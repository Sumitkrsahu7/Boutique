import { getDbPool, sql } from "./pool";
import { incrementMetric, logger } from "@/backend/config/logger";

export type IsolationMode = "READ_COMMITTED" | "SERIALIZABLE" | "REPEATABLE_READ";

export interface TransactionOptions {
  isolation?: IsolationMode;
  maxRetries?: number;
  deadlineMs?: number;
  retrySafe?: boolean;
  operationName?: string;
}

export class AppDatabaseError extends Error {
  public readonly code:
    | "INSUFFICIENT_STOCK"
    | "SLOT_UNAVAILABLE"
    | "CONFLICT"
    | "CONSTRAINT_VIOLATION"
    | "NOT_FOUND"
    | "ACCOUNT_LOCKED"
    | "CONSENT_REQUIRED"
    | "ONBOARDING_ALREADY_COMPLETED"
    | "EMAIL_ACCOUNT_CONFLICT"
    | "EMPTY_CART"
    | "DB_BUSY"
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

  const topNum =
    typeof err === "object" && err !== null && "number" in err
      ? Number((err as { number: unknown }).number)
      : undefined;
  const origNum =
    typeof err === "object" && err !== null && "originalError" in err
      ? Number((err as { originalError?: { number?: unknown } }).originalError?.number)
      : undefined;
  const num = Number.isFinite(topNum) ? topNum : Number.isFinite(origNum) ? origNum : undefined;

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
  if (num === 1205 || num === 1222) {
    return new AppDatabaseError(
      "DB_BUSY",
      "Database concurrency conflict exceeded retries. Please retry shortly.",
    );
  }

  logger.error("unmapped_sql_error", err, { sqlErrorNumber: num });
  return new AppDatabaseError("DB_ERROR", "An unexpected database error occurred.");
}

const DEADLOCK_ERROR_NUMBER = 1205;
const DEFAULT_MAX_DEADLOCK_RETRIES = 4;
const DEFAULT_DEADLOCK_DEADLINE_MS = 20_000;
const BASE_BACKOFF_MS = 35;
const MAX_BACKOFF_CAP_MS = 600;

export function isRetryableDeadlockError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  if ("number" in err && Number((err as { number: unknown }).number) === DEADLOCK_ERROR_NUMBER) {
    return true;
  }
  const orig = (err as { originalError?: { number?: unknown } }).originalError;
  if (orig && Number(orig.number) === DEADLOCK_ERROR_NUMBER) {
    return true;
  }
  return false;
}

export function computeJitteredBackoffMs(attemptIndex: number): number {
  const exp = Math.min(MAX_BACKOFF_CAP_MS, BASE_BACKOFF_MS * 2 ** attemptIndex);
  return Math.max(10, Math.floor(Math.random() * exp));
}

export async function withTransaction<T>(
  fn: (tx: sql.Transaction) => Promise<T>,
  isolationOrOptions: IsolationMode | TransactionOptions = "READ_COMMITTED",
): Promise<T> {
  const opts: TransactionOptions =
    typeof isolationOrOptions === "string" ? { isolation: isolationOrOptions } : isolationOrOptions;
  const isolation = opts.isolation ?? "READ_COMMITTED";
  const maxRetries =
    opts.retrySafe === false ? 0 : (opts.maxRetries ?? DEFAULT_MAX_DEADLOCK_RETRIES);
  const deadlineAt = Date.now() + (opts.deadlineMs ?? DEFAULT_DEADLOCK_DEADLINE_MS);
  const operationName = opts.operationName ?? "sql_transaction";

  const pool = await getDbPool();

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const attemptStarted = Date.now();
    const tx = new sql.Transaction(pool);
    let begun = false;

    try {
      await tx.begin(toIsolationConstant(isolation));
      begun = true;
      const result = await fn(tx);
      await tx.commit();
      const durationMs = Date.now() - attemptStarted;
      if (durationMs > 2500) {
        logger.warn("slow_sql_transaction", { operationName, durationMs, isolation, attempt });
      }
      return result;
    } catch (err) {
      if (begun) {
        try {
          await tx.rollback();
        } catch (rbErr) {
          const msg = rbErr instanceof Error ? rbErr.message : "";
          if (!msg.includes("aborted") && !msg.includes("never started")) {
            logger.error("sql_tx_rollback_failed", rbErr, { operationName });
          }
        }
      }

      if (isRetryableDeadlockError(err)) {
        const remainingMs = deadlineAt - Date.now();
        if (attempt < maxRetries && remainingMs > 25) {
          const delayMs = Math.min(computeJitteredBackoffMs(attempt), remainingMs - 10);
          incrementMetric("db.deadlock.retries");
          logger.warn("sql_deadlock_retry", {
            operationName,
            attempt: attempt + 1,
            maxRetries,
            delayMs,
            isolation,
          });
          await new Promise((r) => setTimeout(r, delayMs));
          continue;
        }
        incrementMetric("db.deadlock.exhausted");
        logger.error("sql_deadlock_exhausted", err, {
          operationName,
          attempts: attempt + 1,
          isolation,
        });
        throw mapSqlError(err);
      }

      incrementMetric("db.tx.failed");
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
