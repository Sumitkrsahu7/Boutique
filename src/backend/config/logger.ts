/**
 * Structured server logger that strips sensitive keys before emitting output.
 * Never log OTP codes, raw passwords, session tokens, or DB credentials.
 */

const REDACTED_KEYS = new Set([
  "password",
  "db_password",
  "otp",
  "code",
  "token",
  "secret",
  "authorization",
  "cookie",
  "signature",
  "mfaSecret",
]);

function sanitizeMeta(value: unknown, depth = 0): unknown {
  if (depth > 4 || value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map((item) => sanitizeMeta(item, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (
        REDACTED_KEYS.has(k.toLowerCase()) ||
        k.toLowerCase().includes("secret") ||
        k.toLowerCase().includes("password")
      ) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = sanitizeMeta(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

export const logger = {
  info(event: string, meta?: Record<string, unknown>) {
    console.info(
      JSON.stringify({
        level: "info",
        ts: new Date().toISOString(),
        event,
        ...(meta ? { meta: sanitizeMeta(meta) } : {}),
      }),
    );
  },
  warn(event: string, meta?: Record<string, unknown>) {
    console.warn(
      JSON.stringify({
        level: "warn",
        ts: new Date().toISOString(),
        event,
        ...(meta ? { meta: sanitizeMeta(meta) } : {}),
      }),
    );
  },
  error(event: string, err?: unknown, meta?: Record<string, unknown>) {
    const errObj =
      err instanceof Error
        ? { name: err.name, message: err.message }
        : typeof err === "string"
          ? { message: err }
          : undefined;
    console.error(
      JSON.stringify({
        level: "error",
        ts: new Date().toISOString(),
        event,
        ...(errObj ? { error: errObj } : {}),
        ...(meta ? { meta: sanitizeMeta(meta) } : {}),
      }),
    );
  },
};
