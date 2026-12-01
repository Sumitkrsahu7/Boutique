import { getEnv } from "@/backend/config/env";

export type IntegrationMode =
  | "LIVE"
  | "TEST_SANDBOX"
  | "LOCAL_DISK"
  | "DEV_CONSOLE"
  | "MANUAL_LINK"
  | "NOT_IMPLEMENTED"
  | "UNCONFIGURED";

export type IntegrationReadinessStatus =
  | "READY"
  | "CONFIGURATION_MISSING"
  | "NOT_IMPLEMENTED"
  | "DEVELOPMENT_ONLY"
  | "DISCONNECTED"
  | "ERROR";

export interface IntegrationHealth {
  key: string;
  label: string;
  mode: IntegrationMode;
  status: IntegrationReadinessStatus;
  ready: boolean;
  note: string;
}

export function getIntegrationsHealth(): IntegrationHealth[] {
  const env = getEnv();

  const razorpayCheckoutConfigured = Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET);
  const razorpayReady = Boolean(razorpayCheckoutConfigured && env.RAZORPAY_WEBHOOK_SECRET);
  const razorpayMode: IntegrationMode = razorpayCheckoutConfigured
    ? env.RAZORPAY_KEY_ID.startsWith("rzp_live_")
      ? "LIVE"
      : "TEST_SANDBOX"
    : "UNCONFIGURED";

  const devConsoleOtp =
    env.OTP_PROVIDER === "UNCONFIGURED" &&
    env.NODE_ENV !== "production" &&
    env.ALLOW_DEV_OTP_CONSOLE === "true";

  return [
    {
      key: "razorpay",
      label: "Razorpay Payments & Webhooks",
      mode: razorpayMode,
      status: razorpayReady ? "READY" : "CONFIGURATION_MISSING",
      ready: razorpayReady,
      note: razorpayReady
        ? "Checkout & Webhook HMAC verification active."
        : razorpayCheckoutConfigured
          ? "Checkout keys set; RAZORPAY_WEBHOOK_SECRET is still missing."
          : "Awaiting RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, and RAZORPAY_WEBHOOK_SECRET.",
    },
    {
      key: "otp",
      label: "Mobile OTP Provider",
      mode:
        env.OTP_PROVIDER !== "UNCONFIGURED"
          ? "NOT_IMPLEMENTED"
          : devConsoleOtp
            ? "DEV_CONSOLE"
            : "UNCONFIGURED",
      status:
        env.OTP_PROVIDER !== "UNCONFIGURED"
          ? "NOT_IMPLEMENTED"
          : devConsoleOtp
            ? "DEVELOPMENT_ONLY"
            : "CONFIGURATION_MISSING",
      ready: devConsoleOtp,
      note:
        env.OTP_PROVIDER !== "UNCONFIGURED"
          ? `Provider ${env.OTP_PROVIDER} is selected, but external SMS HTTP delivery is not implemented yet.`
          : devConsoleOtp
            ? "Development console OTP delivery active (disabled automatically in production)."
            : "Awaiting OTP_PROVIDER credentials and live SMS adapter wiring.",
    },
    {
      key: "email",
      label: "Transactional Email",
      mode: env.EMAIL_PROVIDER !== "UNCONFIGURED" ? "NOT_IMPLEMENTED" : "UNCONFIGURED",
      status: env.EMAIL_PROVIDER !== "UNCONFIGURED" ? "NOT_IMPLEMENTED" : "CONFIGURATION_MISSING",
      ready: false,
      note:
        env.EMAIL_PROVIDER !== "UNCONFIGURED"
          ? `Provider ${env.EMAIL_PROVIDER} is selected, but external email HTTP/SMTP transport is not implemented yet.`
          : "Awaiting SMTP or Resend credentials.",
    },
    {
      key: "whatsapp",
      label: "WhatsApp Business API",
      mode: env.WHATSAPP_PROVIDER !== "UNCONFIGURED" ? "NOT_IMPLEMENTED" : "UNCONFIGURED",
      status:
        env.WHATSAPP_PROVIDER !== "UNCONFIGURED" ? "NOT_IMPLEMENTED" : "CONFIGURATION_MISSING",
      ready: false,
      note:
        env.WHATSAPP_PROVIDER !== "UNCONFIGURED"
          ? "Meta Cloud API selected, but outbound Graph API adapter is not implemented yet."
          : "Awaiting WHATSAPP_API_TOKEN and WHATSAPP_PHONE_NUMBER_ID.",
    },
    {
      key: "storage",
      label: "Media & Private Attachments Storage",
      mode: env.MEDIA_PROVIDER === "LOCAL_DISK" ? "LOCAL_DISK" : "NOT_IMPLEMENTED",
      status: env.MEDIA_PROVIDER === "LOCAL_DISK" ? "READY" : "NOT_IMPLEMENTED",
      ready: env.MEDIA_PROVIDER === "LOCAL_DISK",
      note:
        env.MEDIA_PROVIDER === "LOCAL_DISK"
          ? "Local private filesystem (storage/private) + optimized public WebP disk active."
          : `Provider ${env.MEDIA_PROVIDER} is selected, but the cloud storage SDK adapter is not implemented yet.`,
    },
    {
      key: "video",
      label: "Video Consultations",
      mode: env.VIDEO_PROVIDER === "DAILY" ? "NOT_IMPLEMENTED" : "MANUAL_LINK",
      status: env.VIDEO_PROVIDER === "DAILY" ? "NOT_IMPLEMENTED" : "READY",
      ready: env.VIDEO_PROVIDER === "MANUAL_LINK",
      note:
        env.VIDEO_PROVIDER === "DAILY"
          ? "Daily.co API adapter is not implemented yet; switch VIDEO_PROVIDER to MANUAL_LINK."
          : "Staff-managed secure meeting link mode active.",
    },
    {
      key: "google_oauth",
      label: "Google OIDC Customer Sign-In",
      mode:
        env.ENABLE_GOOGLE_LOGIN === "true" &&
        env.GOOGLE_OAUTH_CLIENT_ID &&
        env.GOOGLE_OAUTH_CLIENT_SECRET
          ? "LIVE"
          : "UNCONFIGURED",
      status:
        env.ENABLE_GOOGLE_LOGIN === "true" &&
        env.GOOGLE_OAUTH_CLIENT_ID &&
        env.GOOGLE_OAUTH_CLIENT_SECRET
          ? "READY"
          : "CONFIGURATION_MISSING",
      ready: Boolean(
        env.ENABLE_GOOGLE_LOGIN === "true" &&
        env.GOOGLE_OAUTH_CLIENT_ID &&
        env.GOOGLE_OAUTH_CLIENT_SECRET,
      ),
      note:
        env.ENABLE_GOOGLE_LOGIN === "true" &&
        env.GOOGLE_OAUTH_CLIENT_ID &&
        env.GOOGLE_OAUTH_CLIENT_SECRET
          ? "Google OpenID Connect (PKCE + JWKS ID-token verification) enabled."
          : "Disabled until ENABLE_GOOGLE_LOGIN=true and Google OAuth credentials are configured.",
    },
    {
      key: "facebook_oauth",
      label: "Facebook OAuth Customer Sign-In",
      mode:
        env.ENABLE_FACEBOOK_LOGIN === "true" &&
        env.FACEBOOK_OAUTH_APP_ID &&
        env.FACEBOOK_OAUTH_APP_SECRET
          ? "LIVE"
          : "UNCONFIGURED",
      status:
        env.ENABLE_FACEBOOK_LOGIN === "true" &&
        env.FACEBOOK_OAUTH_APP_ID &&
        env.FACEBOOK_OAUTH_APP_SECRET
          ? "READY"
          : "CONFIGURATION_MISSING",
      ready: Boolean(
        env.ENABLE_FACEBOOK_LOGIN === "true" &&
        env.FACEBOOK_OAUTH_APP_ID &&
        env.FACEBOOK_OAUTH_APP_SECRET,
      ),
      note:
        env.ENABLE_FACEBOOK_LOGIN === "true" &&
        env.FACEBOOK_OAUTH_APP_ID &&
        env.FACEBOOK_OAUTH_APP_SECRET
          ? "Facebook OAuth authorization-code flow with appsecret_proof enabled."
          : "Disabled until ENABLE_FACEBOOK_LOGIN=true and Facebook App credentials are configured.",
    },
  ];
}
