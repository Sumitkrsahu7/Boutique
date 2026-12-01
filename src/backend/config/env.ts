import { z } from "zod";

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_URL: z.string().url().default("http://localhost:3000"),
  APP_TIMEZONE: z.string().default("Asia/Kolkata"),
  DEFAULT_LOCALE: z.enum(["en", "hi"]).default("en"),

  BRAND_NAME_PLACEHOLDER: z.string().default("Atelier [Brand Name]"),
  BRAND_CITY_PLACEHOLDER: z.string().default("New Delhi, India"),

  DB_SERVER: z.string().min(1).default("localhost"),
  DB_PORT: z.coerce.number().int().positive().default(1433),
  DB_INSTANCE: z.string().optional().default(""),
  DB_NAME: z.string().min(1).default("BoutiqueStudioDB"),
  DB_USER: z.string().min(1).default("boutique_app"),
  DB_PASSWORD: z.string().default(""),
  DB_ENCRYPT: z.enum(["true", "false"]).default("true"),
  DB_TRUST_SERVER_CERT: z.enum(["true", "false"]).default("true"),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(15),
  DB_POOL_MIN: z.coerce.number().int().min(0).max(50).default(2),
  DB_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(15000),

  SESSION_SIGNING_SECRET: z
    .string()
    .default("dev-only-insecure-session-secret-change-in-env-local"),
  OTP_HMAC_SECRET: z.string().default("dev-only-insecure-otp-secret-change-in-env-local"),
  MFA_ENCRYPTION_KEY: z.string().default("dev-only-insecure-mfa-secret-change-in-env-local"),
  ALLOW_DEV_OTP_CONSOLE: z.enum(["true", "false"]).default("false"),
  REQUIRE_PRIVILEGED_MFA: z.enum(["true", "false"]).optional(),

  RAZORPAY_KEY_ID: z.string().default(""),
  RAZORPAY_KEY_SECRET: z.string().default(""),
  RAZORPAY_WEBHOOK_SECRET: z.string().default(""),
  NEXT_PUBLIC_RAZORPAY_KEY_ID: z.string().default(""),

  MEDIA_PROVIDER: z.enum(["LOCAL_DISK", "S3", "CLOUDINARY"]).default("LOCAL_DISK"),
  PUBLIC_MEDIA_CDN_URL: z.string().default(""),

  OTP_PROVIDER: z.enum(["UNCONFIGURED", "MSG91", "TWILIO"]).default("UNCONFIGURED"),
  EMAIL_PROVIDER: z.enum(["UNCONFIGURED", "SMTP", "RESEND"]).default("UNCONFIGURED"),
  WHATSAPP_PROVIDER: z.enum(["UNCONFIGURED", "META_CLOUD"]).default("UNCONFIGURED"),
  VIDEO_PROVIDER: z.enum(["MANUAL_LINK", "DAILY"]).default("MANUAL_LINK"),
  TRUSTED_PROXY_HEADERS: z.enum(["true", "false"]).default("false"),
  TRUSTED_PROXY_IPS: z.string().default("127.0.0.1,::1"),
  CRON_JOB_SECRET: z.string().default(""),

  ENABLE_GOOGLE_LOGIN: z.enum(["true", "false"]).default("false"),
  GOOGLE_OAUTH_CLIENT_ID: z.string().default(""),
  GOOGLE_OAUTH_CLIENT_SECRET: z.string().default(""),
  GOOGLE_OAUTH_REDIRECT_URI: z.string().default(""),

  ENABLE_FACEBOOK_LOGIN: z.enum(["true", "false"]).default("false"),
  FACEBOOK_OAUTH_APP_ID: z.string().default(""),
  FACEBOOK_OAUTH_APP_SECRET: z.string().default(""),
  FACEBOOK_OAUTH_REDIRECT_URI: z.string().default(""),
});

export type AppEnv = Omit<z.infer<typeof EnvSchema>, "REQUIRE_PRIVILEGED_MFA"> & {
  REQUIRE_PRIVILEGED_MFA: "true" | "false";
};

let cachedEnv: AppEnv | null = null;

export function getEnv(): AppEnv {
  if (cachedEnv) return cachedEnv;
  const parsed = EnvSchema.parse(process.env);

  const effectiveMfa =
    parsed.REQUIRE_PRIVILEGED_MFA ?? (parsed.NODE_ENV === "production" ? "true" : "false");

  if (parsed.NODE_ENV === "production") {
    if (
      parsed.SESSION_SIGNING_SECRET.startsWith("dev-only-") ||
      parsed.OTP_HMAC_SECRET.startsWith("dev-only-") ||
      parsed.MFA_ENCRYPTION_KEY.startsWith("dev-only-") ||
      parsed.SESSION_SIGNING_SECRET.length < 32 ||
      parsed.OTP_HMAC_SECRET.length < 32 ||
      parsed.MFA_ENCRYPTION_KEY.length < 32
    ) {
      throw new Error(
        "Production secrets must be configured via environment variables (minimum 32 characters).",
      );
    }
    if (parsed.DB_ENCRYPT !== "true") {
      throw new Error("DB_ENCRYPT must be true in production.");
    }
    if (parsed.REQUIRE_PRIVILEGED_MFA === "false") {
      throw new Error("REQUIRE_PRIVILEGED_MFA cannot be disabled in production.");
    }
    const isLocalSqlServer = ["localhost", "127.0.0.1", "::1", "."].includes(
      parsed.DB_SERVER.trim().toLowerCase(),
    );
    if (parsed.DB_TRUST_SERVER_CERT === "true" && !isLocalSqlServer) {
      throw new Error("DB_TRUST_SERVER_CERT must be false for non-local SQL Server in production.");
    }
    if (parsed.ALLOW_DEV_OTP_CONSOLE === "true") {
      throw new Error("ALLOW_DEV_OTP_CONSOLE must be false in production.");
    }
  }

  cachedEnv = {
    ...parsed,
    REQUIRE_PRIVILEGED_MFA: effectiveMfa,
  };
  return cachedEnv;
}

export function clearEnvCacheForTest(): void {
  cachedEnv = null;
}
