import { getEnv } from "@/backend/config/env";
import { logger } from "@/backend/config/logger";
import { getDbPool, sql } from "@/database/connection/pool";

export type NotificationChannel = "IN_APP" | "EMAIL" | "SMS" | "WHATSAPP";

export async function dispatchOtpMessage(params: {
  destination: string;
  channel: "SMS" | "EMAIL";
  otpCode: string;
  purpose: string;
}): Promise<{ delivered: boolean; mode: string }> {
  const env = getEnv();

  if (params.channel === "SMS" && env.OTP_PROVIDER !== "UNCONFIGURED") {
    logger.warn("otp_sms_adapter_not_implemented", {
      provider: env.OTP_PROVIDER,
      purpose: params.purpose,
    });
    return { delivered: false, mode: "NOT_IMPLEMENTED" };
  }

  if (params.channel === "EMAIL" && env.EMAIL_PROVIDER !== "UNCONFIGURED") {
    logger.warn("otp_email_adapter_not_implemented", {
      provider: env.EMAIL_PROVIDER,
      purpose: params.purpose,
    });
    return { delivered: false, mode: "NOT_IMPLEMENTED" };
  }

  // Strictly dev-only local console helper; never enabled or logged in production
  if (env.NODE_ENV !== "production" && env.ALLOW_DEV_OTP_CONSOLE === "true") {
    console.info(`[DEV_OTP_HELPER] ${params.purpose} to ${params.destination}: ${params.otpCode}`);
    return { delivered: true, mode: "DEV_CONSOLE" };
  }

  return { delivered: false, mode: "UNCONFIGURED" };
}

function resolveNotificationStatus(
  channel: NotificationChannel,
  env: ReturnType<typeof getEnv>,
): { status: "SENT" | "UNCONFIGURED"; unimplementedProvider?: string } {
  if (channel === "IN_APP") {
    return { status: "SENT" };
  }
  const provider =
    channel === "EMAIL"
      ? env.EMAIL_PROVIDER
      : channel === "SMS"
        ? env.OTP_PROVIDER
        : env.WHATSAPP_PROVIDER;
  if (provider === "UNCONFIGURED") {
    return { status: "UNCONFIGURED" };
  }
  return { status: "UNCONFIGURED", unimplementedProvider: provider };
}

/**
 * Enqueue in-app + optional external notifications without blocking order/payment commits.
 */
export async function queueNotification(params: {
  userId: number;
  templateCode: string;
  titleEn: string;
  titleHi?: string;
  bodyEn: string;
  bodyHi?: string;
  channels?: NotificationChannel[];
}): Promise<void> {
  try {
    const pool = await getDbPool();
    const env = getEnv();
    const channels = params.channels ?? ["IN_APP"];

    for (const channel of channels) {
      const resolved = resolveNotificationStatus(channel, env);
      if (resolved.unimplementedProvider) {
        logger.info("external_notification_adapter_not_implemented", {
          channel,
          provider: resolved.unimplementedProvider,
          templateCode: params.templateCode,
        });
      }

      await pool
        .request()
        .input("UserId", sql.BigInt, params.userId)
        .input("Channel", sql.VarChar(20), channel)
        .input("TemplateCode", sql.VarChar(60), params.templateCode)
        .input("TitleEn", sql.NVarChar(200), params.titleEn)
        .input("TitleHi", sql.NVarChar(200), params.titleHi ?? null)
        .input("BodyEn", sql.NVarChar(2000), params.bodyEn)
        .input("BodyHi", sql.NVarChar(2000), params.bodyHi ?? null)
        .input("Status", sql.VarChar(25), resolved.status).query(`
          INSERT INTO dbo.Notifications (UserId, Channel, TemplateCode, TitleEn, TitleHi, BodyEn, BodyHi, Status)
          VALUES (@UserId, @Channel, @TemplateCode, @TitleEn, @TitleHi, @BodyEn, @BodyHi, @Status)
        `);
    }
  } catch (err) {
    // Non-critical communication errors must never corrupt primary order/payment workflows
    logger.warn("notification_queue_failed", {
      templateCode: params.templateCode,
      error: (err as Error).message,
    });
  }
}
