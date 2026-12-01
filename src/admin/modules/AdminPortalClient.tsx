"use client";

import { useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { LogOut, ShieldCheck, AlertTriangle, CheckCircle2, Menu, X } from "lucide-react";
import { formatInr, parseInrToPaise } from "@/shared/utils/money";
import { ConfirmDialog } from "@/frontend/components/ui/ConfirmDialog";
import type { AdminOrderRow } from "./OrdersProductionSection";
import type { AdminDesignReqRow } from "./StudioDesignerSection";
import type { CatalogMetaState } from "./CatalogCmsSection";
import type { StaffListRow } from "./StaffSecuritySection";

const OrdersProductionSection = dynamic(
  () => import("./OrdersProductionSection").then((m) => m.OrdersProductionSection),
  { loading: () => <p className="text-xs text-[#575050]">Loading orders workspace...</p> },
);
const StudioDesignerSection = dynamic(
  () => import("./StudioDesignerSection").then((m) => m.StudioDesignerSection),
  { loading: () => <p className="text-xs text-[#575050]">Loading design studio...</p> },
);
const CatalogCmsSection = dynamic(
  () => import("./CatalogCmsSection").then((m) => m.CatalogCmsSection),
  { loading: () => <p className="text-xs text-[#575050]">Loading catalog &amp; CMS...</p> },
);
const StaffSecuritySection = dynamic(
  () => import("./StaffSecuritySection").then((m) => m.StaffSecuritySection),
  { loading: () => <p className="text-xs text-[#575050]">Loading staff &amp; security...</p> },
);

type AdminTab =
  | "overview"
  | "orders"
  | "pickup"
  | "studio"
  | "inventory"
  | "appointments"
  | "catalog"
  | "customers"
  | "finance"
  | "staff"
  | "settings"
  | "audit";

interface AdminStaffInfo {
  userId: number;
  fullName: string;
  employeeCode: string;
  roles: string[];
  permissions: string[];
  mfaEnabled: boolean;
  mfaVerified: boolean;
  mfaRequiredForRole: boolean;
}

interface IntegrationHealthItem {
  key: string;
  label: string;
  mode: string;
  status?: string;
  ready: boolean;
  note: string;
}

interface DashboardResponse {
  summary: {
    FilteredOrdersCount: number;
    FilteredRevenue: number | null;
    TodaysOrdersCount: number;
    MonthlyOrdersCount: number;
    TotalCapturedRevenue: number | null;
    PendingQuotationsCount: number;
    PendingAdvancesCount: number;
    OrdersInProductionCount: number;
    ReadyForPickupCount: number;
    UpcomingAppointmentsCount: number;
    LowStockProductsCount: number;
    LowStockMaterialsCount: number;
  } | null;
  recentOrders: Array<{
    OrderId: number;
    OrderNumber: string;
    Status: string;
    TotalAmount: number;
    CustomerName: string;
  }>;
  lowStock: Array<{
    Sku: string;
    VariantCode: string;
    NameEn: string;
    AvailableQuantity: number;
    Unit: string;
  }>;
  upcomingAppointments: Array<{
    AppointmentId: number;
    AppointmentCode: string;
    ConsultationMode: string;
    AppointmentDate: string;
    StartTime: string;
    CustomerName: string;
    Status: string;
  }>;
  integrations: IntegrationHealthItem[];
}

export function AdminPortalClient({ staff }: { staff: AdminStaffInfo }) {
  const router = useRouter();
  const perms = new Set(staff.permissions);
  const can = (p: string) => perms.has(p);

  const [tab, setTab] = useState<AdminTab>("overview");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);

  // Overview & Self-Service MFA
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [dashboard, setDashboard] = useState<DashboardResponse | null>(null);
  const [mfaState, setMfaState] = useState<{
    mfaEnabled: boolean;
    mfaVerified: boolean;
    mfaRequiredForRole: boolean;
  } | null>({
    mfaEnabled: staff.mfaEnabled,
    mfaVerified: staff.mfaVerified,
    mfaRequiredForRole: staff.mfaRequiredForRole,
  });
  const [mfaSetup, setMfaSetup] = useState<{ secretBase32: string; otpauthUri: string } | null>(
    null,
  );
  const [mfaVerifyCode, setMfaVerifyCode] = useState("");
  const [mfaRotatePassword, setMfaRotatePassword] = useState("");
  const [mfaRotateTotp, setMfaRotateTotp] = useState("");

  // Orders
  const [orders, setOrders] = useState<AdminOrderRow[]>([]);
  const [orderSearch, setOrderSearch] = useState("");
  const [orderStatusFilter, setOrderStatusFilter] = useState("");

  // Pickup Desk
  const [pickupRef, setPickupRef] = useState("");
  const [pickupCode, setPickupCode] = useState("");
  const [authPerson, setAuthPerson] = useState("");
  const [offlineMethod, setOfflineMethod] = useState<
    "" | "CASH_IN_STORE" | "UPI_IN_STORE" | "CARD_IN_STORE"
  >("");
  const [pickupReceipt, setPickupReceipt] = useState<string | null>(null);

  // Studio & Quotation Builder
  const [designReqs, setDesignReqs] = useState<AdminDesignReqRow[]>([]);

  // Inventory
  const [inventory, setInventory] = useState<
    Array<{
      InventoryVariantId: number;
      ItemType: string;
      Sku: string;
      VariantCode: string;
      NameEn: string;
      Unit: string;
      OnHandQuantity: number;
      ReservedQuantity: number;
      AvailableQuantity: number;
    }>
  >([]);
  const [invFilter, setInvFilter] = useState("");
  const [adjVariantId, setAdjVariantId] = useState<number | "">("");
  const [adjDelta, setAdjDelta] = useState<number>(1);
  const [adjReason, setAdjReason] = useState("");

  // Appointments
  const [appointments, setAppointments] = useState<
    Array<{
      AppointmentId: number;
      AppointmentCode: string;
      ConsultationMode: string;
      AppointmentDate: string;
      StartTime: string;
      Status: string;
      MeetingJoinUrl: string | null;
      CustomerName: string;
      MobileE164: string | null;
    }>
  >([]);
  const [newSlotDate, setNewSlotDate] = useState("");
  const [newSlotStart, setNewSlotStart] = useState("11:30");
  const [newSlotEnd, setNewSlotEnd] = useState("12:15");
  const [newSlotMode, setNewSlotMode] = useState<"IN_STORE" | "VIDEO">("IN_STORE");
  const [aptLinkDrafts, setAptLinkDrafts] = useState<Record<number, string>>({});

  // Catalog / Pricing / Reviews
  const [catalogMeta, setCatalogMeta] = useState<CatalogMetaState | null>(null);

  // Customers, Finance, Staff, Settings, Audit
  const [customers, setCustomers] = useState<
    Array<{
      CustomerProfileId: number;
      FullName: string;
      Email: string | null;
      MobileE164: string | null;
      OrderCount: number;
      MeasurementCount: number;
    }>
  >([]);
  const [custQuery, setCustQuery] = useState("");
  const [refunds, setRefunds] = useState<
    Array<{
      RefundId: number;
      OrderId: number;
      OrderNumber: string;
      RefundAmount: number;
      ReasonCode: string;
      ReasonNotes: string | null;
      Status: string;
      GatewayRefundId: string | null;
    }>
  >([]);
  const [reconciliationData, setReconciliationData] = useState<{
    razorpayConfigured: boolean;
    reconciliations: Array<{
      ReconciliationId: number;
      IssueType: string;
      OrderNumber: string | null;
      ExpectedAmount: number | null;
      DifferenceAmount: number | null;
      Status: string;
      RecommendedAction: string | null;
      Notes: string | null;
    }>;
    stuckRefunds: Array<{
      RefundId: number;
      OrderNumber: string;
      RefundAmount: number;
      Status: string;
      GatewayRefundId: string | null;
    }>;
    failedWebhooks: Array<{
      WebhookEventId: number;
      ExternalEventId: string;
      EventType: string;
      AttemptCount: number;
      LastError: string | null;
    }>;
    stuckPendingPayments: Array<{
      PaymentId: number;
      OrderNumber: string;
      ExpectedAmount: number;
      GatewayOrderId: string | null;
    }>;
  } | null>(null);
  const [newRefundOrderId, setNewRefundOrderId] = useState("");
  const [newRefundAmount, setNewRefundAmount] = useState("");
  const [newRefundReason, setNewRefundReason] = useState<
    "BOUTIQUE_CANCELLATION" | "LEGAL_EXCEPTION" | "DUPLICATE_CAPTURE" | "QUALITY_REMEDY" | "OTHER"
  >("QUALITY_REMEDY");
  const [newRefundNotes, setNewRefundNotes] = useState("");
  const [pendingRefundConfirm, setPendingRefundConfirm] = useState<{
    refundId: number;
    orderNumber: string;
    amount: number;
    decision: "APPROVED" | "REJECTED";
  } | null>(null);
  const [reconNotes, setReconNotes] = useState<Record<number, string>>({});
  const [reports, setReports] = useState<{
    byChannel: Array<{
      OrderChannel: string;
      OrderCount: number;
      GrossTotal: number;
      CollectedAmount: number;
    }>;
    taxSummary: { TotalGstRecorded: number; TotalDiscounts: number } | null;
  } | null>(null);
  const [staffList, setStaffList] = useState<StaffListRow[]>([]);
  const [settings, setSettings] = useState<{
    brandNameEn: string;
    brandNameHi: string;
    addressEn: string;
    addressHi: string;
    phone: string;
    supportEmail: string;
    gstin: string | null;
    defaultAdvancePercent: number;
    readyMadeAdvancePercent: number;
    fabricAdvancePercent: number;
    gstMode: "INCLUSIVE" | "EXCLUSIVE";
    announcementBarEn: string | null;
    announcementBarHi: string | null;
  } | null>(null);
  const [auditLogs, setAuditLogs] = useState<
    Array<{
      AuditLogId: number;
      ActorEmail: string | null;
      ActorRole: string;
      Action: string;
      EntityType: string;
      CreatedAtUtc: string;
    }>
  >([]);

  const loadDashboard = useCallback(async () => {
    if (!can("dashboard.view")) return;
    const qs = new URLSearchParams();
    if (fromDate) qs.set("fromDate", fromDate);
    if (toDate) qs.set("toDate", toDate);
    const res = await fetch(`/api/admin/dashboard?${qs.toString()}`);
    const json = await res.json().catch(() => null);
    if (res.ok && json?.ok) setDashboard(json.data);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromDate, toDate]);

  useEffect(() => {
    let active = true;
    async function initMfa() {
      const mRes = await fetch("/api/admin/auth/mfa");
      const mJson = await mRes.json().catch(() => null);
      if (active && mRes.ok && mJson?.ok) setMfaState(mJson.data);
    }
    void initMfa();

    if (!perms.has("dashboard.view")) {
      return () => {
        active = false;
      };
    }
    async function init() {
      const qs = new URLSearchParams();
      if (fromDate) qs.set("fromDate", fromDate);
      if (toDate) qs.set("toDate", toDate);
      const res = await fetch(`/api/admin/dashboard?${qs.toString()}`);
      const json = await res.json().catch(() => null);
      if (active && res.ok && json?.ok) {
        setDashboard(json.data);
      } else if (active && !res.ok && json?.error?.message) {
        setBanner(json.error.message);
      }
    }
    void init();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromDate, toDate]);

  async function fetchJsonChecked(url: string) {
    const res = await fetch(url);
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.ok) {
      throw new Error(json?.error?.message ?? `Request failed (${res.status})`);
    }
    return json.data;
  }

  async function loadTab(target: AdminTab) {
    setTab(target);
    setBanner(null);

    try {
      if (target === "overview") await loadDashboard();
      if (target === "orders" && can("orders.read")) {
        const qs = new URLSearchParams();
        if (orderSearch) qs.set("q", orderSearch);
        if (orderStatusFilter) qs.set("status", orderStatusFilter);
        const data = await fetchJsonChecked(`/api/admin/orders?${qs.toString()}`);
        setOrders(data);
      }
      if (target === "studio" && can("design_requests.read")) {
        setDesignReqs(await fetchJsonChecked("/api/admin/design-requests"));
      }
      if (target === "inventory" && can("inventory.read")) {
        const qs = invFilter ? `?type=${invFilter}` : "";
        setInventory(await fetchJsonChecked(`/api/admin/inventory${qs}`));
      }
      if (target === "appointments" && can("appointments.read")) {
        setAppointments(await fetchJsonChecked("/api/admin/appointments"));
      }
      if (target === "catalog" && can("products.read")) {
        setCatalogMeta(await fetchJsonChecked("/api/admin/catalog-meta"));
      }
      if (target === "customers" && can("customers.read")) {
        const qs = custQuery ? `?q=${encodeURIComponent(custQuery)}` : "";
        setCustomers(await fetchJsonChecked(`/api/admin/customers${qs}`));
      }
      if (target === "finance") {
        if (can("payments.read")) {
          const [refList, recon] = await Promise.all([
            fetchJsonChecked("/api/admin/refunds"),
            fetchJsonChecked("/api/admin/reconciliations"),
          ]);
          setRefunds(refList);
          setReconciliationData(recon);
        }
        if (can("reports.read")) {
          setReports(await fetchJsonChecked("/api/admin/reports"));
        }
      }
      if (target === "staff" && can("staff.manage")) {
        setStaffList(await fetchJsonChecked("/api/admin/staff"));
      }
      if (target === "settings" && can("settings.manage")) {
        setSettings(await fetchJsonChecked("/api/admin/settings"));
      }
      if (target === "audit" && can("audit_logs.read")) {
        setAuditLogs(await fetchJsonChecked("/api/admin/audit-logs"));
      }
    } catch (err) {
      setBanner(
        err instanceof Error
          ? err.message
          : "Could not load section data due to a network or server error.",
      );
    }
  }

  async function handlePickupVerify(e: React.FormEvent) {
    e.preventDefault();
    setPickupReceipt(null);
    try {
      const res = await fetch("/api/admin/pickup/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pickupReference: pickupRef.trim(),
          pickupCode: pickupCode.trim(),
          authorizedPersonName: authPerson.trim() || null,
          settleBalanceOfflineMethod: offlineMethod || null,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setBanner(json?.error?.message ?? "Pickup verification rejected.");
        return;
      }
      setPickupReceipt(json.data.receiptNumber);
      setBanner(`Pickup confirmed! Digital Receipt: ${json.data.receiptNumber}`);
      setPickupCode("");
    } catch {
      setBanner("Network error while verifying pickup code.");
    }
  }

  async function handleAdjustStock(e: React.FormEvent) {
    e.preventDefault();
    if (!adjVariantId) return;
    try {
      const res = await fetch("/api/admin/inventory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          inventoryVariantId: Number(adjVariantId),
          quantityDelta: adjDelta,
          reason: adjReason.trim(),
        }),
      });
      const json = await res.json().catch(() => null);
      setBanner(
        res.ok && json?.ok
          ? `Stock updated. On-hand: ${json.data.newOnHand}`
          : (json?.error?.message ?? "Failed."),
      );
      setAdjReason("");
      await loadTab("inventory");
    } catch {
      setBanner("Network error while adjusting stock.");
    }
  }

  async function handleCreateSlot(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await fetch("/api/admin/appointments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slotDate: newSlotDate,
          startTime: newSlotStart,
          endTime: newSlotEnd,
          consultationMode: newSlotMode,
          maxCapacity: 1,
        }),
      });
      const json = await res.json().catch(() => null);
      setBanner(
        res.ok && json?.ok
          ? "New consultation slot published."
          : (json?.error?.message ?? "Failed."),
      );
      if (res.ok && json?.ok) {
        await loadTab("appointments");
      }
    } catch {
      setBanner("Network error while publishing consultation slot.");
    }
  }

  async function handleUpdateAppointment(appointmentId: number, status: string) {
    const existing =
      appointments.find((x) => x.AppointmentId === appointmentId)?.MeetingJoinUrl ?? null;
    const hasDraft = Object.prototype.hasOwnProperty.call(aptLinkDrafts, appointmentId);
    const nextUrl = hasDraft ? aptLinkDrafts[appointmentId]!.trim() || null : existing;
    try {
      const res = await fetch("/api/admin/appointments", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          appointmentId,
          status,
          meetingJoinUrl: nextUrl,
        }),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ok) {
        setBanner(`Appointment ${appointmentId} updated to ${status}.`);
        await loadTab("appointments");
      } else {
        setBanner(json?.error?.message ?? "Could not update appointment.");
      }
    } catch {
      setBanner("Network error while updating appointment.");
    }
  }

  async function handleCreateRefund(e: React.FormEvent) {
    e.preventDefault();
    const orderId = Number(newRefundOrderId);
    const refundAmount = Number(newRefundAmount);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      setBanner("Please enter a valid positive numeric Order ID.");
      return;
    }
    if (!Number.isFinite(refundAmount) || refundAmount <= 0) {
      setBanner("Refund amount must be greater than zero.");
      return;
    }
    if (newRefundNotes.trim().length < 3) {
      setBanner("Please enter brief refund justification notes (at least 3 characters).");
      return;
    }
    try {
      const res = await fetch("/api/admin/refunds", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId,
          refundAmount,
          reasonCode: newRefundReason,
          reasonNotes: newRefundNotes.trim(),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setBanner(json?.error?.message ?? "Could not create refund request.");
        return;
      }
      setNewRefundOrderId("");
      setNewRefundAmount("");
      setNewRefundNotes("");
      setBanner(`Refund request #${json.data.refundId} created in ${json.data.status}.`);
      await loadTab("finance");
    } catch {
      setBanner("Network error while creating refund request.");
    }
  }

  async function handleRefundDecision(refundId: number, decision: "APPROVED" | "REJECTED") {
    try {
      const res = await fetch("/api/admin/refunds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          refundId,
          decision,
          notes: `Processed by ${staff.employeeCode}`,
        }),
      });
      const json = await res.json().catch(() => null);
      setBanner(
        res.ok && json?.ok
          ? `Refund ${decision}: ${json.data.status}`
          : (json?.error?.message ?? "Refund action failed."),
      );
      await loadTab("finance");
    } catch {
      setBanner("Network error while processing refund decision.");
    }
  }

  async function handleRefundReconcile(refundId: number, action: "SYNC_GATEWAY" | "RETRY_GATEWAY") {
    try {
      const res = await fetch("/api/admin/refunds", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          refundId,
          action,
          notes: `Triggered by ${staff.employeeCode}`,
        }),
      });
      const json = await res.json().catch(() => null);
      setBanner(
        res.ok && json?.ok
          ? `Refund #${refundId} reconciled: ${json.data.status}`
          : (json?.error?.message ?? "Gateway sync/retry failed."),
      );
      await loadTab("finance");
    } catch {
      setBanner("Network error while reconciling refund with gateway.");
    }
  }

  async function handleResolveReconciliation(
    reconciliationId: number,
    status: "UNDER_REVIEW" | "RESOLVED_REFUNDED" | "RESOLVED_ADJUSTED" | "DISMISSED",
  ) {
    const notes = (reconNotes[reconciliationId] ?? `Reviewed by ${staff.employeeCode}`).trim();
    if (notes.length < 3) {
      setBanner("Please enter at least 3 characters in the reconciliation note.");
      return;
    }
    try {
      const res = await fetch("/api/admin/reconciliations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reconciliationId, status, notes }),
      });
      const json = await res.json().catch(() => null);
      setBanner(
        res.ok && json?.ok
          ? `Reconciliation #${reconciliationId} marked ${status}.`
          : (json?.error?.message ?? "Could not update reconciliation status."),
      );
      await loadTab("finance");
    } catch {
      setBanner("Network error while updating reconciliation record.");
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!settings) return;
    if (
      settings.brandNameEn.trim().length < 2 ||
      settings.brandNameHi.trim().length < 2 ||
      settings.addressEn.trim().length < 5 ||
      settings.addressHi.trim().length < 5 ||
      settings.phone.trim().length < 6 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(settings.supportEmail.trim())
    ) {
      setBanner(
        "Please complete all required bilingual Brand Name, Address, Phone, and valid Support Email fields.",
      );
      return;
    }
    try {
      const payload = {
        ...settings,
        brandNameEn: settings.brandNameEn.trim(),
        brandNameHi: settings.brandNameHi.trim(),
        addressEn: settings.addressEn.trim(),
        addressHi: settings.addressHi.trim(),
        phone: settings.phone.trim(),
        supportEmail: settings.supportEmail.trim(),
        gstin: settings.gstin?.trim() || null,
        announcementBarEn: settings.announcementBarEn?.trim() || null,
        announcementBarHi: settings.announcementBarHi?.trim() || null,
      };
      const res = await fetch("/api/admin/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => null);
      setBanner(
        res.ok && json?.ok
          ? "Business settings saved & storefront cache invalidated."
          : (json?.error?.message ?? "Could not save settings."),
      );
    } catch {
      setBanner("Network error while saving settings.");
    }
  }

  async function handleStartMfaEnrollment() {
    if (mfaState?.mfaEnabled && (!mfaRotatePassword || !/^\d{6}$/.test(mfaRotateTotp.trim()))) {
      setBanner(
        "To rotate an active authenticator secret, enter your current password and active 6-digit TOTP code first.",
      );
      return;
    }
    const res = await fetch("/api/admin/auth/mfa", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        mfaState?.mfaEnabled
          ? { currentPassword: mfaRotatePassword, currentTotpCode: mfaRotateTotp.trim() }
          : {},
      ),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.ok) {
      setBanner(json?.error?.message ?? "Could not start MFA enrollment.");
      return;
    }
    setMfaRotatePassword("");
    setMfaRotateTotp("");
    setMfaSetup(json.data);
    setBanner(
      "Authenticator secret generated. Scan or enter the secret below and confirm with a 6-digit code.",
    );
  }

  async function handleConfirmMfaEnrollment(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/admin/auth/mfa", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ totpCode: mfaVerifyCode.trim() }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.ok) {
      setBanner(json?.error?.message ?? "Authenticator code rejected.");
      return;
    }
    setMfaSetup(null);
    setMfaVerifyCode("");
    setMfaState((prev) => ({
      mfaEnabled: true,
      mfaVerified: true,
      mfaRequiredForRole: prev?.mfaRequiredForRole ?? false,
    }));
    setBanner("Two-Factor Authentication (TOTP MFA) is now active on your account.");
    await loadDashboard();
  }

  async function handleSignOut() {
    await fetch("/api/admin/auth/logout", { method: "POST" });
    router.push("/admin/login");
    router.refresh();
  }

  const allNavItems: Array<{ key: AdminTab; label: string; allowed: boolean }> = [
    { key: "overview", label: "Overview & Health", allowed: can("dashboard.view") },
    { key: "orders", label: "Orders & Production", allowed: can("orders.read") },
    { key: "pickup", label: "In-Store Pickup Desk", allowed: can("pickup.verify") },
    { key: "studio", label: "Custom Studio & Quotes", allowed: can("design_requests.read") },
    { key: "inventory", label: "Inventory & Fabrics", allowed: can("inventory.read") },
    { key: "appointments", label: "Appointments & Slots", allowed: can("appointments.read") },
    { key: "catalog", label: "Catalog, Coupons & Reviews", allowed: can("products.read") },
    { key: "customers", label: "Clients", allowed: can("customers.read") },
    {
      key: "finance",
      label: "Refunds & GST Reports",
      allowed: can("payments.read") || can("reports.read"),
    },
    { key: "staff", label: "Staff & RBAC", allowed: can("staff.manage") },
    { key: "settings", label: "Settings", allowed: can("settings.manage") },
    { key: "audit", label: "Audit Logs", allowed: can("audit_logs.read") },
  ];
  const navItems = allNavItems.filter((n) => n.allowed);
  const activeNav = navItems.find((n) => n.key === tab) ?? navItems[0];

  return (
    <div className="flex min-h-screen flex-col overflow-x-hidden bg-[#FAF7F0] text-[#292525]">
      <header className="sticky top-0 z-30 border-b border-[#B89A62]/40 bg-[#292525] px-4 py-3 text-[#FAF7F0] sm:px-6">
        <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen((prev) => !prev)}
              aria-expanded={sidebarOpen}
              aria-controls="admin-sidebar-nav"
              aria-label="Toggle workspace navigation"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center border border-[#B89A62]/50 text-[#FAF7F0] hover:bg-white/10 lg:hidden"
            >
              {sidebarOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
            <ShieldCheck className="hidden h-6 w-6 shrink-0 text-[#B89A62] sm:block" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate font-serif text-lg font-semibold sm:text-xl">
                  Studio Operations Portal
                </h1>
                {activeNav && (
                  <span className="hidden border border-[#B89A62]/45 bg-[#651E35] px-2 py-0.5 text-[10px] font-medium tracking-wider text-[#FAF7F0] uppercase sm:inline-block">
                    {activeNav.label}
                  </span>
                )}
              </div>
              <p className="truncate text-[11px] text-[#FAF7F0]/75 sm:text-xs">
                {staff.fullName} ({staff.employeeCode}) · {staff.roles.join(", ")}
                {" · "}
                <span className={mfaState?.mfaVerified ? "text-emerald-300" : "text-amber-300"}>
                  {mfaState?.mfaEnabled
                    ? mfaState.mfaVerified
                      ? "MFA Verified"
                      : "MFA Pending"
                    : "MFA Inactive"}
                </span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 border border-[#B89A62]/50 px-3.5 text-xs font-medium text-[#FAF7F0] transition-colors hover:bg-white/10 sm:px-4"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col lg:flex-row">
        <aside
          id="admin-sidebar-nav"
          aria-label="Admin sections sidebar"
          className={`${
            sidebarOpen ? "block" : "hidden"
          } w-full shrink-0 border-b border-[#B89A62]/30 bg-white lg:block lg:w-64 lg:border-r lg:border-b-0`}
        >
          <div className="border-b border-[#F2E9DC] px-4 py-3 text-[10px] font-semibold tracking-[0.18em] text-[#7A5C28] uppercase">
            Operations Workspace ({navItems.length})
          </div>
          <nav className="grid grid-cols-1 gap-1 p-2 sm:grid-cols-2 lg:grid-cols-1 lg:p-3">
            {navItems.map((n) => (
              <button
                key={n.key}
                type="button"
                onClick={() => {
                  void loadTab(n.key);
                  setSidebarOpen(false);
                }}
                className={`flex min-h-11 w-full items-center justify-between border-l-2 px-3.5 text-left text-xs font-medium transition-colors ${
                  tab === n.key
                    ? "border-[#651E35] bg-[#F2E9DC]/85 font-semibold text-[#651E35]"
                    : "border-transparent text-[#292525]/85 hover:border-[#B89A62] hover:bg-[#FAF7F0]"
                }`}
              >
                <span className="truncate">{n.label}</span>
                {tab === n.key && (
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#651E35]" />
                )}
              </button>
            ))}
          </nav>
        </aside>

        <div className="min-w-0 flex-1 px-4 py-5 sm:px-6 lg:px-8 lg:py-6">
          {banner && (
            <div
              role="status"
              aria-live="polite"
              className="mb-5 flex items-center justify-between gap-3 border border-[#651E35]/40 bg-[#F2E9DC] px-4 py-3 text-xs font-medium text-[#651E35]"
            >
              <span>{banner}</span>
              <button
                type="button"
                onClick={() => setBanner(null)}
                aria-label="Dismiss status message"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center border border-[#651E35]/30 text-[#651E35] hover:bg-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {tab === "overview" && dashboard && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-end gap-3 border border-[#B89A62]/30 bg-white p-4 text-xs">
                <label className="flex flex-col gap-1">
                  <span>From</span>
                  <input
                    type="date"
                    value={fromDate}
                    onChange={(e) => setFromDate(e.target.value)}
                    className="h-11 border border-[#B89A62]/50 px-2"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span>To</span>
                  <input
                    type="date"
                    value={toDate}
                    onChange={(e) => setToDate(e.target.value)}
                    className="h-11 border border-[#B89A62]/50 px-2"
                  />
                </label>
                <button
                  type="button"
                  onClick={loadDashboard}
                  className="min-h-11 bg-[#651E35] px-4 font-medium text-white"
                >
                  Filter KPIs
                </button>
              </div>

              {dashboard.summary && (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  {[
                    {
                      label:
                        dashboard.summary.FilteredRevenue !== null
                          ? "Revenue (Filtered)"
                          : "Ready For Pickup",
                      val:
                        dashboard.summary.FilteredRevenue !== null
                          ? formatInr(parseInrToPaise(dashboard.summary.FilteredRevenue), "en")
                          : String(dashboard.summary.ReadyForPickupCount ?? 0),
                    },
                    {
                      label: "Orders In Production",
                      val: String(dashboard.summary.OrdersInProductionCount ?? 0),
                    },
                    {
                      label: "Pending Custom Quotes",
                      val: String(dashboard.summary.PendingQuotationsCount ?? 0),
                    },
                    {
                      label: "Low Stock Alerts",
                      val: String(
                        Number(dashboard.summary.LowStockProductsCount ?? 0) +
                          Number(dashboard.summary.LowStockMaterialsCount ?? 0),
                      ),
                    },
                  ].map((k) => (
                    <div key={k.label} className="border border-[#B89A62]/35 bg-white p-5">
                      <p className="text-xs text-[#575050] uppercase">{k.label}</p>
                      <p className="mt-2 font-serif text-3xl font-semibold text-[#651E35]">
                        {k.val}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              {dashboard.integrations.length > 0 && (
                <div className="border border-[#B89A62]/35 bg-white p-6">
                  <h2 className="font-serif text-xl font-medium text-[#292525]">
                    External Integrations Readiness
                  </h2>
                  <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 text-xs">
                    {dashboard.integrations.map((intg) => (
                      <div key={intg.key} className="border border-[#F2E9DC] bg-[#FAF7F0] p-3">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold">{intg.label}</span>
                          <span
                            className={`px-2 py-0.5 text-[10px] font-bold ${
                              intg.ready
                                ? "bg-emerald-100 text-emerald-800"
                                : intg.status === "NOT_IMPLEMENTED"
                                  ? "bg-slate-200 text-slate-800"
                                  : "bg-amber-100 text-amber-800"
                            }`}
                          >
                            {intg.status ?? intg.mode}
                          </span>
                        </div>
                        <p className="mt-1.5 text-[#575050]">{intg.note}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid gap-6 lg:grid-cols-2">
                <div className="border border-[#B89A62]/35 bg-white p-5 text-xs">
                  <h2 className="font-serif text-xl font-medium">Low Stock Inventory</h2>
                  <ul className="mt-3 space-y-2">
                    {dashboard.lowStock.map((ls) => (
                      <li
                        key={ls.VariantCode}
                        className="flex justify-between border-b border-[#F2E9DC] pb-1.5"
                      >
                        <span>
                          {ls.NameEn} ({ls.VariantCode})
                        </span>
                        <span className="font-semibold text-[#651E35]">
                          {ls.AvailableQuantity} {ls.Unit}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="border border-[#B89A62]/35 bg-white p-5 text-xs">
                  <h2 className="font-serif text-xl font-medium">Upcoming Appointments</h2>
                  <ul className="mt-3 space-y-2">
                    {dashboard.upcomingAppointments.map((a) => (
                      <li
                        key={a.AppointmentId}
                        className="flex justify-between border-b border-[#F2E9DC] pb-1.5"
                      >
                        <span>
                          {a.AppointmentDate} {a.StartTime} · {a.CustomerName}
                        </span>
                        <span className="font-semibold text-[#651E35]">{a.ConsultationMode}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          )}

          {tab === "overview" && mfaState && (!can("dashboard.view") || dashboard || banner) && (
            <div className="mt-6 border border-[#B89A62]/40 bg-white p-5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-serif text-xl font-medium text-[#292525]">
                    Account Security · Authenticator TOTP MFA
                  </h2>
                  <p className="mt-1 text-[#292525]/70">
                    Status:{" "}
                    <strong className={mfaState.mfaEnabled ? "text-emerald-800" : "text-[#651E35]"}>
                      {mfaState.mfaEnabled ? "ENABLED" : "NOT ENROLLED"}
                    </strong>
                    {mfaState.mfaRequiredForRole
                      ? " · Mandatory in production for SUPER_ADMIN, MANAGER & ACCOUNTANT roles"
                      : ""}
                  </p>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  {mfaState.mfaEnabled && (
                    <>
                      <input
                        type="password"
                        aria-label="Current password to rotate MFA"
                        placeholder="Current Password"
                        value={mfaRotatePassword}
                        onChange={(e) => setMfaRotatePassword(e.target.value)}
                        className="h-11 border border-[#B89A62]/60 px-2.5"
                      />
                      <input
                        inputMode="numeric"
                        maxLength={6}
                        aria-label="Active 6-digit authenticator code"
                        placeholder="Current 6-digit code"
                        value={mfaRotateTotp}
                        onChange={(e) =>
                          setMfaRotateTotp(e.target.value.replace(/\D/g, "").slice(0, 6))
                        }
                        className="h-11 w-40 border border-[#B89A62]/60 px-2.5 font-mono"
                      />
                    </>
                  )}
                  <button
                    type="button"
                    onClick={handleStartMfaEnrollment}
                    className="min-h-11 border border-[#651E35] px-4 font-medium text-[#651E35] uppercase hover:bg-[#651E35] hover:text-white"
                  >
                    {mfaState.mfaEnabled ? "Rotate TOTP Secret" : "Enroll Authenticator MFA"}
                  </button>
                </div>
              </div>

              {mfaSetup && (
                <form
                  onSubmit={handleConfirmMfaEnrollment}
                  className="mt-4 grid gap-3 border-t border-[#F2E9DC] pt-4 sm:grid-cols-3"
                >
                  <div className="sm:col-span-2">
                    <p className="font-medium text-[#292525]">Authenticator Secret (Base32):</p>
                    <p className="mt-1 break-all bg-[#FAF7F0] p-2 font-mono text-[11px]">
                      {mfaSetup.secretBase32}
                    </p>
                    <p className="mt-1 break-all text-[11px] text-[#575050]">
                      URI: {mfaSetup.otpauthUri}
                    </p>
                  </div>
                  <div className="space-y-2">
                    <input
                      required
                      inputMode="numeric"
                      pattern="\d{6}"
                      maxLength={6}
                      placeholder="Enter 6-digit code"
                      value={mfaVerifyCode}
                      onChange={(e) => setMfaVerifyCode(e.target.value)}
                      className="h-11 w-full border border-[#651E35] px-3 font-mono text-sm"
                    />
                    <button
                      type="submit"
                      className="min-h-11 w-full bg-[#651E35] font-medium text-white uppercase"
                    >
                      Verify & Activate MFA
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {tab === "orders" && (
            <OrdersProductionSection
              orders={orders}
              orderSearch={orderSearch}
              orderStatusFilter={orderStatusFilter}
              setOrderSearch={setOrderSearch}
              setOrderStatusFilter={setOrderStatusFilter}
              onReloadOrders={() => loadTab("orders")}
              canUpdateStatus={can("orders.update_status")}
              canAssignProduction={can("orders.assign_production")}
              setBanner={setBanner}
            />
          )}

          {tab === "pickup" && (
            <form
              onSubmit={handlePickupVerify}
              className="max-w-xl space-y-4 border border-[#B89A62]/40 bg-white p-6 text-xs"
            >
              <h2 className="font-serif text-2xl font-medium text-[#651E35]">
                In-Store Pickup Verification Desk
              </h2>
              <p className="text-[#292525]/75">
                Enter client pickup reference and 6-digit handover verification code. Any pending
                balance must either be settled online beforehand or recorded in-store by an
                authorized role.
              </p>
              <div>
                <label htmlFor="pkp-ref" className="block font-medium uppercase">
                  Pickup Reference *
                </label>
                <input
                  id="pkp-ref"
                  required
                  value={pickupRef}
                  onChange={(e) => setPickupRef(e.target.value)}
                  placeholder="PKP-2026-123456"
                  className="mt-1 h-11 w-full border border-[#B89A62]/50 px-3 uppercase"
                />
              </div>
              <div>
                <label htmlFor="pkp-code" className="block font-medium uppercase">
                  6-Digit Pickup Code *
                </label>
                <input
                  id="pkp-code"
                  required
                  pattern="\d{6}"
                  maxLength={6}
                  value={pickupCode}
                  onChange={(e) => setPickupCode(e.target.value)}
                  className="mt-1 h-11 w-full border border-[#B89A62]/50 px-3 font-mono"
                />
              </div>
              <div>
                <label htmlFor="pkp-auth" className="block font-medium uppercase">
                  Collector Name (Optional)
                </label>
                <input
                  id="pkp-auth"
                  value={authPerson}
                  onChange={(e) => setAuthPerson(e.target.value)}
                  className="mt-1 h-11 w-full border border-[#B89A62]/50 px-3"
                />
              </div>
              <div>
                <label htmlFor="pkp-method" className="block font-medium uppercase">
                  Settle Balance In-Store (If Remaining Due &gt; 0)
                </label>
                <select
                  id="pkp-method"
                  value={offlineMethod}
                  onChange={(e) =>
                    setOfflineMethod(
                      e.target.value as "" | "CASH_IN_STORE" | "UPI_IN_STORE" | "CARD_IN_STORE",
                    )
                  }
                  className="mt-1 h-11 w-full border border-[#B89A62]/50 px-2"
                >
                  <option value="">No offline balance (Already 100% Paid Online)</option>
                  <option value="UPI_IN_STORE">UPI at Boutique Desk</option>
                  <option value="CARD_IN_STORE">Card Terminal at Boutique</option>
                  <option value="CASH_IN_STORE">Cash at Boutique Desk</option>
                </select>
              </div>
              <button
                type="submit"
                className="min-h-11 bg-[#651E35] px-6 font-medium text-white uppercase"
              >
                Verify & Complete Pickup
              </button>
              {pickupReceipt && (
                <div className="flex items-center gap-2 border border-emerald-700 bg-emerald-50 p-3 text-emerald-900">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>Handover Completed · Digital Receipt: {pickupReceipt}</span>
                </div>
              )}
            </form>
          )}

          {tab === "studio" && (
            <StudioDesignerSection
              designReqs={designReqs}
              canRespond={can("design_requests.respond")}
              canWriteQuote={can("quotations.write")}
              onReloadStudio={() => loadTab("studio")}
              setBanner={setBanner}
            />
          )}

          {tab === "inventory" && (
            <div className="space-y-6 text-xs">
              <div className="flex flex-wrap gap-3 border border-[#B89A62]/30 bg-white p-4">
                <select
                  aria-label="Filter inventory stock type"
                  value={invFilter}
                  onChange={(e) => setInvFilter(e.target.value)}
                  className="h-11 border border-[#B89A62]/50 bg-white px-2"
                >
                  <option value="">All Stock Types</option>
                  <option value="READY_MADE">Ready-Made Garments</option>
                  <option value="FABRIC">Fabrics (Meters)</option>
                  <option value="MATERIAL">Raw Materials</option>
                </select>
                <button
                  type="button"
                  onClick={() => loadTab("inventory")}
                  className="min-h-11 bg-[#651E35] px-4 text-white"
                >
                  Filter
                </button>
              </div>

              {can("inventory.write") && (
                <form
                  onSubmit={handleAdjustStock}
                  className="grid gap-3 border border-[#B89A62]/40 bg-white p-4 sm:grid-cols-4"
                >
                  <select
                    required
                    aria-label="Inventory variant to adjust"
                    value={adjVariantId}
                    onChange={(e) => setAdjVariantId(e.target.value ? Number(e.target.value) : "")}
                    className="h-11 border bg-white px-2"
                  >
                    <option value="">Select Variant to Adjust...</option>
                    {inventory.map((iv) => (
                      <option key={iv.InventoryVariantId} value={iv.InventoryVariantId}>
                        {iv.Sku} ({iv.VariantCode}) — Avail {iv.AvailableQuantity} {iv.Unit}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    step="0.5"
                    required
                    aria-label="Stock quantity delta"
                    value={adjDelta}
                    onChange={(e) => setAdjDelta(Number(e.target.value))}
                    placeholder="Delta (+5 or -1)"
                    className="h-11 border px-2"
                  />
                  <input
                    required
                    minLength={4}
                    aria-label="Stock adjustment reason"
                    value={adjReason}
                    onChange={(e) => setAdjReason(e.target.value)}
                    placeholder="Adjustment reason (min 4 chars)"
                    className="h-11 border px-2"
                  />
                  <button
                    type="submit"
                    className="min-h-11 bg-[#651E35] px-4 font-medium text-white uppercase"
                  >
                    Record Adjustment
                  </button>
                </form>
              )}

              <div className="overflow-x-auto border border-[#B89A62]/35 bg-white">
                <table className="w-full text-left">
                  <thead className="border-b border-[#B89A62]/30 bg-[#F2E9DC]/60 uppercase">
                    <tr>
                      <th className="p-3">SKU / Variant</th>
                      <th className="p-3">Item</th>
                      <th className="p-3">Type</th>
                      <th className="p-3">On Hand / Reserved / Available</th>
                    </tr>
                  </thead>
                  <tbody>
                    {inventory.map((iv) => (
                      <tr key={iv.InventoryVariantId} className="border-b border-[#F2E9DC]">
                        <td className="p-3 font-mono">
                          {iv.Sku} · {iv.VariantCode}
                        </td>
                        <td className="p-3">{iv.NameEn}</td>
                        <td className="p-3">{iv.ItemType}</td>
                        <td className="p-3 font-semibold">
                          {iv.OnHandQuantity} / {iv.ReservedQuantity} /{" "}
                          <span className="text-[#651E35]">
                            {iv.AvailableQuantity} {iv.Unit}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === "appointments" && (
            <div className="space-y-6 text-xs">
              {can("appointments.manage") && (
                <form
                  onSubmit={handleCreateSlot}
                  className="grid gap-3 border border-[#B89A62]/40 bg-white p-4 sm:grid-cols-5"
                >
                  <input
                    required
                    type="date"
                    aria-label="Consultation slot date"
                    value={newSlotDate}
                    onChange={(e) => setNewSlotDate(e.target.value)}
                    className="h-11 border px-2"
                  />
                  <input
                    required
                    type="time"
                    aria-label="Consultation start time"
                    value={newSlotStart}
                    onChange={(e) => setNewSlotStart(e.target.value)}
                    className="h-11 border px-2"
                  />
                  <input
                    required
                    type="time"
                    aria-label="Consultation end time"
                    value={newSlotEnd}
                    onChange={(e) => setNewSlotEnd(e.target.value)}
                    className="h-11 border px-2"
                  />
                  <select
                    aria-label="Consultation mode"
                    value={newSlotMode}
                    onChange={(e) => setNewSlotMode(e.target.value as "IN_STORE" | "VIDEO")}
                    className="h-11 border bg-white px-2"
                  >
                    <option value="IN_STORE">IN_STORE</option>
                    <option value="VIDEO">VIDEO</option>
                  </select>
                  <button
                    type="submit"
                    className="min-h-11 bg-[#651E35] px-4 font-medium text-white uppercase"
                  >
                    Create Slot
                  </button>
                </form>
              )}

              <div className="space-y-3">
                {appointments.map((a) => (
                  <div
                    key={a.AppointmentId}
                    className="flex flex-wrap items-center justify-between gap-4 border border-[#B89A62]/30 bg-white p-4"
                  >
                    <div>
                      <p className="font-mono font-semibold text-[#651E35]">{a.AppointmentCode}</p>
                      <p className="font-medium text-sm">
                        {a.AppointmentDate} {a.StartTime} · {a.ConsultationMode} · {a.CustomerName}
                      </p>
                      <p>
                        Status: <strong>{a.Status}</strong>
                      </p>
                    </div>
                    {can("appointments.manage") && (
                      <div className="flex flex-wrap items-center gap-2">
                        {a.ConsultationMode === "VIDEO" && (
                          <>
                            <input
                              aria-label={`Video meeting link for ${a.AppointmentCode}`}
                              placeholder="https://..."
                              value={aptLinkDrafts[a.AppointmentId] ?? a.MeetingJoinUrl ?? ""}
                              onChange={(e) =>
                                setAptLinkDrafts({
                                  ...aptLinkDrafts,
                                  [a.AppointmentId]: e.target.value,
                                })
                              }
                              className="h-11 min-w-0 flex-1 border px-2 sm:flex-none"
                            />
                            {(aptLinkDrafts[a.AppointmentId] ?? a.MeetingJoinUrl) && (
                              <button
                                type="button"
                                onClick={() =>
                                  setAptLinkDrafts({
                                    ...aptLinkDrafts,
                                    [a.AppointmentId]: "",
                                  })
                                }
                                className="min-h-11 border border-[#B89A62]/60 px-2.5 text-[#292525]/80"
                              >
                                Clear
                              </button>
                            )}
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => handleUpdateAppointment(a.AppointmentId, "CONFIRMED")}
                          className="min-h-11 bg-[#651E35] px-3 text-white"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => handleUpdateAppointment(a.AppointmentId, "COMPLETED")}
                          className="min-h-11 border border-[#B89A62] px-3"
                        >
                          Complete
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === "catalog" && (
            <CatalogCmsSection
              catalogMeta={catalogMeta}
              canWriteProducts={can("products.write")}
              canManageCms={can("cms.manage")}
              canManageCoupons={can("coupons.manage")}
              onReloadCatalogMeta={() => loadTab("catalog")}
              setBanner={setBanner}
            />
          )}

          {tab === "customers" && (
            <div className="space-y-4 text-xs">
              <div className="flex flex-wrap gap-2 border border-[#B89A62]/30 bg-white p-4">
                <input
                  aria-label="Search clients"
                  value={custQuery}
                  onChange={(e) => setCustQuery(e.target.value)}
                  placeholder="Search client name, email or mobile..."
                  className="h-11 min-w-0 flex-1 border px-3"
                />
                <button
                  type="button"
                  onClick={() => loadTab("customers")}
                  className="min-h-11 bg-[#651E35] px-4 text-white"
                >
                  Search
                </button>
              </div>
              <div className="border border-[#B89A62]/35 bg-white overflow-x-auto">
                <table className="w-full text-left">
                  <thead className="border-b bg-[#F2E9DC]/60 uppercase">
                    <tr>
                      <th className="p-3">Client Name</th>
                      <th className="p-3">Contact</th>
                      <th className="p-3">Orders</th>
                      <th className="p-3">Measurements</th>
                    </tr>
                  </thead>
                  <tbody>
                    {customers.map((c) => (
                      <tr key={c.CustomerProfileId} className="border-b border-[#F2E9DC]">
                        <td className="p-3 font-medium">{c.FullName}</td>
                        <td className="p-3">
                          {c.MobileE164 ?? ""} {c.Email ?? ""}
                        </td>
                        <td className="p-3">{c.OrderCount}</td>
                        <td className="p-3">{c.MeasurementCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === "finance" && (
            <div className="space-y-6 text-xs">
              {reconciliationData && !reconciliationData.razorpayConfigured && (
                <div
                  role="status"
                  className="border border-amber-700/40 bg-amber-50 p-4 text-xs text-amber-950"
                >
                  <strong>Sandbox / Unconfigured Gateway Mode:</strong> Live Razorpay settlement
                  keys are not active in this environment. Approved online refunds remain in{" "}
                  <code>APPROVED</code> status until gateway credentials are configured or an
                  in-store settlement is recorded.
                </div>
              )}

              <div className="grid gap-6 lg:grid-cols-2">
                <div className="space-y-4 border border-[#B89A62]/35 bg-white p-5">
                  <h2 className="font-serif text-xl font-medium text-[#651E35]">
                    Refund Approval Queue & Requests
                  </h2>
                  {can("refunds.request") && (
                    <form
                      onSubmit={handleCreateRefund}
                      className="grid gap-2.5 border border-[#F2E9DC] bg-[#FAF7F0] p-3.5 sm:grid-cols-2"
                    >
                      <p className="font-semibold text-[#651E35] uppercase sm:col-span-2">
                        Initiate Refund Request
                      </p>
                      <input
                        type="number"
                        min={1}
                        required
                        aria-label="Order ID for refund"
                        placeholder="Order ID (numeric)"
                        value={newRefundOrderId}
                        onChange={(e) => setNewRefundOrderId(e.target.value)}
                        className="h-11 border border-[#B89A62]/50 bg-white px-2.5"
                      />
                      <input
                        type="number"
                        step="0.01"
                        min="1"
                        required
                        aria-label="Refund amount in INR"
                        placeholder="Refund Amount (INR)"
                        value={newRefundAmount}
                        onChange={(e) => setNewRefundAmount(e.target.value)}
                        className="h-11 border border-[#B89A62]/50 bg-white px-2.5"
                      />
                      <select
                        aria-label="Refund reason code"
                        value={newRefundReason}
                        onChange={(e) =>
                          setNewRefundReason(e.target.value as typeof newRefundReason)
                        }
                        className="h-11 border border-[#B89A62]/50 bg-white px-2"
                      >
                        <option value="QUALITY_REMEDY">Quality Remedy</option>
                        <option value="BOUTIQUE_CANCELLATION">Boutique Cancellation</option>
                        <option value="DUPLICATE_CAPTURE">Duplicate Capture</option>
                        <option value="LEGAL_EXCEPTION">Legal Exception</option>
                        <option value="OTHER">Other Authorized Reason</option>
                      </select>
                      <input
                        required
                        minLength={3}
                        aria-label="Refund reason notes"
                        placeholder="Justification notes (min 3 chars)"
                        value={newRefundNotes}
                        onChange={(e) => setNewRefundNotes(e.target.value)}
                        className="h-11 border border-[#B89A62]/50 bg-white px-2.5"
                      />
                      <button
                        type="submit"
                        className="min-h-11 bg-[#651E35] px-4 font-medium text-white uppercase sm:col-span-2"
                      >
                        Submit Refund Request
                      </button>
                    </form>
                  )}

                  {refunds.length === 0 ? (
                    <p className="text-[#575050]">No refund records found.</p>
                  ) : (
                    refunds.map((rf) => (
                      <div
                        key={rf.RefundId}
                        className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5"
                      >
                        <div>
                          <p className="font-mono font-semibold">{rf.OrderNumber}</p>
                          <p className="text-[#575050]">
                            {formatInr(parseInrToPaise(rf.RefundAmount), "en")} · {rf.Status} (
                            {rf.ReasonCode})
                          </p>
                          {rf.GatewayRefundId && (
                            <p className="font-mono text-[11px] text-[#575050]">
                              GW Ref: {rf.GatewayRefundId}
                            </p>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {rf.Status === "PENDING_APPROVAL" && can("refunds.approve") && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  setPendingRefundConfirm({
                                    refundId: rf.RefundId,
                                    orderNumber: rf.OrderNumber,
                                    amount: rf.RefundAmount,
                                    decision: "APPROVED",
                                  })
                                }
                                className="min-h-11 bg-[#651E35] px-3 text-white"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setPendingRefundConfirm({
                                    refundId: rf.RefundId,
                                    orderNumber: rf.OrderNumber,
                                    amount: rf.RefundAmount,
                                    decision: "REJECTED",
                                  })
                                }
                                className="min-h-11 border border-[#651E35] px-3 text-[#651E35]"
                              >
                                Reject
                              </button>
                            </>
                          )}
                          {(rf.Status === "PROCESSING" || rf.Status === "FAILED") &&
                            can("refunds.approve") && (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleRefundReconcile(rf.RefundId, "SYNC_GATEWAY")
                                  }
                                  className="min-h-11 border border-[#B89A62] px-3 text-[#292525]"
                                >
                                  Sync Gateway
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleRefundReconcile(rf.RefundId, "RETRY_GATEWAY")
                                  }
                                  className="min-h-11 border border-[#651E35] px-3 text-[#651E35]"
                                >
                                  Retry Refund
                                </button>
                              </>
                            )}
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <div className="space-y-4 border border-[#B89A62]/35 bg-white p-5">
                  <h2 className="font-serif text-xl font-medium text-[#651E35]">
                    Channel Revenue & GST Summary
                  </h2>
                  {reports?.taxSummary && (
                    <p className="bg-[#F2E9DC] p-3 font-medium">
                      Recorded GST Breakdown:{" "}
                      {formatInr(parseInrToPaise(reports.taxSummary.TotalGstRecorded), "en")} ·
                      Discounts:{" "}
                      {formatInr(parseInrToPaise(reports.taxSummary.TotalDiscounts), "en")}
                    </p>
                  )}
                  <ul className="space-y-2">
                    {reports?.byChannel.map((ch) => (
                      <li key={ch.OrderChannel} className="flex justify-between border-b pb-1.5">
                        <span>
                          {ch.OrderChannel} ({ch.OrderCount} orders)
                        </span>
                        <span>
                          Gross {formatInr(parseInrToPaise(ch.GrossTotal), "en")} / Collected{" "}
                          {formatInr(parseInrToPaise(ch.CollectedAmount), "en")}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              {reconciliationData && (
                <div className="space-y-4 border border-[#B89A62]/35 bg-white p-5">
                  <h2 className="font-serif text-xl font-medium text-[#651E35]">
                    Payment & Refund Reconciliation Queue
                  </h2>
                  <p className="text-[#575050]">
                    Issues flagged: {reconciliationData.reconciliations.length} · Stuck Refunds:{" "}
                    {reconciliationData.stuckRefunds.length} · Failed Webhooks:{" "}
                    {reconciliationData.failedWebhooks.length} · Stuck Pending Payments:{" "}
                    {reconciliationData.stuckPendingPayments.length}
                  </p>
                  {reconciliationData.reconciliations.length === 0 ? (
                    <p className="text-[#575050]">No reconciliation discrepancies recorded.</p>
                  ) : (
                    <div className="space-y-3">
                      {reconciliationData.reconciliations.map((rec) => (
                        <div
                          key={rec.ReconciliationId}
                          className="space-y-2 border border-[#F2E9DC] bg-[#FAF7F0] p-3.5"
                        >
                          <div className="flex flex-wrap justify-between gap-2">
                            <span className="font-semibold text-[#651E35]">
                              #{rec.ReconciliationId} · {rec.IssueType} ({rec.Status})
                              {rec.OrderNumber ? ` · ${rec.OrderNumber}` : ""}
                            </span>
                            {rec.DifferenceAmount !== null && (
                              <span className="font-mono">
                                Diff: {formatInr(parseInrToPaise(rec.DifferenceAmount), "en")}
                              </span>
                            )}
                          </div>
                          {rec.RecommendedAction && (
                            <p className="text-[#575050]">{rec.RecommendedAction}</p>
                          )}
                          {can("refunds.approve") &&
                            (rec.Status === "OPEN" || rec.Status === "UNDER_REVIEW") && (
                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                <input
                                  aria-label={`Resolution notes for reconciliation ${rec.ReconciliationId}`}
                                  placeholder="Resolution notes..."
                                  value={reconNotes[rec.ReconciliationId] ?? rec.Notes ?? ""}
                                  onChange={(e) =>
                                    setReconNotes({
                                      ...reconNotes,
                                      [rec.ReconciliationId]: e.target.value,
                                    })
                                  }
                                  className="h-10 min-w-[200px] flex-1 border bg-white px-2"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleResolveReconciliation(
                                      rec.ReconciliationId,
                                      "RESOLVED_ADJUSTED",
                                    )
                                  }
                                  className="min-h-10 bg-[#651E35] px-3 text-white"
                                >
                                  Resolve Adjusted
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleResolveReconciliation(
                                      rec.ReconciliationId,
                                      "DISMISSED",
                                    )
                                  }
                                  className="min-h-10 border border-[#B89A62] bg-white px-3 text-[#292525]"
                                >
                                  Dismiss
                                </button>
                              </div>
                            )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <ConfirmDialog
                open={Boolean(pendingRefundConfirm)}
                title={
                  pendingRefundConfirm?.decision === "APPROVED"
                    ? "Confirm Refund Approval"
                    : "Confirm Refund Rejection"
                }
                description={
                  pendingRefundConfirm
                    ? `Are you sure you want to mark refund #${pendingRefundConfirm.refundId} for order ${pendingRefundConfirm.orderNumber} (${formatInr(parseInrToPaise(pendingRefundConfirm.amount), "en")}) as ${pendingRefundConfirm.decision}?`
                    : ""
                }
                confirmLabel={
                  pendingRefundConfirm?.decision === "APPROVED" ? "Approve Refund" : "Reject Refund"
                }
                danger={pendingRefundConfirm?.decision === "APPROVED"}
                onCancel={() => setPendingRefundConfirm(null)}
                onConfirm={() => {
                  if (!pendingRefundConfirm) return;
                  const target = pendingRefundConfirm;
                  setPendingRefundConfirm(null);
                  void handleRefundDecision(target.refundId, target.decision);
                }}
              />
            </div>
          )}

          {tab === "staff" && (
            <StaffSecuritySection
              currentUserId={staff.userId}
              currentRoles={staff.roles}
              canManageRoles={can("roles.manage")}
              staffList={staffList}
              onReloadStaff={() => loadTab("staff")}
              setBanner={setBanner}
            />
          )}

          {tab === "settings" && settings && (
            <form
              noValidate
              onSubmit={handleSaveSettings}
              className="grid gap-4 border border-[#B89A62]/40 bg-white p-6 text-xs sm:grid-cols-2"
            >
              <label>
                Brand Name (EN)
                <input
                  required
                  minLength={2}
                  maxLength={150}
                  value={settings.brandNameEn}
                  onChange={(e) => setSettings({ ...settings, brandNameEn: e.target.value })}
                  className="mt-1 h-11 w-full border px-2"
                />
              </label>
              <label>
                Brand Name (HI)
                <input
                  required
                  minLength={2}
                  maxLength={150}
                  value={settings.brandNameHi}
                  onChange={(e) => setSettings({ ...settings, brandNameHi: e.target.value })}
                  className="mt-1 h-11 w-full border px-2"
                />
              </label>
              <label>
                Custom Advance %
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={settings.defaultAdvancePercent}
                  onChange={(e) =>
                    setSettings({ ...settings, defaultAdvancePercent: Number(e.target.value) })
                  }
                  className="mt-1 h-11 w-full border px-2"
                />
              </label>
              <label>
                Ready-Made Advance %
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={settings.readyMadeAdvancePercent}
                  onChange={(e) =>
                    setSettings({ ...settings, readyMadeAdvancePercent: Number(e.target.value) })
                  }
                  className="mt-1 h-11 w-full border px-2"
                />
              </label>
              <label>
                Fabric Advance %
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={settings.fabricAdvancePercent}
                  onChange={(e) =>
                    setSettings({ ...settings, fabricAdvancePercent: Number(e.target.value) })
                  }
                  className="mt-1 h-11 w-full border px-2"
                />
              </label>
              <label>
                GST Mode
                <select
                  value={settings.gstMode}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      gstMode: e.target.value as "INCLUSIVE" | "EXCLUSIVE",
                    })
                  }
                  className="mt-1 h-11 w-full border bg-white px-2"
                >
                  <option value="INCLUSIVE">INCLUSIVE</option>
                  <option value="EXCLUSIVE">EXCLUSIVE</option>
                </select>
              </label>
              <label className="sm:col-span-2">
                Address (EN)
                <input
                  required
                  minLength={5}
                  maxLength={400}
                  value={settings.addressEn}
                  onChange={(e) => setSettings({ ...settings, addressEn: e.target.value })}
                  className="mt-1 h-11 w-full border px-2"
                />
              </label>
              <label className="sm:col-span-2">
                Address (HI)
                <input
                  required
                  minLength={5}
                  maxLength={400}
                  value={settings.addressHi}
                  onChange={(e) => setSettings({ ...settings, addressHi: e.target.value })}
                  className="mt-1 h-11 w-full border px-2"
                />
              </label>
              <label>
                Phone
                <input
                  required
                  minLength={6}
                  maxLength={30}
                  value={settings.phone}
                  onChange={(e) => setSettings({ ...settings, phone: e.target.value })}
                  className="mt-1 h-11 w-full border px-2"
                />
              </label>
              <label>
                Support Email
                <input
                  required
                  type="email"
                  maxLength={254}
                  value={settings.supportEmail}
                  onChange={(e) => setSettings({ ...settings, supportEmail: e.target.value })}
                  className="mt-1 h-11 w-full border px-2"
                />
              </label>
              <label>
                GSTIN
                <input
                  maxLength={20}
                  value={settings.gstin ?? ""}
                  onChange={(e) => setSettings({ ...settings, gstin: e.target.value || null })}
                  className="mt-1 h-11 w-full border px-2"
                />
              </label>
              <label className="sm:col-span-2">
                Announcement Bar (EN)
                <input
                  maxLength={300}
                  value={settings.announcementBarEn ?? ""}
                  onChange={(e) =>
                    setSettings({ ...settings, announcementBarEn: e.target.value || null })
                  }
                  className="mt-1 h-11 w-full border px-2"
                />
              </label>
              <label className="sm:col-span-2">
                Announcement Bar (HI)
                <input
                  maxLength={300}
                  value={settings.announcementBarHi ?? ""}
                  onChange={(e) =>
                    setSettings({ ...settings, announcementBarHi: e.target.value || null })
                  }
                  className="mt-1 h-11 w-full border px-2"
                />
              </label>
              <div className="sm:col-span-2">
                <button
                  type="submit"
                  className="min-h-11 bg-[#651E35] px-6 font-medium text-white uppercase"
                >
                  Save Configurable Settings
                </button>
              </div>
            </form>
          )}

          {tab === "audit" && (
            <div className="border border-[#B89A62]/35 bg-white overflow-x-auto text-xs">
              <table className="w-full text-left">
                <thead className="border-b bg-[#F2E9DC]/60 uppercase">
                  <tr>
                    <th className="p-3">Timestamp</th>
                    <th className="p-3">Actor / Role</th>
                    <th className="p-3">Action</th>
                    <th className="p-3">Entity</th>
                  </tr>
                </thead>
                <tbody>
                  {auditLogs.map((al) => (
                    <tr key={al.AuditLogId} className="border-b border-[#F2E9DC]">
                      <td className="p-3">{new Date(al.CreatedAtUtc).toLocaleString()}</td>
                      <td className="p-3">
                        {al.ActorEmail ?? "System"} ({al.ActorRole})
                      </td>
                      <td className="p-3 font-mono text-[#651E35]">{al.Action}</td>
                      <td className="p-3">{al.EntityType}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {!navItems.some((n) => n.key === tab) && (
            <div className="flex items-center gap-2 border border-[#651E35] bg-white p-6 text-xs text-[#651E35]">
              <AlertTriangle className="h-4 w-4" />
              <span>Your current role does not hold permissions for this section.</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
