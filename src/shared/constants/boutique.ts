/** Canonical business & security constants shared across storefront, admin, and backend layers. */
export const FULFILLMENT_METHOD = "IN_STORE_PICKUP" as const;
export const CURRENCY_CODE = "INR" as const;
export const STUDIO_TIMEZONE = "Asia/Kolkata" as const;

export const DEFAULT_CUSTOM_ADVANCE_PERCENT = 15;
export const DEFAULT_READY_MADE_ADVANCE_PERCENT = 25;

export const MAX_PRIVATE_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB
export const ALLOWED_PRIVATE_UPLOAD_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
] as const;
