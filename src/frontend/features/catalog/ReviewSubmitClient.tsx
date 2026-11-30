"use client";

import { useState } from "react";
import Link from "next/link";
import type { Locale } from "@/frontend/lib/i18n";
import { inputBorderClass, validateLengthRange } from "@/frontend/lib/form-validation";

export function ReviewSubmitClient({ locale }: { locale: Locale }) {
  const [rating, setRating] = useState(5);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string | null>>({});
  const [status, setStatus] = useState<{ type: "ok" | "err" | "auth"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  function touchAndSet(field: string, err: string | null, force = false) {
    if (force) {
      setTouched((prev) => ({ ...prev, [field]: true }));
      setFieldErrors((prev) => ({ ...prev, [field]: err }));
    } else if (touched[field]) {
      setFieldErrors((prev) => ({ ...prev, [field]: err }));
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const titleErr = validateLengthRange(title, 3, 150, locale, "Headline", "शीर्षक");
    const bodyErr = validateLengthRange(body, 10, 1500, locale, "Review details", "समीक्षा विवरण");
    touchAndSet("title", titleErr, true);
    touchAndSet("body", bodyErr, true);
    if (titleErr || bodyErr) return;

    setBusy(true);
    setStatus(null);
    try {
      const res = await fetch("/api/v1/reviews", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rating, title: title.trim(), body: body.trim() }),
      });
      if (res.status === 401) {
        setStatus({
          type: "auth",
          text:
            locale === "hi"
              ? "समीक्षा सबमिट करने के लिए कृपया OTP से लॉगिन करें।"
              : "Please sign in with your Mobile or Email OTP to submit a review.",
        });
        return;
      }
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setStatus({
          type: "err",
          text:
            data.error?.message ??
            (locale === "hi" ? "समीक्षा सबमिट नहीं हो सकी।" : "Could not submit review."),
        });
        return;
      }
      setTitle("");
      setBody("");
      setTouched({});
      setFieldErrors({});
      setStatus({
        type: "ok",
        text:
          locale === "hi"
            ? "धन्यवाद! आपकी समीक्षा मॉडरेशन अनुमोदन के लिए भेज दी गई है।"
            : "Thank you. Your review has been submitted and awaits boutique moderation.",
      });
    } catch {
      setStatus({
        type: "err",
        text:
          locale === "hi"
            ? "नेटवर्क त्रुटि। कृपया पुनः प्रयास करें।"
            : "Network error. Please retry.",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      className="space-y-4 border border-[#B89A62]/35 bg-white p-6"
    >
      <h2 className="font-serif text-2xl font-medium text-[#292525]">
        {locale === "hi" ? "अपना अनुभव साझा करें" : "Share Your Studio Experience"}
      </h2>
      <div>
        <label htmlFor="rev-rating" className="block text-xs font-medium uppercase">
          {locale === "hi" ? "रेटिंग" : "Rating"}
        </label>
        <select
          id="rev-rating"
          value={rating}
          onChange={(e) => setRating(Number(e.target.value))}
          className="mt-1 h-11 w-full border border-[#B89A62]/50 bg-white px-3 text-sm"
        >
          {[5, 4, 3, 2, 1].map((n) => (
            <option key={n} value={n}>
              {"★".repeat(n)} ({n}/5)
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="rev-title" className="block text-xs font-medium uppercase">
          {locale === "hi" ? "शीर्षक *" : "Headline *"}
        </label>
        <input
          id="rev-title"
          maxLength={150}
          value={title}
          aria-invalid={Boolean(fieldErrors.title)}
          aria-describedby={fieldErrors.title ? "rev-title-err" : undefined}
          onBlur={() =>
            touchAndSet(
              "title",
              validateLengthRange(title, 3, 150, locale, "Headline", "शीर्षक"),
              true,
            )
          }
          onChange={(e) => {
            const v = e.target.value;
            setTitle(v);
            touchAndSet("title", validateLengthRange(v, 3, 150, locale, "Headline", "शीर्षक"));
          }}
          className={`mt-1 h-11 w-full border px-3 text-sm ${inputBorderClass(Boolean(fieldErrors.title))}`}
        />
        {fieldErrors.title && (
          <p id="rev-title-err" role="alert" className="mt-1 text-xs font-medium text-red-700">
            {fieldErrors.title}
          </p>
        )}
      </div>
      <div>
        <label htmlFor="rev-body" className="block text-xs font-medium uppercase">
          {locale === "hi" ? "विवरण *" : "Review *"}
        </label>
        <textarea
          id="rev-body"
          maxLength={1500}
          rows={4}
          value={body}
          aria-invalid={Boolean(fieldErrors.body)}
          aria-describedby={fieldErrors.body ? "rev-body-err" : undefined}
          onBlur={() =>
            touchAndSet(
              "body",
              validateLengthRange(body, 10, 1500, locale, "Review details", "समीक्षा विवरण"),
              true,
            )
          }
          onChange={(e) => {
            const v = e.target.value;
            setBody(v);
            touchAndSet(
              "body",
              validateLengthRange(v, 10, 1500, locale, "Review details", "समीक्षा विवरण"),
            );
          }}
          className={`mt-1 w-full border p-3 text-sm ${inputBorderClass(Boolean(fieldErrors.body))}`}
        />
        {fieldErrors.body && (
          <p id="rev-body-err" role="alert" className="mt-1 text-xs font-medium text-red-700">
            {fieldErrors.body}
          </p>
        )}
      </div>
      <button
        type="submit"
        disabled={busy}
        className="inline-flex min-h-11 items-center bg-[#651E35] px-6 text-xs font-medium text-white uppercase disabled:opacity-50"
      >
        {busy ? "..." : locale === "hi" ? "समीक्षा भेजें" : "Submit Review"}
      </button>
      {status && (
        <div
          role={status.type === "err" ? "alert" : "status"}
          className={`border p-3 text-xs ${
            status.type === "err"
              ? "border-red-700 bg-red-50 text-red-800"
              : "border-[#B89A62]/40 bg-[#F2E9DC] text-[#292525]"
          }`}
        >
          <p>{status.text}</p>
          {status.type === "auth" && (
            <Link
              href={`/${locale}/auth/login?next=${encodeURIComponent(`/${locale}/reviews`)}`}
              className="mt-1 inline-flex min-h-10 items-center font-semibold text-[#651E35] underline"
            >
              {locale === "hi" ? "लॉगिन पेज →" : "Sign In via OTP →"}
            </Link>
          )}
        </div>
      )}
    </form>
  );
}
