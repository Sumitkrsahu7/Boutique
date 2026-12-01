"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Upload, CheckCircle2, Lock, X } from "lucide-react";
import type { Locale } from "@/frontend/lib/i18n";
import {
  inputBorderClass,
  MAX_STUDIO_BUDGET_INR,
  validateBudgetRange,
} from "@/frontend/lib/form-validation";

interface MeasurementOption {
  MeasurementProfileId: number;
  GarmentType: string;
  ProfileLabel: string;
  Unit: string;
}

const MAX_ATTACHMENTS = 5;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "application/pdf"]);

const GARMENT_CATEGORIES: Array<{ value: string; en: string; hi: string }> = [
  { value: "Bridal Lehenga", en: "Bridal Lehenga", hi: "ब्राइडल लहंगा" },
  { value: "Saree & Blouse Set", en: "Saree & Custom Blouse", hi: "साड़ी और कस्टम ब्लाउज़" },
  { value: "Designer Gown", en: "Designer Gown", hi: "डिज़ाइनर गाउन" },
  { value: "Anarkali Suit", en: "Anarkali Suit", hi: "अनारकली सूट" },
  { value: "Salwar / Sharara Suit", en: "Salwar / Sharara Suit", hi: "सलवार / शरारा सूट" },
  { value: "Festive Kurti Set", en: "Festive Kurti Set", hi: "फ़ेस्टिव कुर्ती सेट" },
  { value: "Custom Trousseau", en: "Bespoke Trousseau Ensemble", hi: "कस्टम ट्रूसो एन्सेम्बल" },
];

export function DesignStudioClient({
  locale,
  initialAuthenticated,
  initialMeasurements,
}: {
  locale: Locale;
  initialAuthenticated?: boolean;
  initialMeasurements?: MeasurementOption[];
}) {
  const isHi = locale === "hi";
  const [authenticated, setAuthenticated] = useState<boolean | null>(
    initialAuthenticated !== undefined ? initialAuthenticated : null,
  );
  const [measurements, setMeasurements] = useState<MeasurementOption[]>(initialMeasurements ?? []);
  const budgetMinRef = useRef<HTMLInputElement>(null);
  const budgetMaxRef = useRef<HTMLInputElement>(null);
  const draftRestoredRef = useRef(false);

  const [garmentCategory, setGarmentCategory] = useState("Bridal Lehenga");
  const [outfitStyle, setOutfitStyle] = useState("");
  const [occasion, setOccasion] = useState("");
  const [preferredFabric, setPreferredFabric] = useState("");
  const [preferredColor, setPreferredColor] = useState("");
  const [embroideryPreference, setEmbroideryPreference] = useState("");
  const [embellishmentPreference, setEmbellishmentPreference] = useState("");
  const [measurementProfileId, setMeasurementProfileId] = useState<string>("");
  const [budgetMin, setBudgetMin] = useState("");
  const [budgetMax, setBudgetMax] = useState("");
  const [budgetError, setBudgetError] = useState<string | null>(null);
  const [eventDate, setEventDate] = useState("");
  const [specialInstructions, setSpecialInstructions] = useState("");
  const [attachmentKind, setAttachmentKind] = useState<"CUSTOMER_REFERENCE" | "CUSTOMER_SKETCH">(
    "CUSTOMER_REFERENCE",
  );
  const [files, setFiles] = useState<File[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [createdResult, setCreatedResult] = useState<{
    designRequestId: number;
    requestCode: string;
    uploadedCount: number;
    failedUploads: string[];
  } | null>(null);

  useEffect(() => {
    if (initialAuthenticated !== undefined) return;
    let active = true;
    async function load() {
      try {
        const meRes = await fetch("/api/v1/auth/me");
        const meJson = await meRes.json().catch(() => null);
        if (!active) return;
        const isAuth = Boolean(meJson?.data?.authenticated);
        setAuthenticated(isAuth);
        if (isAuth) {
          const mRes = await fetch("/api/v1/account/measurements");
          const mJson = await mRes.json().catch(() => null);
          if (active && mRes.ok && Array.isArray(mJson?.data)) {
            setMeasurements(mJson.data);
          }
        }
      } catch {
        if (active) setAuthenticated(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [initialAuthenticated]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const timer = window.setTimeout(() => {
      try {
        const saved = window.sessionStorage.getItem("boutique:studio-draft");
        if (!saved) return;
        const d = JSON.parse(saved) as Record<string, string>;
        if (d.garmentCategory) setGarmentCategory(d.garmentCategory);
        if (d.outfitStyle) setOutfitStyle(d.outfitStyle);
        if (d.occasion) setOccasion(d.occasion);
        if (d.preferredFabric) setPreferredFabric(d.preferredFabric);
        if (d.preferredColor) setPreferredColor(d.preferredColor);
        if (d.embroideryPreference) setEmbroideryPreference(d.embroideryPreference);
        if (d.embellishmentPreference) setEmbellishmentPreference(d.embellishmentPreference);
        if (d.budgetMin) setBudgetMin(d.budgetMin);
        if (d.budgetMax) setBudgetMax(d.budgetMax);
        if (d.eventDate) setEventDate(d.eventDate);
        if (d.specialInstructions) setSpecialInstructions(d.specialInstructions);
      } catch {
        // Ignore malformed session draft
      } finally {
        draftRestoredRef.current = true;
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || createdResult || !draftRestoredRef.current) return;
    try {
      window.sessionStorage.setItem(
        "boutique:studio-draft",
        JSON.stringify({
          garmentCategory,
          outfitStyle,
          occasion,
          preferredFabric,
          preferredColor,
          embroideryPreference,
          embellishmentPreference,
          budgetMin,
          budgetMax,
          eventDate,
          specialInstructions,
        }),
      );
    } catch {
      // Ignore sessionStorage quota issues
    }
  }, [
    createdResult,
    garmentCategory,
    outfitStyle,
    occasion,
    preferredFabric,
    preferredColor,
    embroideryPreference,
    embellishmentPreference,
    budgetMin,
    budgetMax,
    eventDate,
    specialInstructions,
  ]);

  function handleFileSelect(selected: FileList | null) {
    setFileError(null);
    if (!selected || selected.length === 0) return;

    const incoming = Array.from(selected);
    const valid: File[] = [...files];
    const rejected: string[] = [];

    for (const f of incoming) {
      const extOk = /\.(png|jpe?g|webp|pdf)$/i.test(f.name);
      if (!ALLOWED_MIME_TYPES.has(f.type) && !extOk) {
        rejected.push(
          isHi ? `${f.name} (असमर्थित फ़ाइल प्रकार)` : `${f.name} (unsupported file type)`,
        );
        continue;
      }
      if (f.size > MAX_FILE_BYTES) {
        rejected.push(isHi ? `${f.name} (10MB से बड़ी)` : `${f.name} (exceeds 10MB limit)`);
        continue;
      }
      if (valid.length >= MAX_ATTACHMENTS) {
        rejected.push(
          isHi
            ? `${f.name} (अधिकतम ${MAX_ATTACHMENTS} फ़ाइलें)`
            : `${f.name} (max ${MAX_ATTACHMENTS} files reached)`,
        );
        continue;
      }
      if (!valid.some((existing) => existing.name === f.name && existing.size === f.size)) {
        valid.push(f);
      }
    }

    setFiles(valid);
    if (rejected.length > 0) {
      setFileError(
        isHi
          ? `छोड़ी गई फ़ाइलें: ${rejected.join(", ")}`
          : `Some files were skipped: ${rejected.join(", ")}`,
      );
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);

    const minLive = budgetMinRef.current?.value ?? budgetMin;
    const maxLive = budgetMaxRef.current?.value ?? budgetMax;
    const bErr = validateBudgetRange(minLive, maxLive, locale);
    setBudgetError(bErr);
    if (bErr) {
      setErrorMsg(bErr);
      return;
    }

    setBusy(true);
    try {
      const payload = {
        garmentCategory,
        outfitStyle: outfitStyle.trim() || null,
        occasion: occasion.trim() || null,
        preferredFabric: preferredFabric.trim() || null,
        preferredColor: preferredColor.trim() || null,
        embroideryPreference: embroideryPreference.trim() || null,
        embellishmentPreference: embellishmentPreference.trim() || null,
        measurementProfileId: measurementProfileId ? Number(measurementProfileId) : null,
        budgetMin: budgetMin.trim() ? Number(budgetMin) : null,
        budgetMax: budgetMax.trim() ? Number(budgetMax) : null,
        eventDate: eventDate || null,
        specialInstructions: specialInstructions.trim() || null,
      };

      const res = await fetch("/api/v1/design-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.status === 401) {
        setAuthenticated(false);
        setErrorMsg(
          isHi
            ? "सबमिट करने के लिए कृपया OTP लॉगिन करें।"
            : "Please sign in with Mobile/Email OTP to submit your custom request.",
        );
        return;
      }
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setErrorMsg(
          data?.error?.message ??
            (isHi ? "डिज़ाइन अनुरोध सहेजा नहीं जा सका।" : "Failed to create design request."),
        );
        return;
      }

      const dr = data.data as { designRequestId: number; requestCode: string };
      let uploadedCount = 0;
      const failedUploads: string[] = [];

      for (const file of files.slice(0, MAX_ATTACHMENTS)) {
        const fd = new FormData();
        fd.append("file", file);
        fd.append("kind", attachmentKind);
        try {
          const upRes = await fetch(`/api/v1/design-requests/${dr.designRequestId}/attachments`, {
            method: "POST",
            body: fd,
          });
          if (upRes.ok) {
            uploadedCount += 1;
          } else {
            const upJson = await upRes.json().catch(() => null);
            failedUploads.push(
              `${file.name}${upJson?.error?.message ? ` (${upJson.error.message})` : ""}`,
            );
          }
        } catch {
          failedUploads.push(file.name);
        }
      }

      try {
        window.sessionStorage.removeItem("boutique:studio-draft");
      } catch {
        // Ignore storage error
      }
      setCreatedResult({
        designRequestId: dr.designRequestId,
        requestCode: dr.requestCode,
        uploadedCount,
        failedUploads,
      });
      setFiles([]);
      setFileError(null);
    } catch {
      setErrorMsg(
        isHi
          ? "नेटवर्क त्रुटि: अनुरोध सबमिट नहीं हो सका। कृपया पुनः प्रयास करें।"
          : "Network error while submitting request. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (createdResult) {
    return (
      <div className="border border-[#B89A62] bg-white p-8">
        <div className="flex items-center gap-3 text-[#651E35]">
          <CheckCircle2 className="h-6 w-6" />
          <h2 className="font-serif text-3xl font-semibold">
            {isHi ? "अनुरोध प्राप्त हुआ" : "Custom Design Request Received"}
          </h2>
        </div>
        <p className="mt-4 text-sm text-[#292525]/80">
          {isHi ? "अनुरोध कोड:" : "Request Code:"}{" "}
          <strong className="font-mono text-[#651E35]">{createdResult.requestCode}</strong> ·{" "}
          {createdResult.uploadedCount}{" "}
          {isHi ? "निजी संदर्भ फ़ाइल अपलोड की गईं" : "private reference attachment(s) secured"}
        </p>
        {createdResult.failedUploads.length > 0 && (
          <p
            role="alert"
            className="mt-3 border border-[#651E35]/40 bg-[#651E35]/10 p-3 text-xs text-[#651E35]"
          >
            {isHi
              ? `निम्न फ़ाइलें अपलोड नहीं हो सकीं (आप इन्हें अपने खाते से दोबारा जोड़ सकती हैं): ${createdResult.failedUploads.join(", ")}`
              : `Some files could not be uploaded (you can inspect or re-attach from My Account): ${createdResult.failedUploads.join(", ")}`}
          </p>
        )}
        <p className="mt-2 text-sm text-[#292525]/75">
          {isHi
            ? "हमारी डिज़ाइनर टीम आपके विवरण की समीक्षा कर आइटम-वार कोटेशन तैयार करेगी। कोटेशन स्वीकृति के बाद ही 15% अग्रिम लागू होगा।"
            : "Our lead designer will review your brief and prepare an itemized quotation. No advance is charged until you inspect and approve the quotation."}
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link
            href={`/${locale}/account?tab=studio`}
            className="inline-flex min-h-11 items-center bg-[#651E35] px-5 text-xs font-medium text-white uppercase"
          >
            {isHi ? "मेरे खाते में ट्रैक करें" : "Track in My Account"}
          </Link>
          <button
            type="button"
            onClick={() => setCreatedResult(null)}
            className="inline-flex min-h-11 items-center border border-[#B89A62] px-5 text-xs font-medium text-[#292525] uppercase"
          >
            {isHi ? "एक और अनुरोध भेजें" : "Submit Another Request"}
          </button>
        </div>
      </div>
    );
  }

  const filledSteps =
    (garmentCategory ? 1 : 0) +
    (preferredFabric.trim() || preferredColor.trim() || embroideryPreference.trim() ? 1 : 0) +
    (measurementProfileId || budgetMin.trim() || specialInstructions.trim() || files.length > 0
      ? 1
      : 0);

  return (
    <div className="space-y-6">
      {authenticated === false && (
        <div className="flex flex-wrap items-center justify-between gap-4 border border-[#651E35]/35 bg-[#F2E9DC]/75 p-5">
          <div className="flex items-start gap-3">
            <Lock className="mt-0.5 h-5 w-5 text-[#651E35]" />
            <p className="text-sm text-[#292525]">
              {isHi
                ? "निजी स्केच अपलोड करने और कोटेशन प्राप्त करने के लिए कृपया OTP लॉगिन करें।"
                : "Sign in with Mobile/Email OTP before submitting your brief so your private inspiration files and quotations stay linked to your account."}
            </p>
          </div>
          <Link
            href={`/${locale}/auth/login?next=${encodeURIComponent(`/${locale}/custom-design-studio`)}`}
            className="inline-flex min-h-11 items-center bg-[#651E35] px-5 text-xs font-medium text-white uppercase hover:bg-[#4e1628]"
          >
            {isHi ? "OTP लॉगिन / साइन अप" : "Sign In / Register"}
          </Link>
        </div>
      )}

      <form
        noValidate
        onSubmit={handleSubmit}
        className="space-y-6 border border-[#B89A62]/35 bg-white p-5 shadow-[0_2px_14px_rgba(41,37,37,0.03)] sm:p-8"
      >
        <div className="grid grid-cols-3 gap-2 border-b border-[#F2E9DC] pb-4 text-[11px] font-medium sm:text-xs">
          <div className="border-t-2 border-[#651E35] pt-2 text-[#651E35]">
            01 · {isHi ? "परिधान व अवसर" : "Silhouette & Event"}
          </div>
          <div
            className={`border-t-2 pt-2 ${
              preferredFabric.trim() || preferredColor.trim() || embroideryPreference.trim()
                ? "border-[#651E35] text-[#651E35]"
                : "border-[#B89A62]/40 text-[#292525]/70"
            }`}
          >
            02 · {isHi ? "कपड़ा व कारीगरी" : "Textile & Craft"}
          </div>
          <div
            className={`border-t-2 pt-2 ${
              filledSteps >= 3
                ? "border-[#651E35] text-[#651E35]"
                : "border-[#B89A62]/40 text-[#292525]/70"
            }`}
          >
            03 · {isHi ? "माप, बजट व संदर्भ" : "Fit, Budget & Media"}
          </div>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <label htmlFor="dr-cat" className="block text-xs font-medium uppercase">
              {isHi ? "परिधान श्रेणी *" : "Garment Category *"}
            </label>
            <select
              id="dr-cat"
              value={garmentCategory}
              onChange={(e) => setGarmentCategory(e.target.value)}
              className="mt-1.5 h-11 w-full border border-[#B89A62]/50 bg-white px-3 text-sm"
            >
              {GARMENT_CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {isHi ? c.hi : c.en}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="dr-style" className="block text-xs font-medium uppercase">
              {isHi ? "आउटफिट स्टाइल" : "Silhouette / Style"}
            </label>
            <input
              id="dr-style"
              value={outfitStyle}
              onChange={(e) => setOutfitStyle(e.target.value)}
              placeholder={
                isHi
                  ? "उदा., 16-कली डबल दुपट्टा, कॉर्सेट चोली"
                  : "e.g., 16-kali double dupatta, corset bodice"
              }
              maxLength={100}
              className="mt-1.5 h-11 w-full border border-[#B89A62]/50 px-3 text-sm"
            />
          </div>

          <div>
            <label htmlFor="dr-occasion" className="block text-xs font-medium uppercase">
              {isHi ? "अवसर" : "Occasion"}
            </label>
            <input
              id="dr-occasion"
              value={occasion}
              onChange={(e) => setOccasion(e.target.value)}
              placeholder={
                isHi
                  ? "उदा., शादी फेरे, संगीत, रिसेप्शन, त्योहार"
                  : "Bridal Pheras, Sangeet, Reception, Festive"
              }
              maxLength={100}
              className="mt-1.5 h-11 w-full border border-[#B89A62]/50 px-3 text-sm"
            />
          </div>

          <div>
            <label htmlFor="dr-event-date" className="block text-xs font-medium uppercase">
              {isHi ? "कार्यक्रम तिथि" : "Event / Occasion Date"}
            </label>
            <input
              id="dr-event-date"
              type="date"
              min={new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })}
              value={eventDate}
              onChange={(e) => setEventDate(e.target.value)}
              className="mt-1.5 h-11 w-full border border-[#B89A62]/50 px-3 text-sm"
            />
          </div>

          <div>
            <label htmlFor="dr-fabric" className="block text-xs font-medium uppercase">
              {isHi ? "पसंदीदा कपड़ा" : "Preferred Fabric"}
            </label>
            <input
              id="dr-fabric"
              value={preferredFabric}
              onChange={(e) => setPreferredFabric(e.target.value)}
              placeholder={
                isHi
                  ? "रॉ सिल्क, बनारसी ब्रोकेड, वेलवेट, ऑर्गैंज़ा"
                  : "Raw silk, Banarasi brocade, velvet, organza"
              }
              maxLength={150}
              className="mt-1.5 h-11 w-full border border-[#B89A62]/50 px-3 text-sm"
            />
          </div>

          <div>
            <label htmlFor="dr-color" className="block text-xs font-medium uppercase">
              {isHi ? "पसंदीदा रंग" : "Colour Palette"}
            </label>
            <input
              id="dr-color"
              value={preferredColor}
              onChange={(e) => setPreferredColor(e.target.value)}
              placeholder={
                isHi ? "गहरा बरगंडी, एंटीक गोल्ड, आइवरी" : "Deep burgundy, antique gold, ivory"
              }
              maxLength={100}
              className="mt-1.5 h-11 w-full border border-[#B89A62]/50 px-3 text-sm"
            />
          </div>

          <div>
            <label htmlFor="dr-emb" className="block text-xs font-medium uppercase">
              {isHi ? "कढ़ाई की पसंद" : "Embroidery Preference"}
            </label>
            <input
              id="dr-emb"
              value={embroideryPreference}
              onChange={(e) => setEmbroideryPreference(e.target.value)}
              placeholder={
                isHi ? "ज़रदोज़ी, दबका, रेशम, गोटा पट्टी" : "Zardozi, dabka, resham, gota patti"
              }
              maxLength={200}
              className="mt-1.5 h-11 w-full border border-[#B89A62]/50 px-3 text-sm"
            />
          </div>

          <div>
            <label htmlFor="dr-embb" className="block text-xs font-medium uppercase">
              {isHi ? "सजावट विवरण" : "Embellishment Details"}
            </label>
            <input
              id="dr-embb"
              value={embellishmentPreference}
              onChange={(e) => setEmbellishmentPreference(e.target.value)}
              placeholder={
                isHi
                  ? "मोती, एंटीक सीक्विन, हैंडवोवन बॉर्डर"
                  : "Pearls, antique sequins, handwoven borders"
              }
              maxLength={200}
              className="mt-1.5 h-11 w-full border border-[#B89A62]/50 px-3 text-sm"
            />
          </div>

          <div>
            <label htmlFor="dr-bmin" className="block text-xs font-medium uppercase">
              {isHi ? "न्यूनतम बजट (INR)" : "Target Budget Min (INR)"}
            </label>
            <input
              ref={budgetMinRef}
              id="dr-bmin"
              type="number"
              min={0}
              max={MAX_STUDIO_BUDGET_INR}
              value={budgetMin}
              aria-invalid={Boolean(budgetError)}
              aria-describedby={budgetError ? "dr-budget-err" : undefined}
              onBlur={(e) =>
                setBudgetError(
                  validateBudgetRange(
                    e.currentTarget.value,
                    budgetMaxRef.current?.value ?? budgetMax,
                    locale,
                  ),
                )
              }
              onChange={(e) => {
                const nextMin = e.target.value;
                setBudgetMin(nextMin);
                if (budgetError) {
                  setBudgetError(
                    validateBudgetRange(nextMin, budgetMaxRef.current?.value ?? budgetMax, locale),
                  );
                }
              }}
              placeholder={isHi ? "उदा., 25000" : "e.g., 25000"}
              className={`mt-1.5 h-11 w-full border px-3 text-sm ${inputBorderClass(
                Boolean(budgetError),
              )}`}
            />
          </div>

          <div>
            <label htmlFor="dr-bmax" className="block text-xs font-medium uppercase">
              {isHi ? "अधिकतम बजट (INR)" : "Target Budget Max (INR)"}
            </label>
            <input
              ref={budgetMaxRef}
              id="dr-bmax"
              type="number"
              min={0}
              max={MAX_STUDIO_BUDGET_INR}
              value={budgetMax}
              aria-invalid={Boolean(budgetError)}
              aria-describedby={budgetError ? "dr-budget-err" : undefined}
              onBlur={(e) =>
                setBudgetError(
                  validateBudgetRange(
                    budgetMinRef.current?.value ?? budgetMin,
                    e.currentTarget.value,
                    locale,
                  ),
                )
              }
              onChange={(e) => {
                const nextMax = e.target.value;
                setBudgetMax(nextMax);
                if (budgetError) {
                  setBudgetError(
                    validateBudgetRange(budgetMinRef.current?.value ?? budgetMin, nextMax, locale),
                  );
                }
              }}
              placeholder={isHi ? "उदा., 85000" : "e.g., 85000"}
              className={`mt-1.5 h-11 w-full border px-3 text-sm ${inputBorderClass(
                Boolean(budgetError),
              )}`}
            />
          </div>
        </div>

        {budgetError && (
          <p id="dr-budget-err" role="alert" className="text-xs font-medium text-red-700">
            {budgetError}
          </p>
        )}

        {measurements.length > 0 && (
          <div>
            <label htmlFor="dr-meas" className="block text-xs font-medium uppercase">
              {isHi ? "सहेजी गई माप प्रोफ़ाइल संलग्न करें" : "Attach Saved Measurement Profile"}
            </label>
            <select
              id="dr-meas"
              value={measurementProfileId}
              onChange={(e) => setMeasurementProfileId(e.target.value)}
              className="mt-1.5 h-11 w-full border border-[#B89A62]/50 bg-white px-3 text-sm"
            >
              <option value="">
                {isHi ? "बाद में जोड़ें / स्टूडियो माप" : "Measure at Studio Consultation"}
              </option>
              {measurements.map((mp) => (
                <option key={mp.MeasurementProfileId} value={mp.MeasurementProfileId}>
                  {mp.ProfileLabel} ({mp.GarmentType},{" "}
                  {mp.Unit === "INCH" ? (isHi ? "इंच" : "in") : isHi ? "सेमी" : "cm"})
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label htmlFor="dr-notes" className="block text-xs font-medium uppercase">
            {isHi ? "विशेष निर्देश" : "Detailed Notes & Design Instructions"}
          </label>
          <textarea
            id="dr-notes"
            rows={4}
            maxLength={2000}
            value={specialInstructions}
            onChange={(e) => setSpecialInstructions(e.target.value)}
            placeholder={
              isHi
                ? "गले, आस्तीन, कैन-कैन वॉल्यूम या किसी भी व्यक्तिगत विवरण के बारे में बताएं..."
                : "Describe neckline, sleeve coverage, blouse padding, can-can volume, or motif inspirations..."
            }
            className="mt-1.5 w-full border border-[#B89A62]/50 p-3 text-sm"
          />
        </div>

        <div className="space-y-3 border border-dashed border-[#B89A62] bg-[#FAF7F0] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="dr-files"
              className="flex items-center gap-2 text-xs font-semibold uppercase text-[#651E35]"
            >
              <Upload className="h-4 w-4" />
              <span>
                {isHi
                  ? "निजी संदर्भ चित्र / स्केच अपलोड करें (PNG, JPG, WEBP, PDF · अधिकतम 10MB, 5 फ़ाइलें)"
                  : "Private Reference Images / Sketches (PNG, JPG, WEBP, PDF · max 10MB, up to 5 files)"}
              </span>
            </label>
            <select
              aria-label={isHi ? "अटैचमेंट प्रकार" : "Attachment kind"}
              value={attachmentKind}
              onChange={(e) =>
                setAttachmentKind(e.target.value as "CUSTOMER_REFERENCE" | "CUSTOMER_SKETCH")
              }
              className="min-h-11 border border-[#B89A62]/50 bg-white px-3 text-xs"
            >
              <option value="CUSTOMER_REFERENCE">
                {isHi ? "प्रेरणा संदर्भ छवि" : "Inspiration Reference"}
              </option>
              <option value="CUSTOMER_SKETCH">
                {isHi ? "हैंड स्केच / सिल्हूट" : "Hand Sketch / Silhouette"}
              </option>
            </select>
          </div>
          <input
            id="dr-files"
            type="file"
            multiple
            accept=".png,.jpg,.jpeg,.webp,.pdf"
            onChange={(e) => {
              handleFileSelect(e.target.files);
              e.target.value = "";
            }}
            className="block w-full py-2 text-xs text-[#292525]"
          />
          {fileError && (
            <p role="alert" className="text-xs text-[#651E35]">
              {fileError}
            </p>
          )}
          {files.length > 0 && (
            <ul className="flex flex-wrap gap-2">
              {files.map((f, idx) => (
                <li
                  key={`${f.name}-${idx}`}
                  className="inline-flex min-h-11 items-center gap-2 border border-[#B89A62]/40 bg-white px-3 text-xs text-[#292525]"
                >
                  <span className="max-w-[180px] truncate">{f.name}</span>
                  <button
                    type="button"
                    aria-label={isHi ? `${f.name} हटाएं` : `Remove ${f.name}`}
                    onClick={() => {
                      setFiles((prev) => prev.filter((_, i) => i !== idx));
                      setFileError(null);
                    }}
                    className="inline-flex h-8 w-8 items-center justify-center text-[#651E35] hover:bg-[#F2E9DC]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {errorMsg && (
          <p
            role="alert"
            className="border border-[#651E35] bg-[#651E35]/10 p-3 text-xs text-[#651E35]"
          >
            {errorMsg}
          </p>
        )}

        <button
          type="submit"
          disabled={busy}
          className="inline-flex min-h-12 items-center bg-[#651E35] px-8 text-xs font-medium tracking-wider text-white uppercase hover:bg-[#4e1628] disabled:opacity-50"
        >
          {busy
            ? "..."
            : locale === "hi"
              ? "कस्टम डिज़ाइन अनुरोध भेजें"
              : "Submit Custom Design Request"}
        </button>
      </form>
    </div>
  );
}
