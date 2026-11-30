"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Phone, Mail, ShieldCheck } from "lucide-react";
import type { Locale } from "@/frontend/lib/i18n";
import {
  COUNTRY_DIAL_CODES,
  inputBorderClass,
  validateEmailField,
  validateFullNameField,
  validateOtpCodeField,
  validatePhoneField,
} from "@/frontend/lib/form-validation";

export function CustomerOtpAuthClient({ locale, nextPath }: { locale: Locale; nextPath: string }) {
  const router = useRouter();
  const [channel, setChannel] = useState<"MOBILE" | "EMAIL">("MOBILE");
  const [countryCode, setCountryCode] = useState("+91");
  const [mode, setMode] = useState<"LOGIN_OTP" | "REGISTER_OTP">("LOGIN_OTP");
  const [identifier, setIdentifier] = useState("");
  const [step, setStep] = useState<"REQUEST" | "VERIFY">("REQUEST");
  const [code, setCode] = useState("");
  const [fullName, setFullName] = useState("");
  const [extraEmail, setExtraEmail] = useState("");
  const [consentAccepted, setConsentAccepted] = useState(false);

  const [fieldErrors, setFieldErrors] = useState<Record<string, string | null>>({});
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [resendCooldown, setResendCooldown] = useState(0);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const id = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [resendCooldown]);

  function getIdentifierError(val: string, ch = channel, cc = countryCode): string | null {
    if (ch === "EMAIL") {
      return validateEmailField(val, locale, true);
    }
    return validatePhoneField(val, cc, locale, true).error;
  }

  function getNormalizedIdentifier(): string {
    if (channel === "EMAIL") {
      return identifier.trim().toLowerCase();
    }
    return validatePhoneField(identifier, countryCode, locale, true).normalized;
  }

  function touchAndValidate(field: string, err: string | null, forceShow = false) {
    if (forceShow) {
      setTouched((prev) => ({ ...prev, [field]: true }));
      setFieldErrors((prev) => ({ ...prev, [field]: err }));
    } else if (touched[field]) {
      setFieldErrors((prev) => ({ ...prev, [field]: err }));
    }
  }

  function resetVerificationFlow(nextMode?: "LOGIN_OTP" | "REGISTER_OTP") {
    if (nextMode) setMode(nextMode);
    setStep("REQUEST");
    setCode("");
    setErrorMsg(null);
    setInfoMsg(null);
    setFieldErrors((prev) => ({ ...prev, code: null, fullName: null, consent: null }));
    setTouched((prev) => ({ ...prev, code: false, fullName: false, consent: false }));
  }

  async function requestOtpChallengeApi(purposeOverride?: "LOGIN_OTP" | "REGISTER_OTP") {
    const idErr = getIdentifierError(identifier);
    touchAndValidate("identifier", idErr, true);
    if (idErr) return false;

    const targetIdentifier = getNormalizedIdentifier();
    const res = await fetch("/api/v1/auth/otp/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        channel,
        identifier: targetIdentifier,
        purpose: purposeOverride ?? mode,
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      setErrorMsg(
        data.error?.message ??
          (locale === "hi"
            ? "सत्यापन कोड नहीं भेजा जा सका।"
            : "Could not issue verification challenge."),
      );
      return false;
    }
    setInfoMsg(
      data.data.deliveryMode === "DEV_CONSOLE"
        ? locale === "hi"
          ? "डेवलपमेंट सत्यापन कोड सर्वर लॉग में जारी किया गया है।"
          : "Development verification code logged to server terminal."
        : data.data.deliveryMode === "UNCONFIGURED"
          ? locale === "hi"
            ? "चुनौती तैयार है, लेकिन बाहरी SMS/ईमेल प्रदाता अभी कॉन्फ़िगर नहीं है।"
            : "Challenge created, but external OTP SMS/Email delivery is not configured in this environment."
          : data.data.message,
    );
    setResendCooldown(Number(data.data.cooldownSeconds || 60));
    setStep("VERIFY");
    return true;
  }

  async function handleRequestOtp(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      await requestOtpChallengeApi();
    } catch {
      setErrorMsg(
        locale === "hi"
          ? "नेटवर्क त्रुटि। कृपया पुनः प्रयास करें।"
          : "Network error. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyOtp(e: React.FormEvent) {
    e.preventDefault();
    const codeErr = validateOtpCodeField(code, locale);
    const nameErr = mode === "REGISTER_OTP" ? validateFullNameField(fullName, locale, true) : null;
    const emailErr =
      mode === "REGISTER_OTP" && channel === "MOBILE"
        ? validateEmailField(extraEmail, locale, false)
        : null;
    const consentErr =
      mode === "REGISTER_OTP" && !consentAccepted
        ? locale === "hi"
          ? "कृपया गोपनीयता नीति एवं डेटा सहमति स्वीकार करें।"
          : "Please accept the Privacy Policy and DPDP consent to register."
        : null;

    touchAndValidate("code", codeErr, true);
    if (mode === "REGISTER_OTP") {
      touchAndValidate("fullName", nameErr, true);
      touchAndValidate("extraEmail", emailErr, true);
      touchAndValidate("consent", consentErr, true);
    }
    if (codeErr || nameErr || emailErr || consentErr) return;

    setBusy(true);
    setErrorMsg(null);
    try {
      const targetIdentifier = getNormalizedIdentifier();
      const res = await fetch("/api/v1/auth/otp/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channel,
          identifier: targetIdentifier,
          purpose: mode,
          code: code.trim(),
          fullName: mode === "REGISTER_OTP" ? fullName.trim() : undefined,
          email: mode === "REGISTER_OTP" && extraEmail.trim() ? extraEmail.trim() : undefined,
          consentAccepted: mode === "REGISTER_OTP" ? consentAccepted : undefined,
          preferredLocale: locale,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        if (data.error?.code === "CONSENT_REQUIRED") {
          setMode("REGISTER_OTP");
          setStep("REQUEST");
          setCode("");
          setInfoMsg(
            locale === "hi"
              ? "यह नंबर या ईमेल अभी पंजीकृत नहीं है। कृपया नया पंजीकरण OTP भेजकर अपना नाम और सहमति जोड़ें।"
              : "This number or email is not registered yet. Switched to registration—please request a registration OTP and complete your details.",
          );
          setErrorMsg(null);
          return;
        }
        setErrorMsg(
          data.error?.message ??
            (locale === "hi" ? "अमान्य सत्यापन कोड।" : "Invalid OTP verification."),
        );
        return;
      }
      const safeNext = nextPath.startsWith(`/${locale}`) ? nextPath : `/${locale}/account`;
      router.push(safeNext);
      router.refresh();
    } catch {
      setErrorMsg(
        locale === "hi"
          ? "नेटवर्क त्रुटि। कृपया पुनः प्रयास करें।"
          : "Network error. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-lg border border-[#B89A62]/40 bg-white p-6 sm:p-9">
      <div className="flex border-b border-[#F2E9DC] pb-4 text-xs font-medium uppercase">
        <button
          type="button"
          onClick={() => {
            if (mode !== "LOGIN_OTP") resetVerificationFlow("LOGIN_OTP");
          }}
          className={`min-h-11 flex-1 pb-2 ${
            mode === "LOGIN_OTP"
              ? "border-b-2 border-[#651E35] text-[#651E35]"
              : "text-[#292525]/70"
          }`}
        >
          {locale === "hi" ? "साइन इन (मौजूदा ग्राहक)" : "Sign In"}
        </button>
        <button
          type="button"
          onClick={() => {
            if (mode !== "REGISTER_OTP") resetVerificationFlow("REGISTER_OTP");
          }}
          className={`min-h-11 flex-1 pb-2 ${
            mode === "REGISTER_OTP"
              ? "border-b-2 border-[#651E35] text-[#651E35]"
              : "text-[#292525]/70"
          }`}
        >
          {locale === "hi" ? "नया खाता बनाएँ" : "New Client Registration"}
        </button>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => {
            setChannel("MOBILE");
            setIdentifier("");
            setFieldErrors({});
            setTouched({});
            resetVerificationFlow();
          }}
          className={`flex min-h-11 items-center justify-center gap-2 border text-xs font-medium ${
            channel === "MOBILE"
              ? "border-[#651E35] bg-[#651E35] text-white"
              : "border-[#B89A62]/50 bg-[#FAF7F0] text-[#292525]"
          }`}
        >
          <Phone className="h-4 w-4" />
          <span>{locale === "hi" ? "मोबाइल OTP" : "Mobile OTP"}</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setChannel("EMAIL");
            setIdentifier("");
            setFieldErrors({});
            setTouched({});
            resetVerificationFlow();
          }}
          className={`flex min-h-11 items-center justify-center gap-2 border text-xs font-medium ${
            channel === "EMAIL"
              ? "border-[#651E35] bg-[#651E35] text-white"
              : "border-[#B89A62]/50 bg-[#FAF7F0] text-[#292525]"
          }`}
        >
          <Mail className="h-4 w-4" />
          <span>{locale === "hi" ? "ईमेल OTP" : "Email OTP"}</span>
        </button>
      </div>

      {step === "REQUEST" ? (
        <form onSubmit={handleRequestOtp} noValidate className="mt-6 space-y-4">
          {infoMsg && (
            <div className="border border-[#B89A62]/50 bg-[#F2E9DC] p-3 text-xs text-[#292525]">
              {infoMsg}
            </div>
          )}

          <div>
            <label htmlFor="auth-id" className="block text-xs font-medium uppercase">
              {channel === "MOBILE"
                ? locale === "hi"
                  ? "मोबाइल नंबर *"
                  : "Mobile Number *"
                : locale === "hi"
                  ? "ईमेल पता *"
                  : "Email Address *"}
            </label>
            <div className="mt-1.5 flex gap-2">
              {channel === "MOBILE" && (
                <select
                  aria-label={locale === "hi" ? "देश कोड" : "Country dial code"}
                  value={countryCode}
                  onChange={(e) => {
                    const nextCc = e.target.value;
                    setCountryCode(nextCc);
                    touchAndValidate("identifier", getIdentifierError(identifier, channel, nextCc));
                  }}
                  className="h-11 shrink-0 border border-[#B89A62]/50 bg-white px-2 text-xs font-medium text-[#292525]"
                >
                  {COUNTRY_DIAL_CODES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.label}
                    </option>
                  ))}
                </select>
              )}
              <input
                id="auth-id"
                type={channel === "EMAIL" ? "email" : "tel"}
                inputMode={channel === "EMAIL" ? "email" : "tel"}
                autoComplete={channel === "EMAIL" ? "email" : "tel"}
                value={identifier}
                aria-invalid={Boolean(fieldErrors.identifier)}
                aria-describedby={fieldErrors.identifier ? "auth-id-err" : undefined}
                onBlur={(e) =>
                  touchAndValidate("identifier", getIdentifierError(e.currentTarget.value), true)
                }
                onChange={(e) => {
                  const val = e.target.value;
                  setIdentifier(val);
                  touchAndValidate("identifier", getIdentifierError(val));
                }}
                placeholder={
                  channel === "MOBILE"
                    ? countryCode === "+91"
                      ? "9876543210"
                      : "+14155550100"
                    : "client@example.com"
                }
                className={`h-11 min-w-0 flex-1 border px-3 text-sm ${inputBorderClass(Boolean(fieldErrors.identifier))}`}
              />
            </div>
            {fieldErrors.identifier && (
              <p id="auth-id-err" role="alert" className="mt-1.5 text-xs font-medium text-red-700">
                {fieldErrors.identifier}
              </p>
            )}
          </div>

          {errorMsg && (
            <p
              role="alert"
              className="border border-red-700 bg-red-50 p-3 text-xs font-medium text-red-800"
            >
              {errorMsg}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="inline-flex min-h-12 w-full items-center justify-center bg-[#651E35] text-xs font-medium tracking-wider text-white uppercase hover:bg-[#4e1628] disabled:opacity-50"
          >
            {busy ? "..." : locale === "hi" ? "6-अंकीय OTP भेजें" : "Send 6-Digit OTP"}
          </button>
        </form>
      ) : (
        <form onSubmit={handleVerifyOtp} noValidate className="mt-6 space-y-4">
          {infoMsg && (
            <div className="border border-[#B89A62]/50 bg-[#F2E9DC] p-3 text-xs text-[#292525]">
              {infoMsg}
            </div>
          )}

          <div>
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="auth-otp" className="block text-xs font-medium uppercase">
                {locale === "hi" ? "6-अंकीय सत्यापन कोड *" : "6-Digit Verification Code *"}
              </label>
              <button
                type="button"
                disabled={busy || resendCooldown > 0}
                onClick={async () => {
                  setBusy(true);
                  setErrorMsg(null);
                  try {
                    await requestOtpChallengeApi();
                  } finally {
                    setBusy(false);
                  }
                }}
                className="min-h-8 text-xs font-semibold text-[#651E35] underline disabled:text-[#292525]/50 disabled:no-underline"
              >
                {resendCooldown > 0
                  ? locale === "hi"
                    ? `पुनः भेजें (${resendCooldown}s)`
                    : `Resend in ${resendCooldown}s`
                  : locale === "hi"
                    ? "OTP पुनः भेजें"
                    : "Resend OTP"}
              </button>
            </div>
            <input
              id="auth-otp"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              aria-invalid={Boolean(fieldErrors.code)}
              aria-describedby={fieldErrors.code ? "auth-otp-err" : undefined}
              onBlur={(e) =>
                touchAndValidate("code", validateOtpCodeField(e.currentTarget.value, locale), true)
              }
              onChange={(e) => {
                const digitsOnly = e.target.value.replace(/\D/g, "").slice(0, 6);
                setCode(digitsOnly);
                touchAndValidate("code", validateOtpCodeField(digitsOnly, locale));
              }}
              placeholder="123456"
              className={`mt-1.5 h-11 w-full border px-3 text-center font-mono text-lg tracking-[0.35em] ${inputBorderClass(Boolean(fieldErrors.code))}`}
            />
            {fieldErrors.code && (
              <p id="auth-otp-err" role="alert" className="mt-1.5 text-xs font-medium text-red-700">
                {fieldErrors.code}
              </p>
            )}
          </div>

          {mode === "REGISTER_OTP" && (
            <div className="space-y-3 border-t border-[#F2E9DC] pt-3">
              <div>
                <label htmlFor="reg-name" className="block text-xs font-medium uppercase">
                  {locale === "hi" ? "पूरा नाम *" : "Full Name *"}
                </label>
                <input
                  id="reg-name"
                  autoComplete="name"
                  maxLength={150}
                  value={fullName}
                  aria-invalid={Boolean(fieldErrors.fullName)}
                  aria-describedby={fieldErrors.fullName ? "reg-name-err" : undefined}
                  onBlur={(e) =>
                    touchAndValidate(
                      "fullName",
                      validateFullNameField(e.currentTarget.value, locale, true),
                      true,
                    )
                  }
                  onChange={(e) => {
                    const val = e.target.value;
                    setFullName(val);
                    touchAndValidate("fullName", validateFullNameField(val, locale, true));
                  }}
                  className={`mt-1 h-11 w-full border px-3 text-sm ${inputBorderClass(Boolean(fieldErrors.fullName))}`}
                />
                {fieldErrors.fullName && (
                  <p
                    id="reg-name-err"
                    role="alert"
                    className="mt-1 text-xs font-medium text-red-700"
                  >
                    {fieldErrors.fullName}
                  </p>
                )}
              </div>

              {channel === "MOBILE" && (
                <div>
                  <label htmlFor="reg-email" className="block text-xs font-medium uppercase">
                    {locale === "hi" ? "ईमेल (वैकल्पिक)" : "Email Address (Optional)"}
                  </label>
                  <input
                    id="reg-email"
                    type="email"
                    autoComplete="email"
                    value={extraEmail}
                    aria-invalid={Boolean(fieldErrors.extraEmail)}
                    aria-describedby={fieldErrors.extraEmail ? "reg-email-err" : undefined}
                    onBlur={(e) =>
                      touchAndValidate(
                        "extraEmail",
                        validateEmailField(e.currentTarget.value, locale, false),
                        true,
                      )
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      setExtraEmail(val);
                      touchAndValidate("extraEmail", validateEmailField(val, locale, false));
                    }}
                    className={`mt-1 h-11 w-full border px-3 text-sm ${inputBorderClass(Boolean(fieldErrors.extraEmail))}`}
                  />
                  {fieldErrors.extraEmail && (
                    <p
                      id="reg-email-err"
                      role="alert"
                      className="mt-1 text-xs font-medium text-red-700"
                    >
                      {fieldErrors.extraEmail}
                    </p>
                  )}
                </div>
              )}

              <div>
                <label className="flex min-h-11 cursor-pointer items-start gap-3 py-1 text-xs text-[#292525]/85">
                  <input
                    type="checkbox"
                    checked={consentAccepted}
                    aria-invalid={Boolean(fieldErrors.consent)}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setConsentAccepted(next);
                      touchAndValidate(
                        "consent",
                        next
                          ? null
                          : locale === "hi"
                            ? "कृपया गोपनीयता नीति एवं डेटा सहमति स्वीकार करें।"
                            : "Please accept the Privacy Policy and DPDP consent to register.",
                        true,
                      );
                    }}
                    className="mt-0.5 h-5 w-5 shrink-0 accent-[#651E35]"
                  />
                  <span>
                    {locale === "hi" ? (
                      <>
                        मैं{" "}
                        <Link href={`/${locale}/legal/privacy-policy`} className="underline">
                          गोपनीयता नीति
                        </Link>{" "}
                        तथा DPDP डेटा सहमति से सहमत हूँ।
                      </>
                    ) : (
                      <>
                        I accept the{" "}
                        <Link href={`/${locale}/legal/privacy-policy`} className="underline">
                          Privacy Policy
                        </Link>{" "}
                        and consent to storage of my measurements & orders (DPDP compliant).
                      </>
                    )}
                  </span>
                </label>
                {fieldErrors.consent && (
                  <p role="alert" className="mt-1 text-xs font-medium text-red-700">
                    {fieldErrors.consent}
                  </p>
                )}
              </div>
            </div>
          )}

          {errorMsg && (
            <p
              role="alert"
              className="border border-red-700 bg-red-50 p-3 text-xs font-medium text-red-800"
            >
              {errorMsg}
            </p>
          )}

          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => resetVerificationFlow()}
              className="min-h-12 border border-[#B89A62]/60 px-4 text-xs font-medium text-[#292525] uppercase"
            >
              {locale === "hi" ? "वापस" : "Back"}
            </button>
            <button
              type="submit"
              disabled={busy}
              className="flex min-h-12 flex-1 items-center justify-center bg-[#651E35] text-xs font-medium tracking-wider text-white uppercase hover:bg-[#4e1628] disabled:opacity-50"
            >
              {busy ? "..." : locale === "hi" ? "सत्यापित करें व प्रवेश करें" : "Verify & Continue"}
            </button>
          </div>
        </form>
      )}

      <p className="mt-6 flex items-center gap-2 border-t border-[#F2E9DC] pt-4 text-xs text-[#292525]/75">
        <ShieldCheck className="h-4 w-4 shrink-0 text-[#7A5C28]" />
        <span>
          {locale === "hi"
            ? "HMAC-SHA256 HTTP-Only सुरक्षित सत्र कुकी द्वारा संरक्षित।"
            : "Secured via HMAC-SHA256 HTTP-Only session cookies."}
        </span>
      </p>
    </div>
  );
}
