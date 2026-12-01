"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { LogOut, Download, CheckCircle2, FileText, Trash2, Upload, Pencil } from "lucide-react";
import type { Locale } from "@/frontend/lib/i18n";
import {
  formatAppointmentStatus,
  formatOrderChannel,
  formatOrderStatus,
  formatPaymentStatus,
  formatQuoteItemType,
  formatQuoteStatus,
  formatStudioStatus,
} from "@/frontend/lib/labels";
import { formatInr, parseInrToPaise } from "@/shared/utils/money";
import { isSafeHttpUrl } from "@/shared/utils/urls";
import { MAX_PRIVATE_UPLOAD_BYTES } from "@/shared/constants/boutique";
import { initiateOnlinePayment } from "@/frontend/features/commerce/razorpay-browser";
import {
  inputBorderClass,
  validateFullNameField,
  validateLengthRange,
  validateMeasurementNumber,
} from "@/frontend/lib/form-validation";

type TabKey =
  "orders" | "measurements" | "studio" | "appointments" | "wishlist" | "notifications" | "profile";

interface OrderRow {
  OrderId: number;
  OrderNumber: string;
  OrderChannel: string;
  Status: string;
  TotalAmount: number;
  RequiredAdvanceAmount: number;
  PaidAmount: number;
  RemainingBalance: number;
  ExpectedReadyDate: string | null;
  CreatedAtUtc: string;
  PickupReference: string | null;
  DigitalReceiptNumber: string | null;
  PickedUpAtUtc: string | null;
}

interface OrderDetailData {
  order: OrderRow & {
    OrderId: number;
    Status: string;
    SubtotalAmount?: number;
    DiscountAmount?: number;
    TaxAmount?: number;
  };
  items: Array<{
    OrderItemId: number;
    TitleEn: string;
    TitleHi: string | null;
    Quantity: number;
    Unit: string;
    UnitPrice: number;
    LineTotal: number;
  }>;
  history: Array<{
    FromStatus: string | null;
    ToStatus: string;
    Remarks: string | null;
    CreatedAtUtc: string;
  }>;
  payments: Array<{
    PaymentId: number;
    PaymentPurpose: string;
    ExpectedAmount: number;
    PaidAmount: number;
    Status: string;
    CreatedAtUtc: string;
  }>;
  pickup: {
    PickupReference: string;
    ScheduledCollectionDate: string | null;
    PickupInstructions: string | null;
    PickedUpAtUtc: string | null;
    DigitalReceiptNumber: string | null;
  } | null;
}

interface MeasurementRow {
  MeasurementProfileId: number;
  GarmentType: string;
  ProfileLabel: string;
  Unit: "INCH" | "CM";
  CurrentVersion: number;
  Notes: string | null;
  DesignerVerifiedAtUtc: string | null;
  CustomerConfirmedAtUtc: string | null;
}

interface MeasurementDetailData {
  profile: MeasurementRow;
  entries: Array<{
    MeasurementEntryId: number;
    FieldKey: string;
    FieldLabelEn: string;
    NumericValue: number;
  }>;
  history: Array<{
    VersionNumber: number;
    SnapshotJson: string;
    ChangeReason: string | null;
    CreatedAtUtc: string;
  }>;
}

interface DesignRequestSummary {
  DesignRequestId: number;
  RequestCode: string;
  GarmentCategory: string;
  OutfitStyle: string | null;
  Occasion: string | null;
  Status: string;
  LatestQuotationId: number | null;
  LatestQuotationCode: string | null;
  LatestQuotationStatus: string | null;
  LatestTotalAmount: number | null;
  LatestAdvanceAmount: number | null;
}

interface DesignRequestDetail {
  request: {
    DesignRequestId: number;
    RequestCode: string;
    GarmentCategory: string;
    PreferredFabric: string | null;
    PreferredColor: string | null;
    SpecialInstructions: string | null;
    Status: string;
  };
  attachments: Array<{
    DesignAttachmentId: number;
    AttachmentKind: string;
    OriginalFileNameSanitized: string;
    MimeType: string;
    FileSizeBytes: number;
  }>;
  comments: Array<{
    DesignCommentId: number;
    UserType: string;
    Body: string;
    CreatedAtUtc: string;
  }>;
  quotations: Array<{
    QuotationId: number;
    QuotationCode: string;
    VersionNumber: number;
    SubtotalAmount: number;
    DiscountAmount: number;
    TaxAmount: number;
    TotalAmount: number;
    AdvancePercentage: number;
    RequiredAdvanceAmount: number;
    EstimatedDeliveryDays: number;
    TermsSnapshot: string;
    Status: string;
  }>;
  latestQuoteItems: Array<{
    QuotationItemId: number;
    ItemType: string;
    TitleEn: string;
    TitleHi: string | null;
    Quantity: number;
    Unit: string;
    UnitPrice: number;
    LineTotal: number;
  }>;
}

interface AppointmentRow {
  AppointmentId: number;
  AppointmentCode: string;
  ConsultationMode: "IN_STORE" | "VIDEO";
  AppointmentDate: string;
  StartTime: string;
  EndTime: string;
  Status: string;
  MeetingJoinUrl: string | null;
  CustomerNotes: string | null;
}

interface WishlistRow {
  ProductId: number;
  Slug: string;
  NameEn: string;
  NameHi: string;
  StartingPrice: number;
  CardUrl: string | null;
}

interface NotificationRow {
  NotificationId: number;
  TitleEn: string;
  TitleHi: string | null;
  BodyEn: string;
  BodyHi: string | null;
  ReadAtUtc: string | null;
  CreatedAtUtc: string;
}

interface CustomerProfileData {
  UserId: number;
  Email: string | null;
  MobileE164: string | null;
  FullName: string;
  PreferredCommunication: "WHATSAPP" | "SMS" | "EMAIL";
  PreferredLocale: "en" | "hi";
  EmailEnabled: boolean;
  SmsEnabled: boolean;
  WhatsAppEnabled: boolean;
}

const DEFAULT_FIELDS = [
  { fieldKey: "bust", fieldLabelEn: "Bust", fieldLabelHi: "बस्ट / छाती", value: "" },
  { fieldKey: "waist", fieldLabelEn: "Waist", fieldLabelHi: "कमर", value: "" },
  { fieldKey: "hip", fieldLabelEn: "Hip", fieldLabelHi: "हिप / नितंब", value: "" },
  { fieldKey: "shoulder", fieldLabelEn: "Shoulder", fieldLabelHi: "कंधा", value: "" },
  {
    fieldKey: "sleeve_length",
    fieldLabelEn: "Sleeve Length",
    fieldLabelHi: "आस्तीन की लंबाई",
    value: "",
  },
  {
    fieldKey: "garment_length",
    fieldLabelEn: "Garment Length",
    fieldLabelHi: "परिधान की लंबाई",
    value: "",
  },
];

const UNIT_HI: Record<string, string> = {
  INCH: "इंच",
  IN: "इंच",
  CM: "सेमी",
  METER: "मीटर",
  PIECE: "पीस",
  SET: "सेट",
};

function formatIstDate(iso: string, locale: Locale): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleDateString(locale === "hi" ? "hi-IN" : "en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function unitLabel(unit: string, locale: Locale): string {
  return locale === "hi" ? (UNIT_HI[unit] ?? unit) : unit;
}

export function CustomerAccountClient({
  locale,
  brandName,
  initialTab,
}: {
  locale: Locale;
  brandName: string;
  initialTab: string;
}) {
  const router = useRouter();
  const validTab = (t: string): TabKey =>
    [
      "orders",
      "measurements",
      "studio",
      "appointments",
      "wishlist",
      "notifications",
      "profile",
    ].includes(t)
      ? (t as TabKey)
      : "orders";

  const [tab, setTab] = useState<TabKey>(validTab(initialTab));
  const [prevInitialTab, setPrevInitialTab] = useState(initialTab);
  if (initialTab !== prevInitialTab) {
    setPrevInitialTab(initialTab);
    setTab(validTab(initialTab));
  }
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [loadedTabs, setLoadedTabs] = useState<Partial<Record<TabKey, boolean>>>({});
  const [tabErrors, setTabErrors] = useState<Partial<Record<TabKey, string | null>>>({});
  const [confirmDeactivate, setConfirmDeactivate] = useState(false);

  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [selectedOrder, setSelectedOrder] = useState<OrderDetailData | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelAck, setCancelAck] = useState(false);

  const [measurements, setMeasurements] = useState<MeasurementRow[]>([]);
  const [selectedMeas, setSelectedMeas] = useState<MeasurementDetailData | null>(null);
  const [editingMeas, setEditingMeas] = useState(false);
  const [editLabel, setEditLabel] = useState("");
  const [editUnit, setEditUnit] = useState<"INCH" | "CM">("INCH");
  const [editReason, setEditReason] = useState("");
  const [editFields, setEditFields] = useState<
    Array<{ fieldKey: string; fieldLabelEn: string; fieldLabelHi?: string; value: string }>
  >([]);
  const [newGarmentType, setNewGarmentType] = useState<
    "BLOUSE" | "LEHENGA" | "SALWAR_SUIT" | "KURTI" | "GOWN" | "OTHER"
  >("BLOUSE");
  const [newLabel, setNewLabel] = useState("");
  const [newUnit, setNewUnit] = useState<"INCH" | "CM">("INCH");
  const [newFields, setNewFields] = useState(DEFAULT_FIELDS);
  const [measLabelError, setMeasLabelError] = useState<string | null>(null);
  const [measFieldErrors, setMeasFieldErrors] = useState<Record<string, string | null>>({});

  const [studioList, setStudioList] = useState<DesignRequestSummary[]>([]);
  const [selectedDr, setSelectedDr] = useState<DesignRequestDetail | null>(null);
  const [drComment, setDrComment] = useState("");
  const [drUploadBusy, setDrUploadBusy] = useState(false);
  const [acceptAdvanceTerms, setAcceptAdvanceTerms] = useState(false);
  const [quoteRemarks, setQuoteRemarks] = useState("");

  const [appointments, setAppointments] = useState<AppointmentRow[]>([]);
  const [wishlist, setWishlist] = useState<WishlistRow[]>([]);
  const [notifications, setNotifications] = useState<NotificationRow[]>([]);
  const [profile, setProfile] = useState<CustomerProfileData | null>(null);
  const [externalLogins, setExternalLogins] = useState<{
    linked: Array<{
      ExternalLoginId: number;
      Provider: "GOOGLE" | "FACEBOOK";
      ProviderEmail: string | null;
    }>;
    capabilities: { google: { enabled: boolean }; facebook: { enabled: boolean } };
  } | null>(null);
  const [profileNameError, setProfileNameError] = useState<string | null>(null);

  const loadTabData = useCallback(
    async (targetTab: TabKey) => {
      const endpoint =
        targetTab === "orders"
          ? "/api/v1/orders"
          : targetTab === "measurements"
            ? "/api/v1/account/measurements"
            : targetTab === "studio"
              ? "/api/v1/design-requests"
              : targetTab === "appointments"
                ? "/api/v1/appointments"
                : targetTab === "wishlist"
                  ? "/api/v1/account/wishlist"
                  : targetTab === "notifications"
                    ? "/api/v1/notifications"
                    : "/api/v1/account/profile";

      try {
        const res = await fetch(endpoint);
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.ok) {
          setTabErrors((prev) => ({
            ...prev,
            [targetTab]:
              json?.error?.message ??
              (locale === "hi"
                ? "यह अनुभाग लोड नहीं हो सका। कृपया पुनः प्रयास करें।"
                : "Could not load this section. Please retry."),
          }));
          return;
        }
        setTabErrors((prev) => ({ ...prev, [targetTab]: null }));
        if (targetTab === "orders" && Array.isArray(json.data)) setOrders(json.data);
        else if (targetTab === "measurements" && Array.isArray(json.data))
          setMeasurements(json.data);
        else if (targetTab === "studio" && Array.isArray(json.data)) setStudioList(json.data);
        else if (targetTab === "appointments" && Array.isArray(json.data))
          setAppointments(json.data);
        else if (targetTab === "wishlist" && Array.isArray(json.data)) {
          setWishlist(json.data);
        } else if (targetTab === "notifications" && Array.isArray(json.data)) {
          setNotifications(json.data);
        } else if (targetTab === "profile" && json.data) {
          setProfile(json.data);
          fetch("/api/v1/account/external-logins")
            .then((r) => r.json())
            .then((ext) => {
              if (ext?.ok && ext.data) setExternalLogins(ext.data);
            })
            .catch(() => null);
        }
      } catch {
        setTabErrors((prev) => ({
          ...prev,
          [targetTab]:
            locale === "hi"
              ? "नेटवर्क त्रुटि: अनुभाग लोड नहीं हो सका।"
              : "Network error while loading section.",
        }));
      } finally {
        setLoadedTabs((prev) => ({ ...prev, [targetTab]: true }));
      }
    },
    [locale],
  );

  const loadAll = useCallback(async () => {
    await Promise.all([loadTabData(tab), loadTabData("orders"), loadTabData("profile")]);
  }, [loadTabData, tab]);

  useEffect(() => {
    if (loadedTabs[tab]) return;
    let active = true;
    void (async () => {
      await Promise.resolve();
      if (active) {
        await loadTabData(tab);
      }
    })();
    return () => {
      active = false;
    };
  }, [tab, loadedTabs, loadTabData]);

  async function inspectOrder(orderId: number, preserveBanner = false) {
    if (!preserveBanner) setBanner(null);
    try {
      const res = await fetch(`/api/v1/orders/${orderId}`);
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ok) {
        setSelectedOrder(json.data);
      } else {
        setBanner({
          type: "err",
          text:
            json?.error?.message ??
            (locale === "hi" ? "ऑर्डर विवरण लोड नहीं हो सका।" : "Could not load order details."),
        });
      }
    } catch {
      setBanner({
        type: "err",
        text:
          locale === "hi"
            ? "नेटवर्क त्रुटि: ऑर्डर विवरण लोड नहीं हो सका।"
            : "Network error while loading order details.",
      });
    }
  }

  async function handleOrderPay(orderId: number, purpose: "ADVANCE" | "REMAINING_BALANCE") {
    const isHi = locale === "hi";
    const res = await initiateOnlinePayment({
      orderId,
      purpose,
      brandName,
      description:
        purpose === "ADVANCE"
          ? isHi
            ? "ऑर्डर अग्रिम भुगतान"
            : "Order Advance Payment"
          : isHi
            ? "पिकअप पर शेष भुगतान"
            : "Remaining Pickup Balance",
      locale,
    });
    setBanner({ type: res.status === "CAPTURED" ? "ok" : "err", text: res.message });
    await loadAll();
    if (selectedOrder?.order.OrderId === orderId) {
      await inspectOrder(orderId, true);
    }
  }

  async function handleOrderCancel(orderId: number) {
    const isHi = locale === "hi";
    const trimmed = cancelReason.trim();
    if (trimmed.length < 5) {
      setBanner({
        type: "err",
        text: isHi
          ? "रद्दीकरण का कारण कम से कम 5 अक्षरों का होना आवश्यक है।"
          : "Please enter a cancellation reason of at least 5 characters.",
      });
      return;
    }
    if (!cancelAck) {
      setBanner({
        type: "err",
        text: isHi
          ? "कृपया रद्दीकरण व गैर-वापसी योग्य अग्रिम शर्तों की पुष्टि करें।"
          : "Please acknowledge the custom-order advance forfeiture terms before cancelling.",
      });
      return;
    }
    try {
      const res = await fetch(`/api/v1/orders/${orderId}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason: trimmed,
          acknowledgedNonRefundableAdvance: cancelAck,
        }),
      });
      const json = await res.json().catch(() => null);
      setBanner({
        type: res.ok && json?.ok ? "ok" : "err",
        text:
          res.ok && json?.ok
            ? isHi
              ? `ऑर्डर अपडेट: ${formatOrderStatus(String(json.data.status), locale)}`
              : `Order update: ${formatOrderStatus(String(json.data.status), locale)}`
            : (json?.error?.message ?? (isHi ? "रद्दीकरण विफल रहा।" : "Cancel failed.")),
      });
      if (res.ok) {
        setCancelReason("");
        setCancelAck(false);
        await loadAll();
        await inspectOrder(orderId, true);
      }
    } catch {
      setBanner({
        type: "err",
        text: isHi
          ? "नेटवर्क त्रुटि: रद्दीकरण अनुरोध विफल रहा।"
          : "Network error while requesting cancellation.",
      });
    }
  }

  async function handleCreateMeasurement(e: React.FormEvent) {
    e.preventDefault();
    const isHi = locale === "hi";
    const labelErr = validateLengthRange(
      newLabel,
      2,
      100,
      locale,
      "Profile label",
      "प्रोफ़ाइल नाम",
    );
    setMeasLabelError(labelErr);
    const nextFieldErrors: Record<string, string | null> = {};
    let hasInvalidField = false;
    for (const f of newFields) {
      const fLabel = isHi ? f.fieldLabelHi : f.fieldLabelEn;
      const err = validateMeasurementNumber(f.value, locale, fLabel);
      nextFieldErrors[f.fieldKey] = err;
      if (err) hasInvalidField = true;
    }
    setMeasFieldErrors(nextFieldErrors);

    if (labelErr) {
      setBanner({ type: "err", text: labelErr });
      return;
    }
    if (hasInvalidField) {
      setBanner({
        type: "err",
        text: isHi
          ? "कृपया सभी माप मान मान्य सीमा (0 से 499 के बीच) में दर्ज करें।"
          : "Please enter valid measurement numbers between 0 and 499.",
      });
      return;
    }
    const entries = newFields
      .filter((f) => f.value.trim() !== "" && Number(f.value) > 0)
      .map((f) => ({
        fieldKey: f.fieldKey,
        fieldLabelEn: f.fieldLabelEn,
        numericValue: Number(f.value),
      }));
    if (entries.length === 0) {
      setBanner({
        type: "err",
        text: isHi
          ? "कृपया कम से कम एक माप (0 से अधिक संख्या) दर्ज करें।"
          : "Enter at least one numeric measurement greater than 0.",
      });
      return;
    }
    try {
      const res = await fetch("/api/v1/account/measurements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          garmentType: newGarmentType,
          profileLabel: newLabel.trim(),
          unit: newUnit,
          entries,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setBanner({
          type: "err",
          text:
            json?.error?.message ??
            (isHi ? "माप प्रोफ़ाइल सहेजी नहीं जा सकी।" : "Failed to create measurement profile."),
        });
        return;
      }
      setNewLabel("");
      setNewFields(DEFAULT_FIELDS);
      setMeasLabelError(null);
      setMeasFieldErrors({});
      setBanner({
        type: "ok",
        text: isHi
          ? "माप प्रोफ़ाइल आपकी माप पुस्तिका में सहेज दी गई है।"
          : "Measurement profile saved to your Measurement Book.",
      });
      await loadTabData("measurements");
    } catch {
      setBanner({
        type: "err",
        text: isHi
          ? "नेटवर्क त्रुटि: माप सहेजा नहीं जा सका।"
          : "Network error while saving measurement profile.",
      });
    }
  }

  async function inspectMeasurement(id: number, preserveBanner = false) {
    if (!preserveBanner) setBanner(null);
    setEditingMeas(false);
    try {
      const res = await fetch(`/api/v1/account/measurements/${id}`);
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ok) {
        setSelectedMeas(json.data);
      } else {
        setBanner({
          type: "err",
          text:
            json?.error?.message ??
            (locale === "hi"
              ? "माप विवरण लोड नहीं हो सका।"
              : "Could not load measurement profile."),
        });
      }
    } catch {
      setBanner({
        type: "err",
        text:
          locale === "hi"
            ? "नेटवर्क त्रुटि: माप विवरण लोड नहीं हो सका।"
            : "Network error while loading measurement profile.",
      });
    }
  }

  function startEditMeasurement(detail: MeasurementDetailData) {
    setEditLabel(detail.profile.ProfileLabel);
    setEditUnit(detail.profile.Unit);
    setEditReason("");
    setEditFields(
      DEFAULT_FIELDS.map((def) => {
        const existing = detail.entries.find((e) => e.FieldKey === def.fieldKey);
        return {
          fieldKey: def.fieldKey,
          fieldLabelEn: def.fieldLabelEn,
          fieldLabelHi: def.fieldLabelHi,
          value: existing ? String(existing.NumericValue) : "",
        };
      }),
    );
    setEditingMeas(true);
  }

  async function handleUpdateMeasurement(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedMeas) return;
    const isHi = locale === "hi";
    if (editLabel.trim().length < 2) {
      setBanner({
        type: "err",
        text: isHi
          ? "प्रोफ़ाइल नाम कम से कम 2 अक्षरों का होना चाहिए।"
          : "Profile label must be at least 2 characters.",
      });
      return;
    }
    const entries = editFields
      .filter((f) => f.value.trim() !== "" && Number(f.value) > 0 && Number(f.value) < 500)
      .map((f) => ({
        fieldKey: f.fieldKey,
        fieldLabelEn: f.fieldLabelEn,
        numericValue: Number(f.value),
      }));
    if (entries.length === 0) {
      setBanner({
        type: "err",
        text: isHi
          ? "कम से कम एक मान्य संख्यात्मक माप (0 से 499 के बीच) आवश्यक है।"
          : "At least one valid numeric measurement (0–499) is required.",
      });
      return;
    }
    try {
      const res = await fetch(
        `/api/v1/account/measurements/${selectedMeas.profile.MeasurementProfileId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            garmentType: selectedMeas.profile.GarmentType,
            profileLabel: editLabel.trim(),
            unit: editUnit,
            changeReason: editReason.trim() || undefined,
            entries,
          }),
        },
      );
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setBanner({
          type: "err",
          text:
            json?.error?.message ??
            (isHi ? "माप अपडेट नहीं हो सका।" : "Could not update measurement profile."),
        });
        return;
      }
      setEditingMeas(false);
      setBanner({
        type: "ok",
        text: isHi
          ? "माप प्रोफ़ाइल नए संस्करण के रूप में अपडेट की गई।"
          : "Measurement profile updated cleanly.",
      });
      await loadTabData("measurements");
      await inspectMeasurement(selectedMeas.profile.MeasurementProfileId, true);
    } catch {
      setBanner({
        type: "err",
        text: isHi
          ? "नेटवर्क त्रुटि: माप अपडेट विफल रहा।"
          : "Network error while updating measurements.",
      });
    }
  }

  async function confirmMeasurement(id: number) {
    const isHi = locale === "hi";
    try {
      const res = await fetch(`/api/v1/account/measurements/${id}`, { method: "POST" });
      if (res.ok) {
        setBanner({
          type: "ok",
          text: isHi
            ? "सिलाई के लिए माप की पुष्टि हो गई है।"
            : "Measurements confirmed for active tailoring.",
        });
        await loadTabData("measurements");
        await inspectMeasurement(id, true);
      } else {
        const json = await res.json().catch(() => null);
        setBanner({
          type: "err",
          text: json?.error?.message ?? (isHi ? "पुष्टि विफल रही।" : "Confirmation failed."),
        });
      }
    } catch {
      setBanner({
        type: "err",
        text: isHi
          ? "नेटवर्क त्रुटि: माप की पुष्टि नहीं हो सकी।"
          : "Network error while confirming measurements.",
      });
    }
  }

  async function inspectDesignRequest(id: number, preserveBanner = false) {
    if (!preserveBanner) setBanner(null);
    try {
      const res = await fetch(`/api/v1/design-requests/${id}`);
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ok) {
        setSelectedDr(json.data);
      } else {
        setBanner({
          type: "err",
          text:
            json?.error?.message ??
            (locale === "hi"
              ? "डिज़ाइन विवरण लोड नहीं हो सका।"
              : "Could not load design request details."),
        });
      }
    } catch {
      setBanner({
        type: "err",
        text:
          locale === "hi"
            ? "नेटवर्क त्रुटि: डिज़ाइन विवरण लोड नहीं हो सका।"
            : "Network error while loading design request.",
      });
    }
  }

  async function handleUploadDrAttachment(id: number, file: File | null) {
    if (!file || drUploadBusy) return;
    const isHi = locale === "hi";
    if (file.size <= 0 || file.size > MAX_PRIVATE_UPLOAD_BYTES) {
      setBanner({
        type: "err",
        text: isHi
          ? "फ़ाइल का आकार 10 MB से कम होना आवश्यक है।"
          : "Attachment must be non-empty and under 10 MB.",
      });
      return;
    }
    setDrUploadBusy(true);
    setBanner(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("kind", "CUSTOMER_REFERENCE");
      const res = await fetch(`/api/v1/design-requests/${id}/attachments`, {
        method: "POST",
        body: fd,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setBanner({
          type: "err",
          text:
            json?.error?.message ??
            (isHi ? "फ़ाइल अपलोड विफल रही।" : "Could not upload attachment."),
        });
        return;
      }
      setBanner({
        type: "ok",
        text: isHi
          ? `निजी फ़ाइल अपलोड हुई: ${json.data.fileName}`
          : `Private attachment uploaded: ${json.data.fileName}`,
      });
      await inspectDesignRequest(id, true);
    } catch {
      setBanner({
        type: "err",
        text: isHi
          ? "नेटवर्क त्रुटि: फ़ाइल अपलोड विफल रहा।"
          : "Network error while uploading file.",
      });
    } finally {
      setDrUploadBusy(false);
    }
  }

  async function postDrComment(id: number) {
    const isHi = locale === "hi";
    if (!drComment.trim()) {
      setBanner({
        type: "err",
        text: isHi ? "कृपया संदेश लिखें।" : "Please enter a message before sending.",
      });
      return;
    }
    try {
      const res = await fetch(`/api/v1/design-requests/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: drComment.trim() }),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ok) {
        setDrComment("");
        await inspectDesignRequest(id);
      } else {
        setBanner({
          type: "err",
          text:
            json?.error?.message ??
            (isHi ? "संदेश भेजा नहीं जा सका।" : "Could not send message to the designer."),
        });
      }
    } catch {
      setBanner({
        type: "err",
        text: isHi
          ? "नेटवर्क त्रुटि: संदेश नहीं भेजा जा सका।"
          : "Network error while sending message.",
      });
    }
  }

  async function handleQuoteDecision(
    quotationId: number,
    decision: "APPROVED" | "REJECTED" | "REVISION_REQUESTED",
  ) {
    const isHi = locale === "hi";
    if (decision === "APPROVED" && !acceptAdvanceTerms) {
      setBanner({
        type: "err",
        text: isHi
          ? "कृपया कोटेशन स्वीकृत करने से पहले शर्तों व अग्रिम भुगतान नियम की पुष्टि करें।"
          : "Please accept the itemized quotation & non-refundable advance terms before approving.",
      });
      return;
    }
    try {
      const res = await fetch(`/api/v1/quotations/${quotationId}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision,
          customerRemarks: quoteRemarks.trim() || null,
          acceptedAdvanceTerms: decision === "APPROVED" ? acceptAdvanceTerms : false,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setBanner({
          type: "err",
          text:
            json?.error?.message ??
            (isHi ? "कोटेशन निर्णय दर्ज नहीं हो सका।" : "Could not record quotation decision."),
        });
        return;
      }

      if (decision === "APPROVED" && json.data.orderId) {
        setBanner({
          type: "ok",
          text: isHi
            ? `कोटेशन स्वीकृत! ऑर्डर ${json.data.orderNumber} बन गया है। 15% अग्रिम भुगतान प्रारंभ किया जा रहा है...`
            : `Quotation approved! Order ${json.data.orderNumber} created. Initiating 15% advance payment...`,
        });
        const payRes = await initiateOnlinePayment({
          orderId: json.data.orderId,
          purpose: "ADVANCE",
          brandName,
          description: isHi
            ? `कस्टम ऑर्डर अग्रिम (${json.data.orderNumber})`
            : `Custom Order Advance (${json.data.orderNumber})`,
          locale,
        });
        setBanner({
          type: payRes.status === "CAPTURED" ? "ok" : "err",
          text: `${json.data.orderNumber}: ${payRes.message}`,
        });
      } else {
        setBanner({
          type: "ok",
          text: isHi
            ? `कोटेशन स्थिति अपडेट: ${formatQuoteStatus(String(json.data.status), locale)}`
            : `Quotation updated: ${formatQuoteStatus(String(json.data.status), locale)}`,
        });
      }
      await loadAll();
      if (selectedDr) await inspectDesignRequest(selectedDr.request.DesignRequestId);
    } catch {
      setBanner({
        type: "err",
        text: isHi
          ? "नेटवर्क त्रुटि: कोटेशन अपडेट विफल रहा।"
          : "Network error while updating quotation.",
      });
    }
  }

  async function cancelAppointment(appointmentId: number) {
    const isHi = locale === "hi";
    try {
      const res = await fetch(`/api/v1/appointments?appointmentId=${appointmentId}`, {
        method: "DELETE",
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ok) {
        setBanner({
          type: "ok",
          text: isHi
            ? "अपॉइंटमेंट रद्द हो गया और स्लॉट मुक्त कर दिया गया।"
            : "Appointment cancelled and slot released.",
        });
        await loadTabData("appointments");
      } else {
        setBanner({
          type: "err",
          text:
            json?.error?.message ??
            (isHi ? "अपॉइंटमेंट रद्द नहीं हो सका।" : "Could not cancel appointment."),
        });
      }
    } catch {
      setBanner({
        type: "err",
        text: isHi
          ? "नेटवर्क त्रुटि: अपॉइंटमेंट रद्द नहीं हो सका।"
          : "Network error while cancelling appointment.",
      });
    }
  }

  async function toggleWishlist(productId: number) {
    const isHi = locale === "hi";
    try {
      const res = await fetch("/api/v1/account/wishlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId }),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ok) {
        await loadTabData("wishlist");
      } else {
        setBanner({
          type: "err",
          text:
            json?.error?.message ??
            (isHi ? "विशलिस्ट अपडेट नहीं हो सकी।" : "Could not update wishlist."),
        });
      }
    } catch {
      setBanner({
        type: "err",
        text: isHi
          ? "नेटवर्क त्रुटि: विशलिस्ट अपडेट विफल।"
          : "Network error while updating wishlist.",
      });
    }
  }

  async function markNotificationsRead() {
    const isHi = locale === "hi";
    try {
      const res = await fetch("/api/v1/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ok) {
        await loadTabData("notifications");
      } else {
        setBanner({
          type: "err",
          text:
            json?.error?.message ??
            (isHi ? "सूचनाएं अपडेट नहीं की जा सकीं।" : "Could not mark notifications read."),
        });
      }
    } catch {
      setBanner({
        type: "err",
        text: isHi
          ? "नेटवर्क त्रुटि: सूचनाएं अपडेट नहीं हो सकीं।"
          : "Network error while updating notifications.",
      });
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    const isHi = locale === "hi";
    if (!profile) return;
    const nameErr = validateFullNameField(profile.FullName, locale, true);
    setProfileNameError(nameErr);
    if (nameErr) {
      setBanner({ type: "err", text: nameErr });
      return;
    }
    const cleanedName = profile.FullName.trim();
    try {
      const res = await fetch("/api/v1/account/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: cleanedName,
          preferredCommunication: profile.PreferredCommunication,
          preferredLocale: profile.PreferredLocale,
          emailEnabled: profile.EmailEnabled,
          smsEnabled: profile.SmsEnabled,
          whatsAppEnabled: profile.WhatsAppEnabled,
        }),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ok) {
        setBanner({
          type: "ok",
          text: isHi ? "प्रोफ़ाइल व प्राथमिकताएं सहेजी गईं।" : "Profile preferences saved.",
        });
      } else {
        setBanner({
          type: "err",
          text:
            json?.error?.message ??
            (isHi
              ? "प्रोफ़ाइल प्राथमिकताएं सहेजी नहीं जा सकीं।"
              : "Could not save profile preferences."),
        });
      }
    } catch {
      setBanner({
        type: "err",
        text: isHi
          ? "नेटवर्क त्रुटि: प्रोफ़ाइल सहेजी नहीं जा सकी।"
          : "Network error while saving profile.",
      });
    }
  }

  async function handleUnlinkExternalLogin(provider: "GOOGLE" | "FACEBOOK") {
    const isHi = locale === "hi";
    try {
      const res = await fetch("/api/v1/account/external-logins", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setBanner({
          type: "err",
          text:
            json?.error?.message ??
            (isHi ? "सोशल लॉगिन अनलिंक नहीं हो सका।" : "Could not unlink social login."),
        });
        return;
      }
      setBanner({
        type: "ok",
        text: isHi ? `${provider} खाता अनलिंक किया गया।` : `${provider} login unlinked.`,
      });
      await loadTabData("profile");
    } catch {
      setBanner({
        type: "err",
        text: isHi ? "नेटवर्क त्रुटि: पुनः प्रयास करें।" : "Network error while unlinking login.",
      });
    }
  }

  async function handleExportData() {
    const [oR, mR, sR, aR] = await Promise.all([
      fetch("/api/v1/orders")
        .then((r) => r.json())
        .catch(() => null),
      fetch("/api/v1/account/measurements")
        .then((r) => r.json())
        .catch(() => null),
      fetch("/api/v1/design-requests")
        .then((r) => r.json())
        .catch(() => null),
      fetch("/api/v1/appointments")
        .then((r) => r.json())
        .catch(() => null),
    ]);
    const exportObj = {
      exportedAtUtc: new Date().toISOString(),
      profile,
      orders: Array.isArray(oR?.data) ? oR.data : orders,
      measurements: Array.isArray(mR?.data) ? mR.data : measurements,
      designRequests: Array.isArray(sR?.data) ? sR.data : studioList,
      appointments: Array.isArray(aR?.data) ? aR.data : appointments,
    };
    const blob = new Blob([JSON.stringify(exportObj, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "boutique-client-data-export.json";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleDeactivateAccount() {
    try {
      const res = await fetch("/api/v1/account/profile", { method: "DELETE" });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setBanner({
          type: "err",
          text:
            json?.error?.message ??
            (locale === "hi"
              ? "सक्रिय ऑर्डर शेष होने पर खाता निष्क्रिय नहीं किया जा सकता।"
              : "Cannot deactivate while open orders exist."),
        });
        setConfirmDeactivate(false);
        return;
      }
      router.push(`/${locale}`);
      router.refresh();
    } catch {
      setBanner({
        type: "err",
        text:
          locale === "hi"
            ? "नेटवर्क त्रुटि: कृपया पुनः प्रयास करें।"
            : "Network error while requesting deactivation.",
      });
    }
  }

  async function handleSignOut() {
    try {
      await fetch("/api/v1/auth/me", { method: "POST" });
    } finally {
      router.push(`/${locale}`);
      router.refresh();
    }
  }

  const tabs: Array<{ key: TabKey; labelEn: string; labelHi: string }> = [
    { key: "orders", labelEn: "Orders", labelHi: "मेरे ऑर्डर" },
    { key: "measurements", labelEn: "Measurement Book", labelHi: "माप पुस्तिका" },
    { key: "studio", labelEn: "Design Studio & Quotes", labelHi: "कस्टम डिज़ाइन व कोटेशन" },
    { key: "appointments", labelEn: "Appointments", labelHi: "अपॉइंटमेंट" },
    { key: "wishlist", labelEn: "Wishlist", labelHi: "विशलिस्ट" },
    { key: "notifications", labelEn: "Notifications", labelHi: "सूचनाएं" },
    { key: "profile", labelEn: "Profile & DPDP", labelHi: "प्रोफ़ाइल व गोपनीयता" },
  ];

  const tabLoadingSkeleton = (
    <div className="grid gap-4 sm:grid-cols-2" aria-busy="true" role="status">
      <span className="sr-only">
        {locale === "hi" ? "डेटा लोड हो रहा है..." : "Loading account section..."}
      </span>
      {[0, 1].map((idx) => (
        <div key={idx} className="h-32 animate-pulse border border-[#B89A62]/25 bg-[#EFE7D9]" />
      ))}
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#B89A62]/30 pb-4">
        <div
          role="tablist"
          aria-label={locale === "hi" ? "खाता अनुभाग" : "Account sections"}
          className="flex w-full flex-nowrap gap-2 overflow-x-auto pb-1.5 sm:w-auto sm:flex-wrap sm:overflow-visible sm:pb-0"
        >
          {tabs.map((t, index) => (
            <button
              key={t.key}
              id={`account-tab-${t.key}`}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              aria-controls="account-panel"
              tabIndex={tab === t.key ? 0 : -1}
              onKeyDown={(e) => {
                if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                  e.preventDefault();
                  const delta = e.key === "ArrowRight" ? 1 : -1;
                  const next = tabs[(index + delta + tabs.length) % tabs.length]!;
                  setTab(next.key);
                  setBanner(null);
                  document.getElementById(`account-tab-${next.key}`)?.focus();
                }
              }}
              onClick={() => {
                setTab(t.key);
                setBanner(null);
              }}
              className={`min-h-11 shrink-0 border px-3.5 text-xs font-medium whitespace-nowrap transition-colors ${
                tab === t.key
                  ? "border-[#651E35] bg-[#651E35] text-white"
                  : "border-[#B89A62]/40 bg-white text-[#292525] hover:border-[#651E35]"
              }`}
            >
              {locale === "hi" ? t.labelHi : t.labelEn}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={handleSignOut}
          className="inline-flex min-h-11 shrink-0 items-center gap-2 border border-[#B89A62] bg-white px-4 text-xs font-medium text-[#292525] hover:bg-[#F2E9DC]"
        >
          <LogOut className="h-4 w-4" />
          <span>{locale === "hi" ? "साइन आउट" : "Sign Out"}</span>
        </button>
      </div>

      {banner && (
        <div
          role={banner.type === "err" ? "alert" : "status"}
          aria-live={banner.type === "err" ? "assertive" : "polite"}
          className={`border p-4 text-xs font-medium ${
            banner.type === "err"
              ? "border-[#651E35] bg-[#651E35]/10 text-[#651E35]"
              : "border-[#B89A62] bg-[#F2E9DC] text-[#292525]"
          }`}
        >
          {banner.text}
        </div>
      )}

      <div id="account-panel" role="tabpanel" aria-labelledby={`account-tab-${tab}`}>
        {tabErrors[tab] && (
          <div
            role="alert"
            className="mb-4 flex flex-wrap items-center justify-between gap-3 border border-[#651E35] bg-[#651E35]/10 p-4 text-xs text-[#651E35]"
          >
            <span>{tabErrors[tab]}</span>
            <button
              type="button"
              onClick={() => void loadTabData(tab)}
              className="min-h-11 border border-[#651E35] bg-white px-4 font-semibold uppercase hover:bg-[#F2E9DC]"
            >
              {locale === "hi" ? "पुनः प्रयास करें" : "Retry"}
            </button>
          </div>
        )}

        {!loadedTabs[tab] && !tabErrors[tab] && tabLoadingSkeleton}

        {loadedTabs[tab] && tab === "orders" && (
          <div className="grid gap-6 lg:grid-cols-12">
            <div className="space-y-3 lg:col-span-6">
              {orders.length === 0 ? (
                <div className="border border-[#B89A62]/30 bg-white p-6 text-sm text-[#575050]">
                  <p>
                    {locale === "hi"
                      ? "कोई ऑर्डर नहीं मिला।"
                      : "You have not placed any orders yet."}
                  </p>
                  <Link
                    href={`/${locale}/collections`}
                    className="mt-3 inline-flex min-h-11 items-center bg-[#651E35] px-4 text-xs font-medium text-white uppercase"
                  >
                    {locale === "hi" ? "कलेक्शन देखें" : "Explore Collections"}
                  </Link>
                </div>
              ) : (
                orders.map((o) => (
                  <div key={o.OrderId} className="border border-[#B89A62]/35 bg-white p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="font-mono text-sm font-semibold text-[#651E35]">
                          {o.OrderNumber}
                        </p>
                        <p className="text-xs text-[#575050]">
                          {formatOrderChannel(o.OrderChannel, locale)} ·{" "}
                          {locale === "hi" ? "स्थिति:" : "Status:"}{" "}
                          <strong className="text-[#292525]">
                            {formatOrderStatus(o.Status, locale)}
                          </strong>
                        </p>
                      </div>
                      <p className="text-sm font-semibold text-[#292525]">
                        {formatInr(parseInrToPaise(o.TotalAmount), locale)}
                      </p>
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-[#575050]">
                      <span>
                        {locale === "hi" ? "भुगतान:" : "Paid:"}{" "}
                        {formatInr(parseInrToPaise(o.PaidAmount), locale)}
                      </span>
                      <span>
                        {locale === "hi" ? "पिकअप शेष:" : "Pickup Balance:"}{" "}
                        {formatInr(parseInrToPaise(o.RemainingBalance), locale)}
                      </span>
                    </div>
                    {o.PickupReference && (
                      <p className="mt-2 bg-[#F2E9DC] px-2.5 py-1 text-xs font-medium text-[#651E35]">
                        {locale === "hi" ? "पिकअप संदर्भ:" : "Pickup Ref:"} {o.PickupReference}
                        {o.DigitalReceiptNumber
                          ? ` · ${locale === "hi" ? "रसीद:" : "Receipt:"} ${o.DigitalReceiptNumber}`
                          : ""}
                      </p>
                    )}
                    <div className="mt-4 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => inspectOrder(o.OrderId)}
                        className="min-h-11 border border-[#651E35] px-4 text-xs font-medium text-[#651E35]"
                      >
                        {locale === "hi" ? "विवरण देखें" : "Inspect Details"}
                      </button>
                      {(o.Status === "AWAITING_ADVANCE" || o.Status === "PAYMENT_VERIFICATION") && (
                        <button
                          type="button"
                          onClick={() => handleOrderPay(o.OrderId, "ADVANCE")}
                          className="min-h-11 bg-[#651E35] px-4 text-xs font-medium text-white"
                        >
                          {locale === "hi"
                            ? "आवश्यक अग्रिम भुगतान करें"
                            : "Pay Required Online Amount"}
                        </button>
                      )}
                      {o.Status === "READY_FOR_PICKUP" && Number(o.RemainingBalance) > 0 && (
                        <button
                          type="button"
                          onClick={() => handleOrderPay(o.OrderId, "REMAINING_BALANCE")}
                          className="min-h-11 bg-[#651E35] px-4 text-xs font-medium text-white"
                        >
                          {locale === "hi"
                            ? "शेष राशि ऑनलाइन चुकाएं"
                            : "Pay Remaining Balance Online"}
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="lg:col-span-6">
              {selectedOrder ? (
                <div className="space-y-5 border border-[#B89A62]/40 bg-white p-6">
                  <h2 className="font-serif text-2xl font-medium text-[#651E35]">
                    {selectedOrder.order.OrderNumber}
                  </h2>
                  <p className="text-xs text-[#575050]">
                    {formatOrderChannel(selectedOrder.order.OrderChannel, locale)} ·{" "}
                    {formatOrderStatus(selectedOrder.order.Status, locale)}
                  </p>
                  <ul className="space-y-2 border-t border-[#F2E9DC] pt-3 text-xs">
                    {selectedOrder.items.map((it) => (
                      <li key={it.OrderItemId} className="flex justify-between gap-2">
                        <span>
                          {locale === "hi" && it.TitleHi ? it.TitleHi : it.TitleEn} × {it.Quantity}{" "}
                          {unitLabel(it.Unit, locale)}
                        </span>
                        <span className="shrink-0 font-semibold">
                          {formatInr(parseInrToPaise(it.LineTotal), locale)}
                        </span>
                      </li>
                    ))}
                  </ul>

                  {(selectedOrder.order.SubtotalAmount !== undefined ||
                    selectedOrder.order.DiscountAmount !== undefined ||
                    selectedOrder.order.TaxAmount !== undefined) && (
                    <div className="space-y-1 border-t border-[#F2E9DC] pt-3 text-xs text-[#575050]">
                      {selectedOrder.order.SubtotalAmount !== undefined && (
                        <div className="flex justify-between">
                          <span>{locale === "hi" ? "उप-योग" : "Subtotal"}</span>
                          <span>
                            {formatInr(parseInrToPaise(selectedOrder.order.SubtotalAmount), locale)}
                          </span>
                        </div>
                      )}
                      {Number(selectedOrder.order.DiscountAmount ?? 0) > 0 && (
                        <div className="flex justify-between text-[#651E35]">
                          <span>{locale === "hi" ? "छूट" : "Discount"}</span>
                          <span>
                            -
                            {formatInr(
                              parseInrToPaise(selectedOrder.order.DiscountAmount ?? 0),
                              locale,
                            )}
                          </span>
                        </div>
                      )}
                      {selectedOrder.order.TaxAmount !== undefined && (
                        <div className="flex justify-between">
                          <span>{locale === "hi" ? "जीएसटी (कर)" : "GST / Tax"}</span>
                          <span>
                            {formatInr(parseInrToPaise(selectedOrder.order.TaxAmount), locale)}
                          </span>
                        </div>
                      )}
                    </div>
                  )}

                  {selectedOrder.payments.length > 0 && (
                    <div className="space-y-1.5 border-t border-[#F2E9DC] pt-3 text-xs">
                      <h3 className="font-semibold uppercase text-[#575050]">
                        {locale === "hi" ? "भुगतान रिकॉर्ड" : "Payments"}
                      </h3>
                      {selectedOrder.payments.map((p) => (
                        <div
                          key={p.PaymentId}
                          className="flex justify-between gap-2 bg-[#FAF7F0] p-2"
                        >
                          <span>
                            {p.PaymentPurpose === "ADVANCE"
                              ? locale === "hi"
                                ? "15% अग्रिम"
                                : "15% Advance"
                              : locale === "hi"
                                ? "शेष राशि"
                                : "Balance"}{" "}
                            · {formatPaymentStatus(p.Status, locale)}
                          </span>
                          <span className="font-semibold">
                            {formatInr(parseInrToPaise(p.PaidAmount || p.ExpectedAmount), locale)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {selectedOrder.pickup && (
                    <div className="border border-[#B89A62] bg-[#FAF7F0] p-3 text-xs">
                      <p className="font-semibold text-[#651E35]">
                        {locale === "hi" ? "इन-स्टोर पिकअप संदर्भ:" : "In-Store Pickup Reference:"}{" "}
                        {selectedOrder.pickup.PickupReference}
                      </p>
                      {selectedOrder.pickup.PickupInstructions && (
                        <p className="mt-1">{selectedOrder.pickup.PickupInstructions}</p>
                      )}
                      {selectedOrder.pickup.DigitalReceiptNumber && (
                        <p className="mt-1 font-medium text-[#292525]">
                          {locale === "hi" ? "पूर्ण रसीद:" : "Completed Receipt:"}{" "}
                          {selectedOrder.pickup.DigitalReceiptNumber}
                        </p>
                      )}
                    </div>
                  )}

                  <div>
                    <h3 className="text-xs font-semibold uppercase text-[#575050]">
                      {locale === "hi"
                        ? "उत्पादन और ऑर्डर टाइमलाइन"
                        : "Production & Order Timeline"}
                    </h3>
                    <ul className="mt-2 space-y-1.5 text-xs text-[#292525]/85">
                      {selectedOrder.history.map((h, i) => (
                        <li key={i} className="border-l-2 border-[#B89A62] pl-2.5">
                          <strong>{formatOrderStatus(h.ToStatus, locale)}</strong> —{" "}
                          {h.Remarks ?? ""} ({formatIstDate(h.CreatedAtUtc, locale)})
                        </li>
                      ))}
                    </ul>
                  </div>

                  {![
                    "PICKED_UP",
                    "COMPLETED",
                    "CANCELLED",
                    "REFUNDED",
                    "CANCELLATION_REQUESTED",
                  ].includes(selectedOrder.order.Status) && (
                    <div className="space-y-2.5 border-t border-[#F2E9DC] pt-4 text-xs">
                      <p className="font-semibold text-[#651E35]">
                        {locale === "hi" ? "रद्दीकरण अनुरोध" : "Request Cancellation"}
                      </p>
                      <input
                        aria-label={
                          locale === "hi" ? "रद्दीकरण का कारण" : "Reason for cancellation"
                        }
                        value={cancelReason}
                        maxLength={300}
                        onChange={(e) => setCancelReason(e.target.value)}
                        placeholder={
                          locale === "hi"
                            ? "रद्दीकरण का कारण (कम से कम 5 अक्षर)"
                            : "Reason for cancellation (min 5 characters)"
                        }
                        className="h-11 w-full border border-[#B89A62]/50 px-3"
                      />
                      <label className="flex min-h-11 cursor-pointer items-start gap-2.5">
                        <input
                          type="checkbox"
                          checked={cancelAck}
                          onChange={(e) => setCancelAck(e.target.checked)}
                          className="mt-0.5 h-5 w-5 shrink-0 accent-[#651E35]"
                        />
                        <span>
                          {locale === "hi"
                            ? "मैं समझती हूँ कि स्वीकृत कस्टम ऑर्डर ग्राहक द्वारा रद्द करने पर अग्रिम राशि जब्त हो सकती है (जब तक प्रबंधन अन्यथा स्वीकृति न दे)।"
                            : "I understand customer-initiated cancellation of approved custom orders forfeits advance payment unless approved otherwise by management."}
                        </span>
                      </label>
                      <button
                        type="button"
                        onClick={() => handleOrderCancel(selectedOrder.order.OrderId)}
                        className="min-h-11 border border-[#651E35] px-4 font-medium text-[#651E35]"
                      >
                        {locale === "hi" ? "रद्दीकरण अनुरोध भेजें" : "Submit Cancellation Request"}
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="border border-[#B89A62]/25 bg-white p-6 text-xs text-[#575050]">
                  {locale === "hi"
                    ? "आइटम, स्थिति टाइमलाइन और इन-स्टोर पिकअप विवरण देखने के लिए कोई ऑर्डर चुनें।"
                    : "Select an order to inspect items, status timeline, and in-store pickup details."}
                </div>
              )}
            </div>
          </div>
        )}

        {loadedTabs[tab] && tab === "measurements" && (
          <div className="grid gap-8 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-6">
              <form
                noValidate
                onSubmit={handleCreateMeasurement}
                className="space-y-3 border border-[#B89A62]/35 bg-white p-5"
              >
                <h2 className="font-serif text-xl font-medium text-[#651E35]">
                  {locale === "hi" ? "माप प्रोफ़ाइल जोड़ें" : "Add Measurement Profile"}
                </h2>
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <select
                    aria-label={locale === "hi" ? "परिधान प्रकार" : "Garment type"}
                    value={newGarmentType}
                    onChange={(e) =>
                      setNewGarmentType(
                        e.target.value as
                          "BLOUSE" | "LEHENGA" | "SALWAR_SUIT" | "KURTI" | "GOWN" | "OTHER",
                      )
                    }
                    className="h-11 border border-[#B89A62]/50 bg-white px-2"
                  >
                    <option value="BLOUSE">{locale === "hi" ? "ब्लाउज़" : "Blouse"}</option>
                    <option value="LEHENGA">{locale === "hi" ? "लहंगा" : "Lehenga"}</option>
                    <option value="SALWAR_SUIT">
                      {locale === "hi" ? "सलवार सूट" : "Salwar Suit"}
                    </option>
                    <option value="KURTI">{locale === "hi" ? "कुर्ती" : "Kurti"}</option>
                    <option value="GOWN">{locale === "hi" ? "गाउन" : "Gown"}</option>
                    <option value="OTHER">{locale === "hi" ? "अन्य" : "Other"}</option>
                  </select>
                  <select
                    aria-label={locale === "hi" ? "इकाई" : "Unit"}
                    value={newUnit}
                    onChange={(e) => setNewUnit(e.target.value as "INCH" | "CM")}
                    className="h-11 border border-[#B89A62]/50 bg-white px-2"
                  >
                    <option value="INCH">{locale === "hi" ? "इंच" : "Inches"}</option>
                    <option value="CM">{locale === "hi" ? "सेंटीमीटर" : "Centimeters"}</option>
                  </select>
                </div>
                <div>
                  <input
                    id="meas-label"
                    aria-label={locale === "hi" ? "माप प्रोफ़ाइल नाम" : "Measurement profile label"}
                    required
                    minLength={2}
                    maxLength={100}
                    placeholder={
                      locale === "hi"
                        ? "प्रोफ़ाइल नाम (उदा., ब्राइडल रिसेप्शन फ़िट)"
                        : "Profile Label (e.g., Bridal Reception Fit)"
                    }
                    value={newLabel}
                    aria-invalid={Boolean(measLabelError)}
                    aria-describedby={measLabelError ? "meas-label-err" : undefined}
                    onBlur={(e) =>
                      setMeasLabelError(
                        validateLengthRange(
                          e.currentTarget.value,
                          2,
                          100,
                          locale,
                          "Profile label",
                          "प्रोफ़ाइल नाम",
                        ),
                      )
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      setNewLabel(val);
                      if (measLabelError) {
                        setMeasLabelError(
                          validateLengthRange(
                            val,
                            2,
                            100,
                            locale,
                            "Profile label",
                            "प्रोफ़ाइल नाम",
                          ),
                        );
                      }
                    }}
                    className={`h-11 w-full border px-3 text-xs ${inputBorderClass(Boolean(measLabelError))}`}
                  />
                  {measLabelError && (
                    <p
                      id="meas-label-err"
                      role="alert"
                      className="mt-1 text-xs font-medium text-red-700"
                    >
                      {measLabelError}
                    </p>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  {newFields.map((f, idx) => {
                    const fErr = measFieldErrors[f.fieldKey] ?? null;
                    const fLabel = locale === "hi" ? f.fieldLabelHi : f.fieldLabelEn;
                    return (
                      <label key={f.fieldKey} className="space-y-1">
                        <span className="text-[#292525]/70">{fLabel}</span>
                        <input
                          type="number"
                          step="0.25"
                          min="0"
                          max="499"
                          value={f.value}
                          aria-invalid={Boolean(fErr)}
                          onBlur={(e) =>
                            setMeasFieldErrors((prev) => ({
                              ...prev,
                              [f.fieldKey]: validateMeasurementNumber(
                                e.currentTarget.value,
                                locale,
                                fLabel,
                              ),
                            }))
                          }
                          onChange={(e) => {
                            const val = e.target.value;
                            const copy = [...newFields];
                            copy[idx] = { ...f, value: val };
                            setNewFields(copy);
                            if (fErr) {
                              setMeasFieldErrors((prev) => ({
                                ...prev,
                                [f.fieldKey]: validateMeasurementNumber(val, locale, fLabel),
                              }));
                            }
                          }}
                          className={`h-11 w-full border px-2 ${inputBorderClass(Boolean(fErr))}`}
                        />
                        {fErr && (
                          <p role="alert" className="text-[11px] font-medium text-red-700">
                            {fErr}
                          </p>
                        )}
                      </label>
                    );
                  })}
                </div>
                <button
                  type="submit"
                  className="inline-flex min-h-11 items-center bg-[#651E35] px-5 text-xs font-medium text-white uppercase"
                >
                  {locale === "hi" ? "माप सहेजें" : "Save Measurements"}
                </button>
              </form>

              {measurements.map((mp) => (
                <div
                  key={mp.MeasurementProfileId}
                  className="border border-[#B89A62]/30 bg-white p-4 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-serif text-lg font-medium text-[#292525]">
                        {mp.ProfileLabel}
                      </p>
                      <p className="text-[#292525]/65">
                        {mp.GarmentType} · {unitLabel(mp.Unit, locale)} · v{mp.CurrentVersion}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => inspectMeasurement(mp.MeasurementProfileId)}
                      className="min-h-11 border border-[#651E35] px-3 font-medium text-[#651E35]"
                    >
                      {locale === "hi" ? "देखें व इतिहास" : "View & History"}
                    </button>
                  </div>
                  <p className="mt-2 text-[11px] text-[#292525]/70">
                    {mp.CustomerConfirmedAtUtc
                      ? locale === "hi"
                        ? "✓ ग्राहक द्वारा पुष्ट"
                        : "✓ Client Confirmed"
                      : locale === "hi"
                        ? "ग्राहक पुष्टि लंबित"
                        : "Pending client confirmation"}{" "}
                    ·{" "}
                    {mp.DesignerVerifiedAtUtc
                      ? locale === "hi"
                        ? "✓ मास्टर द्वारा सत्यापित"
                        : "✓ Tailor Verified"
                      : locale === "hi"
                        ? "स्टूडियो सत्यापन की प्रतीक्षा में"
                        : "Awaiting studio verification"}
                  </p>
                </div>
              ))}
            </div>

            <div className="lg:col-span-6">
              {selectedMeas ? (
                <div className="space-y-4 border border-[#B89A62]/40 bg-white p-6 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3 className="font-serif text-2xl font-medium text-[#651E35]">
                      {selectedMeas.profile.ProfileLabel} (v{selectedMeas.profile.CurrentVersion})
                    </h3>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          editingMeas ? setEditingMeas(false) : startEditMeasurement(selectedMeas)
                        }
                        className="inline-flex min-h-11 items-center gap-1 border border-[#651E35] px-4 font-medium text-[#651E35] hover:bg-[#FAF7F0]"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        <span>
                          {editingMeas
                            ? locale === "hi"
                              ? "संपादन बंद करें"
                              : "Close Edit"
                            : locale === "hi"
                              ? "माप संपादित करें"
                              : "Edit Dimensions"}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          confirmMeasurement(selectedMeas.profile.MeasurementProfileId)
                        }
                        className="inline-flex min-h-11 items-center gap-1 bg-[#651E35] px-4 font-medium text-white"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>{locale === "hi" ? "माप की पुष्टि करें" : "Confirm Dimensions"}</span>
                      </button>
                    </div>
                  </div>
                  {editingMeas && (
                    <form
                      onSubmit={handleUpdateMeasurement}
                      className="space-y-3 border border-[#B89A62] bg-[#FAF7F0] p-4"
                    >
                      <p className="font-semibold text-[#651E35]">
                        {locale === "hi"
                          ? "नया माप संस्करण सहेजें"
                          : "Save Revised Measurement Version"}
                      </p>
                      <div className="grid gap-2 sm:grid-cols-2">
                        <label className="space-y-1">
                          <span className="block font-medium text-[#292525]">
                            {locale === "hi" ? "प्रोफ़ाइल नाम" : "Profile Label"}
                          </span>
                          <input
                            value={editLabel}
                            onChange={(e) => setEditLabel(e.target.value)}
                            maxLength={80}
                            className="h-11 w-full border border-[#B89A62]/50 bg-white px-2.5"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="block font-medium text-[#292525]">
                            {locale === "hi" ? "इकाई" : "Unit"}
                          </span>
                          <select
                            value={editUnit}
                            onChange={(e) => setEditUnit(e.target.value as "INCH" | "CM")}
                            className="h-11 w-full border border-[#B89A62]/50 bg-white px-2.5"
                          >
                            <option value="INCH">{locale === "hi" ? "इंच" : "Inches"}</option>
                            <option value="CM">{locale === "hi" ? "सेमी" : "Centimeters"}</option>
                          </select>
                        </label>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        {editFields.map((f, idx) => (
                          <label key={f.fieldKey} className="space-y-1">
                            <span className="text-[#575050]">
                              {locale === "hi" && f.fieldLabelHi ? f.fieldLabelHi : f.fieldLabelEn}
                            </span>
                            <input
                              type="number"
                              step="0.25"
                              min={0}
                              max={499}
                              value={f.value}
                              onChange={(e) => {
                                const next = [...editFields];
                                next[idx] = { ...f, value: e.target.value };
                                setEditFields(next);
                              }}
                              className="h-11 w-full border border-[#B89A62]/50 bg-white px-2"
                            />
                          </label>
                        ))}
                      </div>
                      <label className="block space-y-1">
                        <span className="text-[#575050]">
                          {locale === "hi"
                            ? "बदलाव का कारण (वैकल्पिक)"
                            : "Change Reason (Optional)"}
                        </span>
                        <input
                          value={editReason}
                          onChange={(e) => setEditReason(e.target.value)}
                          maxLength={200}
                          placeholder={
                            locale === "hi"
                              ? "उदा., फिटिंग ट्रायल के बाद सुधार"
                              : "e.g., Adjusted after studio trial"
                          }
                          className="h-11 w-full border border-[#B89A62]/50 bg-white px-2.5"
                        />
                      </label>
                      <button
                        type="submit"
                        className="min-h-11 bg-[#651E35] px-4 font-medium text-white uppercase"
                      >
                        {locale === "hi" ? "संशोधन सहेजें" : "Save Revision"}
                      </button>
                    </form>
                  )}
                  <div className="grid grid-cols-2 gap-2 border-t border-[#F2E9DC] pt-3">
                    {selectedMeas.entries.map((e) => {
                      const hiLabel = DEFAULT_FIELDS.find(
                        (d) => d.fieldKey === e.FieldKey,
                      )?.fieldLabelHi;
                      return (
                        <div key={e.MeasurementEntryId} className="bg-[#FAF7F0] p-2.5">
                          <p className="text-[#575050]">
                            {locale === "hi" && hiLabel ? hiLabel : e.FieldLabelEn}
                          </p>
                          <p className="text-sm font-semibold">
                            {e.NumericValue} {unitLabel(selectedMeas.profile.Unit, locale)}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                  <div>
                    <p className="font-semibold uppercase text-[#575050]">
                      {locale === "hi" ? "संशोधन ऑडिट इतिहास" : "Revision Audit Trail"}
                    </p>
                    <ul className="mt-2 space-y-1.5">
                      {selectedMeas.history.map((h) => (
                        <li key={h.VersionNumber} className="border-l-2 border-[#B89A62] pl-2">
                          v{h.VersionNumber} ·{" "}
                          {h.ChangeReason ?? (locale === "hi" ? "अपडेट किया गया" : "Updated")} (
                          {formatIstDate(h.CreatedAtUtc, locale)})
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              ) : (
                <div className="border border-[#B89A62]/25 bg-white p-6 text-xs text-[#575050]">
                  {locale === "hi"
                    ? "माप, पुष्टि स्थिति और संस्करण इतिहास देखने के लिए किसी प्रोफ़ाइल का चयन करें।"
                    : "Select any measurement profile to inspect dimensions, confirmation state, and version history."}
                </div>
              )}
            </div>
          </div>
        )}

        {loadedTabs[tab] && tab === "studio" && (
          <div className="grid gap-8 lg:grid-cols-12">
            <div className="space-y-3 lg:col-span-5">
              {studioList.length === 0 ? (
                <div className="border border-[#B89A62]/30 bg-white p-6 text-sm text-[#575050]">
                  <p>
                    {locale === "hi"
                      ? "अभी तक कोई कस्टम डिज़ाइन अनुरोध सबमिट नहीं किया गया है।"
                      : "No custom design requests submitted yet."}
                  </p>
                  <Link
                    href={`/${locale}/custom-design-studio`}
                    className="mt-3 inline-flex min-h-11 items-center bg-[#651E35] px-4 text-xs font-medium text-white uppercase"
                  >
                    {locale === "hi" ? "कस्टम डिज़ाइन स्टूडियो खोलें" : "Open Custom Design Studio"}
                  </Link>
                </div>
              ) : (
                studioList.map((dr) => (
                  <div
                    key={dr.DesignRequestId}
                    className="border border-[#B89A62]/35 bg-white p-4 text-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-mono font-semibold text-[#651E35]">{dr.RequestCode}</p>
                        <p className="mt-0.5 text-sm font-medium">{dr.GarmentCategory}</p>
                        <p className="text-[#575050]">
                          {locale === "hi" ? "स्थिति:" : "Status:"}{" "}
                          {formatStudioStatus(dr.Status, locale)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => inspectDesignRequest(dr.DesignRequestId)}
                        className="min-h-11 border border-[#651E35] px-3 font-medium text-[#651E35]"
                      >
                        {locale === "hi" ? "विवरण व कोटेशन देखें" : "Open Brief & Quote"}
                      </button>
                    </div>
                    {dr.LatestQuotationCode && (
                      <p className="mt-2 bg-[#F2E9DC] p-2 font-medium text-[#651E35]">
                        {locale === "hi" ? "कोटेशन" : "Quote"} {dr.LatestQuotationCode} (
                        {dr.LatestQuotationStatus
                          ? formatQuoteStatus(dr.LatestQuotationStatus, locale)
                          : ""}
                        ) · {formatInr(parseInrToPaise(dr.LatestTotalAmount ?? 0), locale)}
                      </p>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="lg:col-span-7">
              {selectedDr ? (
                <div className="space-y-5 border border-[#B89A62]/40 bg-white p-6 text-xs">
                  <div className="border-b border-[#F2E9DC] pb-3">
                    <p className="font-mono text-[#651E35]">{selectedDr.request.RequestCode}</p>
                    <h3 className="font-serif text-2xl font-medium">
                      {selectedDr.request.GarmentCategory}
                    </h3>
                    {selectedDr.request.SpecialInstructions && (
                      <p className="mt-2 text-[#292525]/85">
                        {selectedDr.request.SpecialInstructions}
                      </p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold uppercase text-[#575050]">
                        {locale === "hi" ? "निजी संदर्भ फ़ाइलें" : "Private Reference Files"}
                      </p>
                      <label className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 border border-[#651E35] px-3 font-medium text-[#651E35] hover:bg-[#FAF7F0]">
                        <Upload className="h-3.5 w-3.5" />
                        <span>
                          {drUploadBusy
                            ? locale === "hi"
                              ? "अपलोड हो रहा है..."
                              : "Uploading..."
                            : locale === "hi"
                              ? "फ़ाइल जोड़ें"
                              : "Add Attachment"}
                        </span>
                        <input
                          type="file"
                          accept=".png,.jpg,.jpeg,.webp,.pdf"
                          disabled={drUploadBusy}
                          onChange={(e) => {
                            const input = e.currentTarget;
                            const file = input.files?.[0] ?? null;
                            void handleUploadDrAttachment(
                              selectedDr.request.DesignRequestId,
                              file,
                            ).finally(() => {
                              input.value = "";
                            });
                          }}
                          className="sr-only"
                        />
                      </label>
                    </div>
                    {selectedDr.attachments.length > 0 ? (
                      <div className="flex flex-wrap gap-2">
                        {selectedDr.attachments.map((att) => (
                          <a
                            key={att.DesignAttachmentId}
                            href={`/api/files/private/${att.DesignAttachmentId}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex min-h-11 items-center gap-1.5 border border-[#B89A62]/50 bg-[#FAF7F0] px-3 text-[#651E35] underline"
                          >
                            <FileText className="h-3.5 w-3.5" />
                            <span>{att.OriginalFileNameSanitized}</span>
                          </a>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[#575050]">
                        {locale === "hi"
                          ? "कोई संदर्भ फ़ाइल संलग्न नहीं है।"
                          : "No private reference files attached yet."}
                      </p>
                    )}
                  </div>

                  {selectedDr.quotations[0] && (
                    <div className="space-y-3 border border-[#651E35]/30 bg-[#FAF7F0] p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-semibold text-[#651E35]">
                          {locale === "hi" ? "कोटेशन" : "Quotation"}{" "}
                          {selectedDr.quotations[0].QuotationCode} (
                          {formatQuoteStatus(selectedDr.quotations[0].Status, locale)})
                        </p>
                        <p className="font-semibold">
                          {locale === "hi" ? "कुल राशि:" : "Total:"}{" "}
                          {formatInr(parseInrToPaise(selectedDr.quotations[0].TotalAmount), locale)}
                        </p>
                      </div>
                      <ul className="space-y-1 border-y border-[#B89A62]/30 py-2">
                        {selectedDr.latestQuoteItems.map((qi) => (
                          <li key={qi.QuotationItemId} className="flex justify-between gap-2">
                            <span>
                              [{formatQuoteItemType(qi.ItemType, locale)}]{" "}
                              {locale === "hi" && qi.TitleHi ? qi.TitleHi : qi.TitleEn} (
                              {qi.Quantity} {unitLabel(qi.Unit, locale)})
                            </span>
                            <span className="shrink-0">
                              {formatInr(parseInrToPaise(qi.LineTotal), locale)}
                            </span>
                          </li>
                        ))}
                      </ul>
                      <p>
                        {locale === "hi" ? "आवश्यक अग्रिम" : "Required Advance"} (
                        {selectedDr.quotations[0].AdvancePercentage}%):{" "}
                        <strong className="text-[#651E35]">
                          {formatInr(
                            parseInrToPaise(selectedDr.quotations[0].RequiredAdvanceAmount),
                            locale,
                          )}
                        </strong>{" "}
                        · {locale === "hi" ? "अनुमानित कारीगरी समय:" : "Est. Craft Time:"}{" "}
                        {selectedDr.quotations[0].EstimatedDeliveryDays}{" "}
                        {locale === "hi" ? "दिन" : "days"}
                      </p>
                      <p className="text-[11px] text-[#292525]/70">
                        {locale === "hi" ? "शर्तें:" : "Terms:"}{" "}
                        {selectedDr.quotations[0].TermsSnapshot}
                      </p>

                      {selectedDr.quotations[0].Status === "SENT" && (
                        <div className="space-y-3 border-t border-[#B89A62]/30 pt-3">
                          <label className="flex min-h-11 cursor-pointer items-start gap-2.5">
                            <input
                              type="checkbox"
                              checked={acceptAdvanceTerms}
                              onChange={(e) => setAcceptAdvanceTerms(e.target.checked)}
                              className="mt-0.5 h-5 w-5 shrink-0 accent-[#651E35]"
                            />
                            <span>
                              {locale === "hi"
                                ? `मैं आइटम-वार कोटेशन की शर्तों को स्वीकार करती हूँ और समझती हूँ कि ${selectedDr.quotations[0].AdvancePercentage}% अग्रिम स्टूडियो उत्पादन शुरू करता है तथा ग्राहक द्वारा रद्द करने पर वापस नहीं होता।`
                                : `I accept the itemized quotation terms and understand the ${selectedDr.quotations[0].AdvancePercentage}% advance initiates studio production and is non-refundable upon client cancellation.`}
                            </span>
                          </label>
                          <input
                            aria-label={
                              locale === "hi"
                                ? "टिप्पणी या संशोधन नोट्स"
                                : "Remarks or revision notes"
                            }
                            value={quoteRemarks}
                            maxLength={1000}
                            onChange={(e) => setQuoteRemarks(e.target.value)}
                            placeholder={
                              locale === "hi"
                                ? "टिप्पणी या संशोधन अनुरोध (वैकल्पिक)"
                                : "Remarks or revision notes (optional)"
                            }
                            className="h-11 w-full border border-[#B89A62]/50 bg-white px-3"
                          />
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                handleQuoteDecision(
                                  selectedDr.quotations[0]!.QuotationId,
                                  "APPROVED",
                                )
                              }
                              className="min-h-11 bg-[#651E35] px-4 font-medium text-white uppercase"
                            >
                              {locale === "hi"
                                ? `स्वीकृत करें और ${selectedDr.quotations[0].AdvancePercentage}% अग्रिम भुगतान करें`
                                : `Approve & Pay ${selectedDr.quotations[0].AdvancePercentage}% Advance`}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                handleQuoteDecision(
                                  selectedDr.quotations[0]!.QuotationId,
                                  "REVISION_REQUESTED",
                                )
                              }
                              className="min-h-11 border border-[#B89A62] bg-white px-3 font-medium text-[#292525]"
                            >
                              {locale === "hi" ? "संशोधन का अनुरोध करें" : "Request Revision"}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                handleQuoteDecision(
                                  selectedDr.quotations[0]!.QuotationId,
                                  "REJECTED",
                                )
                              }
                              className="min-h-11 border border-[#651E35] bg-white px-3 font-medium text-[#651E35]"
                            >
                              {locale === "hi" ? "कोटेशन अस्वीकार करें" : "Decline Quote"}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="space-y-2 border-t border-[#F2E9DC] pt-3">
                    <p className="font-semibold uppercase text-[#292525]/70">
                      {locale === "hi" ? "डिज़ाइनर संवाद" : "Designer Thread"}
                    </p>
                    <div className="max-h-48 space-y-2 overflow-y-auto">
                      {selectedDr.comments.map((c) => (
                        <div key={c.DesignCommentId} className="bg-[#FAF7F0] p-2.5">
                          <p className="text-[11px] font-semibold text-[#651E35]">
                            {c.UserType === "STAFF"
                              ? locale === "hi"
                                ? "स्टूडियो डिज़ाइनर"
                                : "Studio Designer"
                              : locale === "hi"
                                ? "आप"
                                : "You"}
                          </p>
                          <p>{c.Body}</p>
                        </div>
                      ))}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <input
                        aria-label={
                          locale === "hi" ? "डिज़ाइनर के लिए संदेश" : "Message to designer"
                        }
                        value={drComment}
                        maxLength={2000}
                        onChange={(e) => setDrComment(e.target.value)}
                        placeholder={
                          locale === "hi"
                            ? "डिज़ाइनर को संदेश लिखें..."
                            : "Write a message to the designer..."
                        }
                        className="h-11 min-w-0 flex-1 border border-[#B89A62]/50 px-3"
                      />
                      <button
                        type="button"
                        onClick={() => postDrComment(selectedDr.request.DesignRequestId)}
                        className="min-h-11 bg-[#651E35] px-5 font-medium text-white"
                      >
                        {locale === "hi" ? "भेजें" : "Send"}
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="border border-[#B89A62]/25 bg-white p-6 text-xs text-[#575050]">
                  {locale === "hi"
                    ? "निजी स्केच, डिज़ाइनर संदेश देखने या आइटम-वार कोटेशन स्वीकृत करने के लिए कोई अनुरोध चुनें।"
                    : "Select a Custom Design Studio brief to inspect private sketches, designer messages, or approve itemized quotations."}
                </div>
              )}
            </div>
          </div>
        )}

        {loadedTabs[tab] && tab === "appointments" && (
          <div className="space-y-4">
            <div className="flex justify-end">
              <Link
                href={`/${locale}/appointments`}
                className="inline-flex min-h-11 items-center bg-[#651E35] px-5 text-xs font-medium text-white uppercase"
              >
                {locale === "hi" ? "नया अपॉइंटमेंट बुक करें" : "Book New Appointment"}
              </Link>
            </div>
            {appointments.length === 0 ? (
              <p className="border border-[#B89A62]/30 bg-white p-6 text-sm text-[#575050]">
                {locale === "hi"
                  ? "अभी तक कोई अपॉइंटमेंट बुक नहीं है।"
                  : "No appointments booked yet."}
              </p>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                {appointments.map((apt) => (
                  <div
                    key={apt.AppointmentId}
                    className="border border-[#B89A62]/35 bg-white p-5 text-xs"
                  >
                    <div className="flex justify-between gap-2">
                      <p className="font-mono font-semibold text-[#651E35]">
                        {apt.AppointmentCode}
                      </p>
                      <span className="font-semibold">
                        {formatAppointmentStatus(apt.Status, locale)}
                      </span>
                    </div>
                    <p className="mt-2 text-sm font-medium">
                      {apt.AppointmentDate} · {apt.StartTime}–{apt.EndTime} IST (
                      {apt.ConsultationMode === "VIDEO"
                        ? locale === "hi"
                          ? "वीडियो परामर्श"
                          : "Video Consultation"
                        : locale === "hi"
                          ? "इन-स्टोर विज़िट"
                          : "In-Store Studio"}
                      )
                    </p>
                    {apt.MeetingJoinUrl && isSafeHttpUrl(apt.MeetingJoinUrl) && (
                      <a
                        href={apt.MeetingJoinUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-2 inline-flex min-h-11 items-center font-semibold text-[#651E35] underline"
                      >
                        {locale === "hi"
                          ? "वीडियो परामर्श से जुड़ें →"
                          : "Join Video Consultation →"}
                      </a>
                    )}
                    {apt.Status !== "CANCELLED" && apt.Status !== "COMPLETED" && (
                      <div className="mt-3">
                        <button
                          type="button"
                          onClick={() => cancelAppointment(apt.AppointmentId)}
                          className="min-h-11 border border-[#651E35] px-4 text-[#651E35]"
                        >
                          {locale === "hi" ? "अपॉइंटमेंट रद्द करें" : "Cancel Appointment"}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {loadedTabs[tab] && tab === "wishlist" && (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {wishlist.length === 0 ? (
              <div className="border border-[#B89A62]/30 bg-white p-6 text-sm text-[#575050] sm:col-span-3">
                <p>{locale === "hi" ? "आपकी विशलिस्ट खाली है।" : "Your wishlist is empty."}</p>
                <Link
                  href={`/${locale}/collections`}
                  className="mt-3 inline-flex min-h-11 items-center bg-[#651E35] px-4 text-xs font-medium text-white uppercase"
                >
                  {locale === "hi" ? "कलेक्शन देखें" : "Explore Collections"}
                </Link>
              </div>
            ) : (
              wishlist.map((w) => (
                <div
                  key={w.ProductId}
                  className="flex items-center gap-4 border border-[#B89A62]/30 bg-white p-4"
                >
                  <div className="relative h-20 w-16 shrink-0 bg-[#F2E9DC]">
                    <Image
                      src={w.CardUrl ?? `/images/catalog/${w.Slug}-card.webp`}
                      alt={locale === "hi" ? w.NameHi : w.NameEn}
                      fill
                      sizes="64px"
                      className="object-cover"
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <Link
                      href={`/${locale}/products/${w.Slug}`}
                      className="font-serif text-base font-medium hover:text-[#651E35]"
                    >
                      {locale === "hi" ? w.NameHi : w.NameEn}
                    </Link>
                    <p className="text-xs font-semibold text-[#651E35]">
                      {formatInr(parseInrToPaise(w.StartingPrice), locale)}
                    </p>
                    <button
                      type="button"
                      onClick={() => toggleWishlist(w.ProductId)}
                      className="mt-1 inline-flex min-h-11 items-center text-xs text-[#575050] underline hover:text-[#651E35]"
                    >
                      {locale === "hi" ? "हटाएं" : "Remove"}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {loadedTabs[tab] && tab === "notifications" && (
          <div className="space-y-4">
            <div className="flex justify-end">
              <button
                type="button"
                onClick={markNotificationsRead}
                className="min-h-11 border border-[#651E35] px-4 text-xs font-medium text-[#651E35]"
              >
                {locale === "hi" ? "सभी को पढ़ा हुआ चिह्नित करें" : "Mark All Read"}
              </button>
            </div>
            {notifications.length === 0 ? (
              <p className="border border-[#B89A62]/30 bg-white p-6 text-sm text-[#575050]">
                {locale === "hi" ? "अभी कोई सूचना नहीं है।" : "No notifications yet."}
              </p>
            ) : (
              notifications.map((n) => (
                <div
                  key={n.NotificationId}
                  className={`border p-4 text-xs ${
                    n.ReadAtUtc
                      ? "border-[#B89A62]/25 bg-white"
                      : "border-[#651E35] bg-[#F2E9DC]/60"
                  }`}
                >
                  <p className="font-semibold text-[#651E35]">
                    {locale === "hi" && n.TitleHi ? n.TitleHi : n.TitleEn}
                  </p>
                  <p className="mt-1 text-[#292525]/80">
                    {locale === "hi" && n.BodyHi ? n.BodyHi : n.BodyEn}
                  </p>
                </div>
              ))
            )}
          </div>
        )}

        {loadedTabs[tab] && tab === "profile" && profile && (
          <div className="grid gap-6 lg:grid-cols-2">
            <form
              noValidate
              onSubmit={handleSaveProfile}
              className="space-y-4 border border-[#B89A62]/35 bg-white p-6 text-xs"
            >
              <h2 className="font-serif text-2xl font-medium text-[#651E35]">
                {locale === "hi" ? "प्रोफ़ाइल और प्राथमिकताएं" : "Profile & Preferences"}
              </h2>
              <div>
                <label htmlFor="prof-name" className="block font-medium uppercase">
                  {locale === "hi" ? "पूरा नाम" : "Full Name"}
                </label>
                <input
                  id="prof-name"
                  required
                  minLength={2}
                  maxLength={150}
                  value={profile.FullName}
                  aria-invalid={Boolean(profileNameError)}
                  aria-describedby={profileNameError ? "prof-name-err" : undefined}
                  onBlur={(e) =>
                    setProfileNameError(validateFullNameField(e.currentTarget.value, locale, true))
                  }
                  onChange={(e) => {
                    const nextName = e.target.value;
                    setProfile({ ...profile, FullName: nextName });
                    if (profileNameError) {
                      setProfileNameError(validateFullNameField(nextName, locale, true));
                    }
                  }}
                  className={`mt-1 h-11 w-full border px-3 text-sm ${inputBorderClass(Boolean(profileNameError))}`}
                />
                {profileNameError && (
                  <p
                    id="prof-name-err"
                    role="alert"
                    className="mt-1 text-xs font-medium text-red-700"
                  >
                    {profileNameError}
                  </p>
                )}
              </div>
              <p>
                {locale === "hi" ? "मोबाइल:" : "Mobile:"}{" "}
                {profile.MobileE164 ?? (locale === "hi" ? "सेट नहीं" : "Not set")} ·{" "}
                {locale === "hi" ? "ईमेल:" : "Email:"}{" "}
                {profile.Email ?? (locale === "hi" ? "सेट नहीं" : "Not set")}
              </p>
              <div>
                <label htmlFor="prof-comm" className="block font-medium uppercase">
                  {locale === "hi" ? "पसंदीदा संवाद माध्यम" : "Preferred Channel"}
                </label>
                <select
                  id="prof-comm"
                  value={profile.PreferredCommunication}
                  onChange={(e) =>
                    setProfile({
                      ...profile,
                      PreferredCommunication: e.target.value as "WHATSAPP" | "SMS" | "EMAIL",
                    })
                  }
                  className="mt-1 h-11 w-full border border-[#B89A62]/50 bg-white px-3"
                >
                  <option value="WHATSAPP">
                    {locale === "hi" ? "व्हाट्सएप (WhatsApp)" : "WhatsApp"}
                  </option>
                  <option value="SMS">{locale === "hi" ? "एसएमएस (SMS)" : "SMS"}</option>
                  <option value="EMAIL">{locale === "hi" ? "ईमेल (Email)" : "Email"}</option>
                </select>
              </div>
              <div>
                <label htmlFor="prof-locale" className="block font-medium uppercase">
                  {locale === "hi" ? "पसंदीदा भाषा" : "Preferred Language"}
                </label>
                <select
                  id="prof-locale"
                  value={profile.PreferredLocale ?? locale}
                  onChange={(e) =>
                    setProfile({
                      ...profile,
                      PreferredLocale: e.target.value as "en" | "hi",
                    })
                  }
                  className="mt-1 h-11 w-full border border-[#B89A62]/50 bg-white px-3"
                >
                  <option value="en">English</option>
                  <option value="hi">हिन्दी (Hindi)</option>
                </select>
              </div>
              <button
                type="submit"
                className="min-h-11 bg-[#651E35] px-5 font-medium text-white uppercase"
              >
                {locale === "hi" ? "प्राथमिकताएं सहेजें" : "Save Preferences"}
              </button>
            </form>

            <div className="space-y-4 border border-[#B89A62]/35 bg-white p-6 text-xs">
              <h2 className="font-serif text-2xl font-medium text-[#292525]">
                {locale === "hi"
                  ? "DPDP डेटा निर्यात व खाता नियंत्रण"
                  : "DPDP Data Export & Account Controls"}
              </h2>
              <p className="text-[#292525]/75">
                {locale === "hi"
                  ? "अपनी सहेजी गई प्रोफ़ाइल, माप पुस्तिका, डिज़ाइन अनुरोध और ऑर्डर इतिहास JSON प्रारूप में डाउनलोड करें या खाता निष्क्रिय करने का अनुरोध करें (सक्रिय वित्तीय ऑर्डर शेष रहने पर निष्क्रियता अवरुद्ध रहेगी)।"
                  : "Download your recorded profile, measurements, design requests, and order history in JSON format or request account deactivation (blocked if open financial orders remain active)."}
              </p>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={handleExportData}
                  className="inline-flex min-h-11 items-center gap-2 border border-[#651E35] px-4 font-medium text-[#651E35]"
                >
                  <Download className="h-4 w-4" />
                  <span>
                    {locale === "hi" ? "मेरा डेटा डाउनलोड करें (JSON)" : "Download My Data (JSON)"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeactivate((prev) => !prev)}
                  className="inline-flex min-h-11 items-center gap-2 border border-red-800 px-4 font-medium text-red-800"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>{locale === "hi" ? "खाता निष्क्रिय करें" : "Deactivate Account"}</span>
                </button>
              </div>
              {confirmDeactivate && (
                <div
                  role="alertdialog"
                  aria-label={
                    locale === "hi"
                      ? "खाता निष्क्रिय करने की पुष्टि"
                      : "Confirm account deactivation"
                  }
                  className="space-y-3 border border-red-800/40 bg-red-50/70 p-4 text-xs text-red-900"
                >
                  <p className="font-semibold">
                    {locale === "hi"
                      ? "क्या आप वाकई अपना खाता निष्क्रिय करना चाहती हैं? इससे आपके सक्रिय लॉगिन सत्र समाप्त हो जाएंगे।"
                      : "Are you sure you want to deactivate your account? This will immediately sign out all sessions."}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleDeactivateAccount}
                      className="min-h-11 bg-red-800 px-4 font-medium text-white"
                    >
                      {locale === "hi" ? "हाँ, निष्क्रिय करें" : "Yes, Deactivate Account"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeactivate(false)}
                      className="min-h-11 border border-[#B89A62] bg-white px-4 font-medium text-[#292525]"
                    >
                      {locale === "hi" ? "रद्द करें" : "Cancel"}
                    </button>
                  </div>
                </div>
              )}

              <div className="space-y-3 border-t border-[#F2E9DC] pt-4">
                <h3 className="text-sm font-semibold text-[#651E35]">
                  {locale === "hi" ? "लिंक्ड सोशल लॉगिन" : "Linked Sign-In Methods"}
                </h3>
                {(["GOOGLE", "FACEBOOK"] as const).map((provider) => {
                  const match = externalLogins?.linked.find((l) => l.Provider === provider);
                  const enabled =
                    provider === "GOOGLE"
                      ? Boolean(externalLogins?.capabilities.google.enabled)
                      : Boolean(externalLogins?.capabilities.facebook.enabled);
                  return (
                    <div
                      key={provider}
                      className="flex flex-wrap items-center justify-between gap-2 border border-[#F2E9DC] bg-[#FAF7F0] p-3"
                    >
                      <div>
                        <p className="font-semibold">{provider}</p>
                        <p className="text-[11px] text-[#575050]">
                          {match
                            ? (match.ProviderEmail ??
                              (locale === "hi" ? "लिंक्ड खाता" : "Linked external account"))
                            : enabled
                              ? locale === "hi"
                                ? "लिंक नहीं है"
                                : "Not linked"
                              : locale === "hi"
                                ? "प्रदाता कॉन्फ़िगर नहीं है"
                                : "Provider not configured"}
                        </p>
                      </div>
                      {match ? (
                        <button
                          type="button"
                          onClick={() => void handleUnlinkExternalLogin(provider)}
                          className="min-h-10 border border-[#651E35] px-3 font-medium text-[#651E35]"
                        >
                          {locale === "hi" ? "अनलिंक करें" : "Unlink"}
                        </button>
                      ) : enabled ? (
                        <a
                          href={`/api/v1/auth/oauth/${provider.toLowerCase()}/start?mode=link&locale=${locale}&next=${encodeURIComponent(`/${locale}/account?tab=profile`)}`}
                          className="inline-flex min-h-10 items-center bg-[#651E35] px-3 font-medium text-white"
                        >
                          {locale === "hi" ? "लिंक करें" : "Link Account"}
                        </a>
                      ) : (
                        <button
                          type="button"
                          disabled
                          className="min-h-10 cursor-not-allowed border border-[#B89A62]/40 px-3 text-[#575050]"
                        >
                          {locale === "hi" ? "निष्क्रिय" : "Unavailable"}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
