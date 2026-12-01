import type { Locale } from "@/frontend/lib/i18n";

const ORDER_STATUS_LABELS: Record<string, { en: string; hi: string }> = {
  AWAITING_ADVANCE: { en: "Awaiting Advance Payment", hi: "अग्रिम भुगतान प्रतीक्षारत" },
  ADVANCE_PAID: { en: "Advance Paid", hi: "अग्रिम भुगतान पूर्ण" },
  DESIGN_REVIEW: { en: "In Design Review", hi: "डिज़ाइन समीक्षा में" },
  MEASUREMENTS_CONFIRMED: { en: "Measurements Confirmed", hi: "माप की पुष्टि पूर्ण" },
  CUTTING_STARTED: { en: "Cutting Started", hi: "कटिंग शुरू" },
  STITCHING_IN_PROGRESS: { en: "Stitching in Progress", hi: "सिलाई प्रगति पर" },
  EMBROIDERY_IN_PROGRESS: { en: "Embroidery in Progress", hi: "कढ़ाई प्रगति पर" },
  FINISHING_IN_PROGRESS: { en: "Finishing in Progress", hi: "फिनिशिंग प्रगति पर" },
  QUALITY_CHECK: { en: "Quality Check", hi: "गुणवत्ता जांच" },
  READY_FOR_PICKUP: { en: "Ready for Studio Pickup", hi: "स्टूडियो पिकअप के लिए तैयार" },
  PICKED_UP: { en: "Picked Up", hi: "पिकअप पूर्ण" },
  COMPLETED: { en: "Completed", hi: "पूर्ण" },
  CANCELLATION_REQUESTED: { en: "Cancellation Requested", hi: "रद्दीकरण अनुरोधित" },
  CANCELLED: { en: "Cancelled", hi: "रद्द" },
  ON_HOLD: { en: "On Hold (Review Required)", hi: "होल्ड पर (समीक्षा आवश्यक)" },
  REFUND_PENDING: { en: "Refund Pending", hi: "रिफंड प्रतीक्षारत" },
  REFUNDED: { en: "Refunded", hi: "रिफंड पूर्ण" },
};

const ORDER_CHANNEL_LABELS: Record<string, { en: string; hi: string }> = {
  READY_MADE: { en: "Ready-to-Wear", hi: "रेडी-टू-वेयर" },
  FABRIC_CART: { en: "Fine Fabric", hi: "फैब्रिक ऑर्डर" },
  CUSTOM_DESIGN: { en: "Custom Couture", hi: "कस्टम कॉउचर" },
  QUOTATION_CUSTOM: { en: "Bespoke Quotation", hi: "कस्टम कोटेशन" },
  MIXED_CART: { en: "Curated Studio Bag", hi: "क्यूरेटेड स्टूडियो बैग" },
};

const STUDIO_STATUS_LABELS: Record<string, { en: string; hi: string }> = {
  SUBMITTED: { en: "Submitted", hi: "जमा किया गया" },
  UNDER_REVIEW: { en: "Under Designer Review", hi: "डिज़ाइनर समीक्षा में" },
  NEEDS_CLARIFICATION: { en: "Needs Clarification", hi: "स्पष्टीकरण आवश्यक" },
  QUOTED: { en: "Quotation Sent", hi: "कोटेशन भेजा गया" },
  REVISION_REQUESTED: { en: "Revision Requested", hi: "संशोधन अनुरोधित" },
  APPROVED: { en: "Approved", hi: "स्वीकृत" },
  REJECTED: { en: "Rejected", hi: "अस्वीकृत" },
  CONVERTED_TO_ORDER: { en: "Converted to Order", hi: "ऑर्डर में परिवर्तित" },
  EXPIRED: { en: "Expired", hi: "समय समाप्त" },
  CANCELLED: { en: "Cancelled", hi: "रद्द" },
};

const QUOTE_STATUS_LABELS: Record<string, { en: string; hi: string }> = {
  DRAFT: { en: "Draft", hi: "ड्राफ्ट" },
  SENT: { en: "Awaiting Your Decision", hi: "आपके निर्णय की प्रतीक्षा" },
  REVISION_REQUESTED: { en: "Revision Requested", hi: "संशोधन अनुरोधित" },
  APPROVED: { en: "Approved", hi: "स्वीकृत" },
  REJECTED: { en: "Declined", hi: "अस्वीकृत" },
  EXPIRED: { en: "Expired", hi: "समय समाप्त" },
  SUPERSEDED: { en: "Superseded by New Quote", hi: "नए कोटेशन द्वारा प्रतिस्थापित" },
  CONVERTED: { en: "Converted to Order", hi: "ऑर्डर में परिवर्तित" },
};

const QUOTE_ITEM_TYPE_LABELS: Record<string, { en: string; hi: string }> = {
  STITCHING: { en: "Bespoke Stitching", hi: "कस्टम सिलाई" },
  FABRIC: { en: "Fabric & Textile", hi: "फैब्रिक" },
  EMBROIDERY: { en: "Hand Embroidery", hi: "हस्त कढ़ाई" },
  EMBELLISHMENT: { en: "Embellishment", hi: "ज़री व सजावट" },
  ACCESSORY: { en: "Accessory", hi: "सहायक सामग्री" },
  ALTERATION: { en: "Alteration", hi: "अल्टरेशन" },
  OTHER: { en: "Studio Craft", hi: "स्टूडियो शिल्प" },
};

const APPOINTMENT_STATUS_LABELS: Record<string, { en: string; hi: string }> = {
  PENDING: { en: "Pending Confirmation", hi: "पुष्टि प्रतीक्षारत" },
  CONFIRMED: { en: "Confirmed", hi: "पुष्ट" },
  RESCHEDULED: { en: "Rescheduled", hi: "पुनर्निर्धारित" },
  COMPLETED: { en: "Completed", hi: "पूर्ण" },
  CANCELLED: { en: "Cancelled", hi: "रद्द" },
  NO_SHOW: { en: "Missed / No Show", hi: "अनुपस्थित" },
};

const SERVICE_GROUP_LABELS: Record<string, { en: string; hi: string }> = {
  TAILORING: { en: "Custom Tailoring", hi: "कस्टम टेलरिंग" },
  CUSTOM_OUTFIT: { en: "Bespoke Couture", hi: "कॉउचर निर्माण" },
  ALTERATION: { en: "Precision Alteration", hi: "अल्टरेशन" },
  REPAIR: { en: "Zardozi & Craft Repair", hi: "ज़री व शिल्प मरम्मत" },
};

const PAYMENT_STATUS_LABELS: Record<string, { en: string; hi: string }> = {
  CREATED: { en: "Initiated", hi: "प्रारंभ" },
  PENDING: { en: "Pending", hi: "प्रतीक्षारत" },
  CAPTURED: { en: "Paid / Captured", hi: "भुगतान पूर्ण" },
  FAILED: { en: "Failed", hi: "असफल" },
  PARTIALLY_REFUNDED: { en: "Partially Refunded", hi: "आंशिक रिफंड" },
  REFUNDED: { en: "Refunded", hi: "रिफंड पूर्ण" },
};

function lookup(
  map: Record<string, { en: string; hi: string }>,
  raw: string | null | undefined,
  locale: Locale,
): string {
  if (!raw) return "";
  const hit = map[raw];
  if (hit) return locale === "hi" ? hit.hi : hit.en;
  return raw.replace(/_/g, " ");
}

export const formatOrderStatus = (raw: string, locale: Locale) =>
  lookup(ORDER_STATUS_LABELS, raw, locale);

export const formatOrderChannel = (raw: string, locale: Locale) =>
  lookup(ORDER_CHANNEL_LABELS, raw, locale);

export const formatStudioStatus = (raw: string, locale: Locale) =>
  lookup(STUDIO_STATUS_LABELS, raw, locale);

export const formatQuoteStatus = (raw: string, locale: Locale) =>
  lookup(QUOTE_STATUS_LABELS, raw, locale);

export const formatQuoteItemType = (raw: string, locale: Locale) =>
  lookup(QUOTE_ITEM_TYPE_LABELS, raw, locale);

export const formatAppointmentStatus = (raw: string, locale: Locale) =>
  lookup(APPOINTMENT_STATUS_LABELS, raw, locale);

export const formatServiceGroup = (raw: string, locale: Locale) =>
  lookup(SERVICE_GROUP_LABELS, raw, locale);

export const formatPaymentStatus = (raw: string, locale: Locale) =>
  lookup(PAYMENT_STATUS_LABELS, raw, locale);
