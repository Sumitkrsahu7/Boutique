"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Calendar, Video, MapPin, CheckCircle2 } from "lucide-react";
import type { Locale } from "@/frontend/lib/i18n";

interface SlotItem {
  availabilitySlotId: number;
  slotDate: string;
  startTime: string;
  endTime: string;
  consultationMode: "IN_STORE" | "VIDEO";
  remainingCapacity: number;
  staffName: string | null;
}

interface ServiceOption {
  serviceId: number;
  nameEn: string;
  nameHi: string;
}

export function AppointmentBookingClient({
  locale,
  services,
}: {
  locale: Locale;
  services: ServiceOption[];
}) {
  const [mode, setMode] = useState<"IN_STORE" | "VIDEO">("IN_STORE");
  const [slots, setSlots] = useState<SlotItem[]>([]);
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [selectedSlotId, setSelectedSlotId] = useState<number | null>(null);
  const [serviceId, setServiceId] = useState<string>("");
  const [notes, setNotes] = useState("");
  const [loadingSlots, setLoadingSlots] = useState(true);
  const [slotsError, setSlotsError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [needsAuth, setNeedsAuth] = useState(false);
  const [bookedCode, setBookedCode] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const sid = new URLSearchParams(window.location.search).get("serviceId");
        if (sid && services.some((s) => String(s.serviceId) === sid)) {
          setServiceId(sid);
        }
      } catch {
        // ignore URL parse errors
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [services]);

  async function fetchSlots(targetMode: "IN_STORE" | "VIDEO") {
    setLoadingSlots(true);
    setSlotsError(null);
    setSelectedSlotId(null);
    try {
      const res = await fetch(`/api/v1/appointments?scope=slots&mode=${targetMode}`);
      const json = await res.json().catch(() => null);
      if (res.ok && Array.isArray(json?.data)) {
        const list = json.data as SlotItem[];
        setSlots(list);
        if (list.length > 0) {
          setSelectedDate(list[0]!.slotDate);
        } else {
          setSelectedDate("");
        }
      } else {
        setSlotsError(
          json?.error?.message ??
            (locale === "hi"
              ? "उपलब्ध समय स्लॉट लोड नहीं हो सके।"
              : "Could not load available studio slots."),
        );
      }
    } catch {
      setSlotsError(
        locale === "hi"
          ? "नेटवर्क त्रुटि: उपलब्ध स्लॉट लोड नहीं हो सके।"
          : "Network error while loading studio time slots.",
      );
    } finally {
      setLoadingSlots(false);
    }
  }

  useEffect(() => {
    let active = true;
    async function init() {
      setLoadingSlots(true);
      setSlotsError(null);
      try {
        const res = await fetch(`/api/v1/appointments?scope=slots&mode=${mode}`);
        const json = await res.json().catch(() => null);
        if (!active) return;
        if (res.ok && Array.isArray(json?.data)) {
          const list = json.data as SlotItem[];
          setSlots(list);
          setSelectedSlotId(null);
          setSelectedDate(list.length > 0 ? list[0]!.slotDate : "");
        } else {
          setSlotsError(
            json?.error?.message ??
              (locale === "hi"
                ? "उपलब्ध समय स्लॉट लोड नहीं हो सके।"
                : "Could not load available studio slots."),
          );
        }
      } catch {
        if (active) {
          setSlotsError(
            locale === "hi"
              ? "नेटवर्क त्रुटि: उपलब्ध स्लॉट लोड नहीं हो सके।"
              : "Network error while loading studio time slots.",
          );
        }
      } finally {
        if (active) setLoadingSlots(false);
      }
    }
    void init();
    return () => {
      active = false;
    };
  }, [mode, locale]);

  const distinctDates = Array.from(new Set(slots.map((s) => s.slotDate)));
  const daySlots = slots.filter((s) => s.slotDate === selectedDate);
  const chosenSlot = slots.find((s) => s.availabilitySlotId === selectedSlotId) ?? null;

  async function handleConfirm(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedSlotId) {
      setErrorMsg(
        locale === "hi"
          ? "कृपया बुकिंग के लिए दिनांक और समय स्लॉट चुनें।"
          : "Please select a date and time slot before confirming.",
      );
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setNeedsAuth(false);
    try {
      const res = await fetch("/api/v1/appointments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          availabilitySlotId: selectedSlotId,
          consultationMode: mode,
          serviceId: serviceId ? Number(serviceId) : null,
          customerNotes: notes.trim() || null,
        }),
      });
      if (res.status === 401) {
        setNeedsAuth(true);
        setErrorMsg(
          locale === "hi"
            ? "बुकिंग सुनिश्चित करने के लिए कृपया OTP लॉगिन करें।"
            : "Please sign in with your Mobile or Email OTP to confirm your appointment.",
        );
        return;
      }
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setErrorMsg(
          json.error?.message ??
            (locale === "hi" ? "स्लॉट बुक नहीं किया जा सका।" : "Could not book slot."),
        );
        if (res.status === 409) {
          await fetchSlots(mode);
        }
        return;
      }
      setBookedCode(json.data.AppointmentCode);
      await fetchSlots(mode);
    } catch {
      setErrorMsg(
        locale === "hi"
          ? "नेटवर्क त्रुटि। कृपया पुनः प्रयास करें।"
          : "Network error while booking appointment. Please retry.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (bookedCode) {
    return (
      <div className="border border-[#B89A62] bg-white p-8">
        <div className="flex items-center gap-3 text-[#651E35]">
          <CheckCircle2 className="h-6 w-6" />
          <h2 className="font-serif text-3xl font-semibold">
            {locale === "hi" ? "परामर्श समय आरक्षित" : "Consultation Confirmed"}
          </h2>
        </div>
        <p className="mt-4 text-sm text-[#292525]/80">
          {locale === "hi" ? "अपॉइंटमेंट कोड:" : "Appointment Reference:"}{" "}
          <strong className="font-mono text-[#651E35]">{bookedCode}</strong>
        </p>
        <p className="mt-2 text-xs text-[#292525]/70">
          {mode === "VIDEO"
            ? locale === "hi"
              ? "वीडियो मीटिंग लिंक स्टाफ पुष्टि के बाद आपके खाते में दिखाई देगा।"
              : "For Video consultations, your join link will appear inside My Account once confirmed by studio staff."
            : locale === "hi"
              ? "कृपया नई दिल्ली स्टूडियो में निर्धारित समय (IST) से 10 मिनट पूर्व पधारें।"
              : "Please arrive 10 minutes ahead of your scheduled IST slot at our New Delhi studio."}
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link
            href={`/${locale}/account?tab=appointments`}
            className="inline-flex min-h-11 items-center bg-[#651E35] px-5 text-xs font-medium text-white uppercase"
          >
            {locale === "hi" ? "मेरे अपॉइंटमेंट देखें" : "View My Appointments"}
          </Link>
          <button
            type="button"
            onClick={() => setBookedCode(null)}
            className="inline-flex min-h-11 items-center border border-[#B89A62] px-5 text-xs font-medium text-[#292525] uppercase"
          >
            {locale === "hi" ? "एक और बुक करें" : "Book Another"}
          </button>
        </div>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleConfirm}
      className="space-y-6 border border-[#B89A62]/35 bg-white p-6 shadow-[0_2px_12px_rgba(41,37,37,0.03)] sm:p-8"
    >
      <div className="grid grid-cols-3 gap-2 border-b border-[#F2E9DC] pb-4 text-[11px] font-medium sm:text-xs">
        <div className="border-t-2 border-[#651E35] pt-2 text-[#651E35]">
          01 · {locale === "hi" ? "परामर्श माध्यम" : "Mode"}
        </div>
        <div
          className={`border-t-2 pt-2 ${
            selectedSlotId
              ? "border-[#651E35] text-[#651E35]"
              : "border-[#B89A62]/40 text-[#292525]/70"
          }`}
        >
          02 · {locale === "hi" ? "तिथि व समय" : "Date & Time"}
        </div>
        <div
          className={`border-t-2 pt-2 ${
            chosenSlot ? "border-[#651E35] text-[#651E35]" : "border-[#B89A62]/40 text-[#292525]/70"
          }`}
        >
          03 · {locale === "hi" ? "पुष्टि" : "Confirm"}
        </div>
      </div>

      {chosenSlot && (
        <div className="flex flex-wrap items-center justify-between gap-2 border border-[#B89A62]/45 bg-[#FAF7F0] px-4 py-2.5 text-xs text-[#292525]">
          <span>
            {locale === "hi" ? "चयनित समय:" : "Selected Slot:"}{" "}
            <strong className="text-[#651E35]">
              {chosenSlot.slotDate} · {chosenSlot.startTime}–{chosenSlot.endTime} IST
            </strong>
          </span>
          <span className="text-[#7A5C28]">
            {mode === "VIDEO"
              ? locale === "hi"
                ? "ऑनलाइन वीडियो"
                : "Online Video"
              : locale === "hi"
                ? "नई दिल्ली स्टूडियो"
                : "New Delhi Studio"}
          </span>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <button
          type="button"
          aria-pressed={mode === "IN_STORE"}
          onClick={() => setMode("IN_STORE")}
          className={`flex min-h-14 items-center gap-3 border p-4 text-left transition-colors ${
            mode === "IN_STORE"
              ? "border-[#651E35] bg-[#651E35] text-white"
              : "border-[#B89A62]/50 bg-[#FAF7F0] text-[#292525]"
          }`}
        >
          <MapPin className="h-5 w-5 shrink-0" />
          <div>
            <p className="text-sm font-semibold">
              {locale === "hi"
                ? "स्टूडियो में भेंट (नई दिल्ली)"
                : "In-Store Consultation (New Delhi)"}
            </p>
            <p className="text-xs opacity-80">
              {locale === "hi"
                ? "माप, फैब्रिक स्वैच व ट्रायल"
                : "Measurements, fabric swatches & trials"}
            </p>
          </div>
        </button>

        <button
          type="button"
          aria-pressed={mode === "VIDEO"}
          onClick={() => setMode("VIDEO")}
          className={`flex min-h-14 items-center gap-3 border p-4 text-left transition-colors ${
            mode === "VIDEO"
              ? "border-[#651E35] bg-[#651E35] text-white"
              : "border-[#B89A62]/50 bg-[#FAF7F0] text-[#292525]"
          }`}
        >
          <Video className="h-5 w-5 shrink-0" />
          <div>
            <p className="text-sm font-semibold">
              {locale === "hi" ? "ऑनलाइन वीडियो परामर्श" : "Online Video Consultation"}
            </p>
            <p className="text-xs opacity-80">
              {locale === "hi"
                ? "डिज़ाइनर के साथ लाइव डिज़ाइन चर्चा"
                : "1-on-1 designer briefing from anywhere"}
            </p>
          </div>
        </button>
      </div>

      <div>
        <label htmlFor="apt-service" className="block text-xs font-medium uppercase">
          {locale === "hi" ? "परामर्श सेवा (वैकल्पिक)" : "Service Topic (Optional)"}
        </label>
        <select
          id="apt-service"
          value={serviceId}
          onChange={(e) => setServiceId(e.target.value)}
          className="mt-1.5 h-11 w-full border border-[#B89A62]/50 bg-white px-3 text-sm"
        >
          <option value="">
            {locale === "hi" ? "सामान्य कॉउचर परामर्श" : "General Bridal / Bespoke Consultation"}
          </option>
          {services.map((s) => (
            <option key={s.serviceId} value={s.serviceId}>
              {locale === "hi" ? s.nameHi : s.nameEn}
            </option>
          ))}
        </select>
      </div>

      <div className="min-h-[210px] space-y-5">
        <div>
          <p className="text-xs font-medium uppercase">
            {locale === "hi" ? "1. उपलब्ध तिथि चुनें (IST)" : "1. Select Date (IST)"}
          </p>
          {loadingSlots ? (
            <div className="mt-2 space-y-3" role="status" aria-label="Loading available slots">
              <div className="flex flex-wrap gap-2">
                <div className="h-11 w-28 animate-pulse border border-[#B89A62]/30 bg-[#EFE7D9]" />
                <div className="h-11 w-28 animate-pulse border border-[#B89A62]/30 bg-[#EFE7D9]" />
                <div className="h-11 w-28 animate-pulse border border-[#B89A62]/30 bg-[#EFE7D9]" />
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                <div className="h-14 animate-pulse border border-[#B89A62]/25 bg-[#EFE7D9]" />
                <div className="h-14 animate-pulse border border-[#B89A62]/25 bg-[#EFE7D9]" />
                <div className="h-14 animate-pulse border border-[#B89A62]/25 bg-[#EFE7D9]" />
              </div>
            </div>
          ) : slotsError ? (
            <div
              role="alert"
              className="mt-2 flex flex-wrap items-center justify-between gap-3 border border-[#651E35] bg-[#651E35]/10 p-4 text-xs text-[#651E35]"
            >
              <span>{slotsError}</span>
              <button
                type="button"
                onClick={() => fetchSlots(mode)}
                className="min-h-11 border border-[#651E35] bg-white px-4 font-medium text-[#651E35] hover:bg-[#651E35] hover:text-white"
              >
                {locale === "hi" ? "पुनः प्रयास करें" : "Retry"}
              </button>
            </div>
          ) : distinctDates.length === 0 ? (
            <p className="mt-2 border border-[#B89A62]/30 bg-[#FAF7F0] p-4 text-xs text-[#651E35]">
              {locale === "hi"
                ? "वर्तमान में कोई खुला स्लॉट उपलब्ध नहीं है।"
                : "No open slots available right now for this mode. Please switch consultation mode or check back soon."}
            </p>
          ) : (
            <div className="mt-2 flex flex-wrap gap-2">
              {distinctDates.map((d) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={selectedDate === d}
                  onClick={() => {
                    setSelectedDate(d);
                    setSelectedSlotId(null);
                    setErrorMsg(null);
                  }}
                  className={`inline-flex min-h-11 items-center gap-1.5 border px-3 text-xs font-medium ${
                    selectedDate === d
                      ? "border-[#651E35] bg-[#651E35] text-white"
                      : "border-[#B89A62]/50 bg-white text-[#292525]"
                  }`}
                >
                  <Calendar className="h-3.5 w-3.5" />
                  <span>{d}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {!loadingSlots && !slotsError && daySlots.length > 0 && (
          <div>
            <p className="text-xs font-medium uppercase">
              {locale === "hi" ? "2. समय स्लॉट चुनें (IST)" : "2. Select Time Slot (IST)"}
            </p>
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              {daySlots.map((slot) => (
                <button
                  key={slot.availabilitySlotId}
                  type="button"
                  aria-pressed={selectedSlotId === slot.availabilitySlotId}
                  onClick={() => setSelectedSlotId(slot.availabilitySlotId)}
                  className={`min-h-12 border p-3 text-left text-xs transition-colors ${
                    selectedSlotId === slot.availabilitySlotId
                      ? "border-[#651E35] bg-[#651E35] text-white"
                      : "border-[#B89A62]/50 bg-white text-[#292525] hover:border-[#651E35]"
                  }`}
                >
                  <p className="font-semibold">
                    {slot.startTime} – {slot.endTime} IST
                  </p>
                  <p className="mt-0.5 text-[11px] opacity-80">
                    {slot.staffName ?? (locale === "hi" ? "स्टूडियो स्टाइलिस्ट" : "Studio Stylist")}{" "}
                    ·{" "}
                    {locale === "hi"
                      ? `${slot.remainingCapacity} स्लॉट शेष`
                      : `${slot.remainingCapacity} left`}
                  </p>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <div>
        <label htmlFor="apt-notes" className="block text-xs font-medium uppercase">
          {locale === "hi" ? "नोट्स (वैकल्पिक)" : "Consultation Notes (Optional)"}
        </label>
        <textarea
          id="apt-notes"
          rows={3}
          maxLength={1000}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder={
            locale === "hi"
              ? "उदा.: ब्राइडल ट्रूसो चर्चा, माप लेना, या फैब्रिक चयन..."
              : "e.g., Bridal lehenga silhouette discussion, measurement check, or fabric swatches..."
          }
          className="mt-1.5 w-full border border-[#B89A62]/50 p-3 text-sm"
        />
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="border border-[#651E35] bg-[#651E35]/10 p-3 text-xs text-[#651E35]"
        >
          <p>{errorMsg}</p>
          {needsAuth && (
            <Link
              href={`/${locale}/auth/login?next=${encodeURIComponent(`/${locale}/appointments`)}`}
              className="mt-1 inline-block font-semibold underline"
            >
              {locale === "hi" ? "OTP लॉगिन पेज →" : "Go to OTP Sign In →"}
            </Link>
          )}
        </div>
      )}

      <button
        type="submit"
        disabled={busy || !selectedSlotId}
        className="inline-flex min-h-12 items-center bg-[#651E35] px-8 text-xs font-medium text-white uppercase hover:bg-[#4e1628] disabled:cursor-not-allowed disabled:opacity-50"
      >
        {busy
          ? "..."
          : locale === "hi"
            ? "अपॉइंटमेंट सुनिश्चित करें"
            : "Confirm Studio Appointment"}
      </button>
    </form>
  );
}
