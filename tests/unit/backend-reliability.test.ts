import { describe, expect, it, vi } from "vitest";
import { classifyGatewayError } from "@/backend/integrations/razorpay";
import {
  getCorrelationContext,
  getCorrelationId,
  runWithCorrelation,
} from "@/backend/config/request-context";

const txBehaviorState = {
  attempts: [] as Array<{ action: "commit" | "fail"; err?: unknown }>,
  beginCount: 0,
  rollbackCount: 0,
  commitCount: 0,
};

vi.mock("@/database/connection/pool", () => {
  class MockTransaction {
    async begin() {
      txBehaviorState.beginCount += 1;
    }
    async commit() {
      txBehaviorState.commitCount += 1;
    }
    async rollback() {
      txBehaviorState.rollbackCount += 1;
    }
  }
  return {
    getDbPool: vi.fn(async () => ({})),
    sql: {
      Transaction: MockTransaction,
      ISOLATION_LEVEL: {
        READ_COMMITTED: 2,
        REPEATABLE_READ: 3,
        SERIALIZABLE: 4,
      },
    },
  };
});

import {
  AppDatabaseError,
  computeJitteredBackoffMs,
  isRetryableDeadlockError,
  mapSqlError,
  withTransaction,
} from "@/database/connection/tx";

describe("Backend Reliability Unit Guarantees", () => {
  it("identifies SQL Server deadlock error 1205 at top-level or originalError", () => {
    expect(isRetryableDeadlockError({ number: 1205 })).toBe(true);
    expect(isRetryableDeadlockError({ originalError: { number: 1205 } })).toBe(true);
    expect(isRetryableDeadlockError({ number: 547 })).toBe(false);
    expect(isRetryableDeadlockError({ originalError: { number: 2627 } })).toBe(false);
    expect(isRetryableDeadlockError(null)).toBe(false);
    expect(isRetryableDeadlockError(new Error("timeout"))).toBe(false);
  });

  it("computes bounded jittered exponential backoff within expected ceilings", () => {
    for (let attempt = 0; attempt < 6; attempt++) {
      for (let sample = 0; sample < 20; sample++) {
        const delay = computeJitteredBackoffMs(attempt);
        expect(delay).toBeGreaterThanOrEqual(10);
        expect(delay).toBeLessThanOrEqual(600);
      }
    }
  });

  it("maps SQL error numbers to structured AppDatabaseError codes accurately", () => {
    expect(mapSqlError({ number: 50001 }).code).toBe("INSUFFICIENT_STOCK");
    expect(mapSqlError({ number: 50002 }).code).toBe("SLOT_UNAVAILABLE");
    expect(mapSqlError({ number: 50003 }).code).toBe("NOT_FOUND");
    expect(mapSqlError({ number: 2627 }).code).toBe("CONFLICT");
    expect(mapSqlError({ number: 547 }).code).toBe("CONSTRAINT_VIOLATION");
    expect(mapSqlError({ number: 1205 }).code).toBe("DB_BUSY");
    expect(mapSqlError({ number: 1222 }).code).toBe("DB_BUSY");
    expect(mapSqlError({ number: 99999 }).code).toBe("DB_ERROR");
  });

  it("retries SQL 1205 deadlocks cleanly and succeeds when contention clears", async () => {
    txBehaviorState.beginCount = 0;
    txBehaviorState.rollbackCount = 0;
    txBehaviorState.commitCount = 0;

    let call = 0;
    const out = await withTransaction(
      async () => {
        call += 1;
        if (call === 1) {
          throw Object.assign(new Error("Transaction (Process ID 52) was deadlocked"), {
            number: 1205,
          });
        }
        return "committed-after-retry";
      },
      { isolation: "SERIALIZABLE", maxRetries: 3, operationName: "unit_deadlock_recover" },
    );

    expect(out).toBe("committed-after-retry");
    expect(call).toBe(2);
    expect(txBehaviorState.rollbackCount).toBe(1);
    expect(txBehaviorState.commitCount).toBe(1);
  });

  it("exhausts retries on persistent 1205 deadlock and throws DB_BUSY", async () => {
    txBehaviorState.beginCount = 0;
    txBehaviorState.rollbackCount = 0;
    txBehaviorState.commitCount = 0;

    let calls = 0;
    await expect(
      withTransaction(
        async () => {
          calls += 1;
          throw { originalError: { number: 1205 } };
        },
        { isolation: "SERIALIZABLE", maxRetries: 2, operationName: "unit_deadlock_exhaust" },
      ),
    ).rejects.toMatchObject({
      name: "AppDatabaseError",
      code: "DB_BUSY",
    } satisfies Partial<AppDatabaseError>);

    expect(calls).toBe(3); // initial attempt + 2 retries
    expect(txBehaviorState.rollbackCount).toBe(3);
    expect(txBehaviorState.commitCount).toBe(0);
  });

  it("respects retrySafe: false and skips deadlock retries", async () => {
    let calls = 0;
    await expect(
      withTransaction(
        async () => {
          calls += 1;
          throw { number: 1205 };
        },
        { retrySafe: false, maxRetries: 3 },
      ),
    ).rejects.toMatchObject({ code: "DB_BUSY" });
    expect(calls).toBe(1);
  });

  it("does not retry non-deadlock constraint violations", async () => {
    let calls = 0;
    await expect(
      withTransaction(async () => {
        calls += 1;
        throw { number: 547 };
      }),
    ).rejects.toMatchObject({ code: "CONSTRAINT_VIOLATION" });
    expect(calls).toBe(1);
  });

  it("classifies ambiguous gateway timeouts/5xx, 429 rate limits, duplicates, and definitive 4xx rejections", () => {
    expect(classifyGatewayError({ isGatewayTimeout: true })).toMatchObject({
      isAmbiguous: true,
      isRateLimited: false,
      isDuplicateRefund: false,
    });
    expect(classifyGatewayError({ isAmbiguousResponse: true })).toMatchObject({
      isAmbiguous: true,
      isRateLimited: false,
      isDuplicateRefund: false,
    });
    expect(classifyGatewayError({ statusCode: 504 }).isAmbiguous).toBe(true);
    expect(classifyGatewayError({ statusCode: 429 })).toMatchObject({
      isAmbiguous: false,
      isRateLimited: true,
      isDuplicateRefund: false,
    });
    expect(classifyGatewayError({ code: "ETIMEDOUT" }).isAmbiguous).toBe(true);
    expect(classifyGatewayError({ code: "ECONNRESET" }).isAmbiguous).toBe(true);
    expect(
      classifyGatewayError({
        statusCode: 400,
        error: { description: "The payment has already been refunded completely" },
      }),
    ).toMatchObject({
      isAmbiguous: true,
      isRateLimited: false,
      isDuplicateRefund: true,
    });
    expect(classifyGatewayError({ statusCode: 400 })).toMatchObject({
      isAmbiguous: false,
      isRateLimited: false,
      isDuplicateRefund: false,
    });
    expect(classifyGatewayError({ statusCode: 422 }).isAmbiguous).toBe(false);
  });

  it("propagates correlationId and route across async boundaries", async () => {
    expect(getCorrelationId()).toBeUndefined();
    const res = await runWithCorrelation(
      { correlationId: "req-corr-99", route: "/api/test" },
      async () => {
        await Promise.resolve();
        return {
          id: getCorrelationId(),
          ctx: getCorrelationContext(),
        };
      },
    );
    expect(res.id).toBe("req-corr-99");
    expect(res.ctx).toEqual({
      correlationId: "req-corr-99",
      route: "/api/test",
      method: undefined,
    });
    expect(getCorrelationId()).toBeUndefined();
  });
});
