"use client";

import { useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { LogOut, ShieldCheck, AlertTriangle, CheckCircle2, Menu, X } from "lucide-react";
import { formatInr, parseInrToPaise } from "@/shared/utils/money";
import type { AdminOrderRow } from "./OrdersProductionSection";
import type { AdminDesignReqRow } from "./StudioDesignerSection";
import type { CatalogMetaState } from "./CatalogCmsSection";
import type { StaffListRow } from "./StaffSecuritySection";

const OrdersProductionSection = dynamic(
  () => import("./OrdersProductionSection").then((m) => m.OrdersProductionSection),
  { loading: () => <p className="text-xs text-[#292525]/60">Loading orders workspace...</p> },
);
const StudioDesignerSection = dynamic(
  () => import("./StudioDesignerSection").then((m) => m.StudioDesignerSection),
  { loading: () => <p className="text-xs text-[#292525]/60">Loading design studio...</p> },
);
const CatalogCmsSection = dynamic(
  () => import("./CatalogCmsSection").then((m) => m.CatalogCmsSection),
  { loading: () => <p className="text-xs text-[#292525]/60">Loading catalog &amp; CMS...</p> },
);
const StaffSecuritySection = dynamic(
  () => import("./StaffSecuritySection").then((m) => m.StaffSecuritySection),
  { loading: () => <p className="text-xs text-[#292525]/60">Loading staff &amp; security...</p> },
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
    FilteredRevenue: number;
    ActiveOrdersCount: number;
    AwaitingApprovalQuotesCount: number;
    TotalCustomersCount: number;
    TodaysAppointmentsCount: number;
    LowStockVariantsCount: number;
    PendingRefundsCount: number;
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
      OrderNumber: string;
      RefundAmount: number;
      ReasonCode: string;
      Status: string;
    }>
  >([]);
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

  async function loadTab(target: AdminTab) {
    setTab(target);
    setBanner(null);

    try {
      if (target === "overview") await loadDashboard();
      if (target === "orders" && can("orders.read")) {
        const qs = new URLSearchParams();
        if (orderSearch) qs.set("q", orderSearch);
        if (orderStatusFilter) qs.set("status", orderStatusFilter);
        const r = await fetch(`/api/admin/orders?${qs.toString()}`).then((x) => x.json());
        if (r?.ok) setOrders(r.data);
      }
      if (target === "studio" && can("design_requests.read")) {
        const r = await fetch("/api/admin/design-requests").then((x) => x.json());
        if (r?.ok) setDesignReqs(r.data);
      }
      if (target === "inventory" && can("inventory.read")) {
        const qs = invFilter ? `?type=${invFilter}` : "";
        const r = await fetch(`/api/admin/inventory${qs}`).then((x) => x.json());
        if (r?.ok) setInventory(r.data);
      }
      if (target === "appointments" && can("appointments.read")) {
        const r = await fetch("/api/admin/appointments").then((x) => x.json());
        if (r?.ok) setAppointments(r.data);
      }
      if (target === "catalog" && can("products.read")) {
        const r = await fetch("/api/admin/catalog-meta").then((x) => x.json());
        if (r?.ok) setCatalogMeta(r.data);
      }
      if (target === "customers" && can("customers.read")) {
        const qs = custQuery ? `?q=${encodeURIComponent(custQuery)}` : "";
        const r = await fetch(`/api/admin/customers${qs}`).then((x) => x.json());
        if (r?.ok) setCustomers(r.data);
      }
      if (target === "finance") {
        if (can("payments.read")) {
          const r1 = await fetch("/api/admin/refunds").then((x) => x.json());
          if (r1?.ok) setRefunds(r1.data);
        }
        if (can("reports.read")) {
          const r2 = await fetch("/api/admin/reports").then((x) => x.json());
          if (r2?.ok) setReports(r2.data);
        }
      }
      if (target === "staff" && can("staff.manage")) {
        const r = await fetch("/api/admin/staff").then((x) => x.json());
        if (r?.ok) setStaffList(r.data);
      }
      if (target === "settings" && can("settings.manage")) {
        const r = await fetch("/api/admin/settings").then((x) => x.json());
        if (r?.ok) setSettings(r.data);
      }
      if (target === "audit" && can("audit_logs.read")) {
        const r = await fetch("/api/admin/audit-logs").then((x) => x.json());
        if (r?.ok) setAuditLogs(r.data);
      }
    } catch {
      setBanner("Could not load section data due to a network or server error.");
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
    const res = await fetch("/api/admin/auth/mfa", { method: "POST" });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.ok) {
      setBanner(json?.error?.message ?? "Could not start MFA enrollment.");
      return;
    }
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
          <nav
            aria-label="Quick section tabs"
            className="mb-5 flex gap-2 overflow-x-auto border-b border-[#B89A62]/25 pb-3 lg:hidden"
          >
            {navItems.map((n) => (
              <button
                key={n.key}
                type="button"
                onClick={() => loadTab(n.key)}
                className={`min-h-11 shrink-0 border px-3 text-xs font-medium whitespace-nowrap transition-colors ${
                  tab === n.key
                    ? "border-[#651E35] bg-[#651E35] text-white"
                    : "border-[#B89A62]/40 bg-white text-[#292525]"
                }`}
              >
                {n.label}
              </button>
            ))}
          </nav>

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
                      label: "Revenue (Filtered)",
                      val: formatInr(parseInrToPaise(dashboard.summary.FilteredRevenue), "en"),
                    },
                    {
                      label: "Active Production Orders",
                      val: String(dashboard.summary.ActiveOrdersCount),
                    },
                    {
                      label: "Open Custom Quotes",
                      val: String(dashboard.summary.AwaitingApprovalQuotesCount),
                    },
                    {
                      label: "Low Stock Variants",
                      val: String(dashboard.summary.LowStockVariantsCount),
                    },
                  ].map((k) => (
                    <div key={k.label} className="border border-[#B89A62]/35 bg-white p-5">
                      <p className="text-xs text-[#292525]/65 uppercase">{k.label}</p>
                      <p className="mt-2 font-serif text-3xl font-semibold text-[#651E35]">
                        {k.val}
                      </p>
                    </div>
                  ))}
                </div>
              )}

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
                      <p className="mt-1.5 text-[#292525]/70">{intg.note}</p>
                    </div>
                  ))}
                </div>
              </div>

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
                <button
                  type="button"
                  onClick={handleStartMfaEnrollment}
                  className="min-h-11 border border-[#651E35] px-4 font-medium text-[#651E35] uppercase hover:bg-[#651E35] hover:text-white"
                >
                  {mfaState.mfaEnabled ? "Rotate TOTP Secret" : "Enroll Authenticator MFA"}
                </button>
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
                    <p className="mt-1 break-all text-[11px] text-[#292525]/65">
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
                <label className="block font-medium uppercase">Pickup Reference *</label>
                <input
                  required
                  value={pickupRef}
                  onChange={(e) => setPickupRef(e.target.value)}
                  placeholder="PKP-2026-123456"
                  className="mt-1 h-10 w-full border border-[#B89A62]/50 px-3 uppercase"
                />
              </div>
              <div>
                <label className="block font-medium uppercase">6-Digit Pickup Code *</label>
                <input
                  required
                  pattern="\d{6}"
                  maxLength={6}
                  value={pickupCode}
                  onChange={(e) => setPickupCode(e.target.value)}
                  className="mt-1 h-10 w-full border border-[#B89A62]/50 px-3 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium uppercase">Collector Name (Optional)</label>
                <input
                  value={authPerson}
                  onChange={(e) => setAuthPerson(e.target.value)}
                  className="mt-1 h-10 w-full border border-[#B89A62]/50 px-3"
                />
              </div>
              <div>
                <label className="block font-medium uppercase">
                  Settle Balance In-Store (If Remaining Due &gt; 0)
                </label>
                <select
                  value={offlineMethod}
                  onChange={(e) =>
                    setOfflineMethod(
                      e.target.value as "" | "CASH_IN_STORE" | "UPI_IN_STORE" | "CARD_IN_STORE",
                    )
                  }
                  className="mt-1 h-10 w-full border border-[#B89A62]/50 px-2"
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
                    value={adjDelta}
                    onChange={(e) => setAdjDelta(Number(e.target.value))}
                    placeholder="Delta (+5 or -1)"
                    className="h-11 border px-2"
                  />
                  <input
                    required
                    minLength={4}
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
                    value={newSlotDate}
                    onChange={(e) => setNewSlotDate(e.target.value)}
                    className="h-11 border px-2"
                  />
                  <input
                    required
                    type="time"
                    value={newSlotStart}
                    onChange={(e) => setNewSlotStart(e.target.value)}
                    className="h-11 border px-2"
                  />
                  <input
                    required
                    type="time"
                    value={newSlotEnd}
                    onChange={(e) => setNewSlotEnd(e.target.value)}
                    className="h-11 border px-2"
                  />
                  <select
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
            <div className="grid gap-6 lg:grid-cols-2 text-xs">
              <div className="space-y-3 border border-[#B89A62]/35 bg-white p-5">
                <h2 className="font-serif text-xl font-medium text-[#651E35]">
                  Refund Approval Queue
                </h2>
                {refunds.length === 0 ? (
                  <p className="text-[#292525]/60">No refund records found.</p>
                ) : (
                  refunds.map((rf) => (
                    <div
                      key={rf.RefundId}
                      className="flex items-center justify-between border-b pb-2"
                    >
                      <div>
                        <p className="font-mono font-semibold">{rf.OrderNumber}</p>
                        <p>
                          {formatInr(parseInrToPaise(rf.RefundAmount), "en")} · {rf.Status}
                        </p>
                      </div>
                      {rf.Status === "PENDING_APPROVAL" && can("refunds.approve") && (
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => handleRefundDecision(rf.RefundId, "APPROVED")}
                            className="min-h-11 bg-[#651E35] px-3 text-white"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRefundDecision(rf.RefundId, "REJECTED")}
                            className="min-h-11 border border-[#651E35] px-3 text-[#651E35]"
                          >
                            Reject
                          </button>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>

              <div className="space-y-3 border border-[#B89A62]/35 bg-white p-5">
                <h2 className="font-serif text-xl font-medium text-[#651E35]">
                  Channel Revenue & GST Summary
                </h2>
                {reports?.taxSummary && (
                  <p className="bg-[#F2E9DC] p-3 font-medium">
                    Recorded GST Breakdown:{" "}
                    {formatInr(parseInrToPaise(reports.taxSummary.TotalGstRecorded), "en")} ·
                    Discounts: {formatInr(parseInrToPaise(reports.taxSummary.TotalDiscounts), "en")}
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
