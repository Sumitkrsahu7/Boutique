"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Shield } from "lucide-react";
import {
  inputBorderClass,
  validateEmailField,
  validateOtpCodeField,
} from "@/frontend/lib/form-validation";

export function AdminLoginClient() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [requiresMfa, setRequiresMfa] = useState(false);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string | null>>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function validatePassword(val: string): string | null {
    if (!val) return "Please enter your password.";
    if (val.length < 8) return "Password must be at least 8 characters.";
    return null;
  }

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
    const emailErr = validateEmailField(email, "en", true);
    const passErr = validatePassword(password);
    const mfaActive = requiresMfa || totpCode.trim().length > 0;
    const totpErr = mfaActive ? validateOtpCodeField(totpCode, "en") : null;

    touchAndSet("email", emailErr, true);
    touchAndSet("password", passErr, true);
    if (mfaActive) touchAndSet("totpCode", totpErr, true);
    if (emailErr || passErr || totpErr) return;

    setBusy(true);
    setErrorMsg(null);
    try {
      const payload: { email: string; password: string; totpCode?: string } = {
        email: email.trim(),
        password,
      };
      if (totpCode.trim()) {
        payload.totpCode = totpCode.trim();
      }

      const res = await fetch("/api/admin/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        if (json?.error?.code === "MFA_REQUIRED") {
          setRequiresMfa(true);
        }
        setErrorMsg(json?.error?.message ?? "Authentication failed.");
        return;
      }

      router.push("/admin");
      router.refresh();
    } catch {
      setErrorMsg("Network error. Please retry.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-12">
      <div className="w-full max-w-md border border-[#B89A62]/45 bg-white p-6 shadow-sm sm:p-8">
        <div className="mb-6 flex items-center gap-3 border-b border-[#F2E9DC] pb-4">
          <Shield className="h-6 w-6 shrink-0 text-[#651E35]" />
          <div>
            <p className="text-[11px] font-semibold tracking-[0.2em] text-[#7A5C28] uppercase">
              Isolated Admin Portal
            </p>
            <h1 className="font-serif text-2xl font-semibold text-[#292525]">
              Staff & Boutique Operations
            </h1>
          </div>
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div>
            <label htmlFor="adm-email" className="block text-xs font-medium uppercase">
              Staff Email *
            </label>
            <input
              id="adm-email"
              type="email"
              autoComplete="username"
              value={email}
              aria-invalid={Boolean(fieldErrors.email)}
              aria-describedby={fieldErrors.email ? "adm-email-err" : undefined}
              onBlur={(e) =>
                touchAndSet("email", validateEmailField(e.currentTarget.value, "en", true), true)
              }
              onChange={(e) => {
                const v = e.target.value;
                setEmail(v);
                touchAndSet("email", validateEmailField(v, "en", true));
              }}
              className={`mt-1 h-11 w-full border px-3 text-sm ${inputBorderClass(Boolean(fieldErrors.email))}`}
            />
            {fieldErrors.email && (
              <p id="adm-email-err" role="alert" className="mt-1 text-xs font-medium text-red-700">
                {fieldErrors.email}
              </p>
            )}
          </div>

          <div>
            <label htmlFor="adm-pass" className="block text-xs font-medium uppercase">
              Password *
            </label>
            <input
              id="adm-pass"
              type="password"
              autoComplete="current-password"
              value={password}
              aria-invalid={Boolean(fieldErrors.password)}
              aria-describedby={fieldErrors.password ? "adm-pass-err" : undefined}
              onBlur={(e) => touchAndSet("password", validatePassword(e.currentTarget.value), true)}
              onChange={(e) => {
                const v = e.target.value;
                setPassword(v);
                touchAndSet("password", validatePassword(v));
              }}
              className={`mt-1 h-11 w-full border px-3 text-sm ${inputBorderClass(Boolean(fieldErrors.password))}`}
            />
            {fieldErrors.password && (
              <p id="adm-pass-err" role="alert" className="mt-1 text-xs font-medium text-red-700">
                {fieldErrors.password}
              </p>
            )}
          </div>

          {(requiresMfa || totpCode.length > 0) && (
            <div>
              <label htmlFor="adm-totp" className="block text-xs font-medium uppercase">
                6-Digit Authenticator TOTP Code *
              </label>
              <input
                id="adm-totp"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={totpCode}
                aria-invalid={Boolean(fieldErrors.totpCode)}
                aria-describedby={fieldErrors.totpCode ? "adm-totp-err" : undefined}
                onBlur={(e) =>
                  touchAndSet("totpCode", validateOtpCodeField(e.currentTarget.value, "en"), true)
                }
                onChange={(e) => {
                  const v = e.target.value.replace(/\D/g, "").slice(0, 6);
                  setTotpCode(v);
                  touchAndSet("totpCode", validateOtpCodeField(v, "en"));
                }}
                placeholder="123456"
                className={`mt-1 h-11 w-full border px-3 text-center font-mono text-base tracking-[0.3em] ${inputBorderClass(Boolean(fieldErrors.totpCode))}`}
              />
              {fieldErrors.totpCode && (
                <p id="adm-totp-err" role="alert" className="mt-1 text-xs font-medium text-red-700">
                  {fieldErrors.totpCode}
                </p>
              )}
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

          <button
            type="submit"
            disabled={busy}
            className="inline-flex min-h-12 w-full items-center justify-center bg-[#651E35] text-xs font-medium tracking-wider text-white uppercase hover:bg-[#4e1628] disabled:opacity-50"
          >
            {busy ? "Verifying..." : "Sign In to Admin Operations"}
          </button>
        </form>
      </div>
    </div>
  );
}
