"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Trash2, ShieldCheck, CheckCircle2, AlertTriangle } from "lucide-react";
import type { Locale } from "@/frontend/lib/i18n";
import { formatInr, parseInrToPaise } from "@/shared/utils/money";
import { initiateOnlinePayment } from "@/frontend/features/commerce/razorpay-browser";

interface CartItemView {
  cartItemId: number;
  productVariantId: number;
  productId: number;
  slug: string;
  productType: string;
  nameEn: string;
  nameHi: string;
  sku: string;
  sizeCode: string | null;
  colorNameEn: string;
  colorNameHi: string | null;
  unit: string;
  quantity: number;
  unitPrice: string;
  lineTotal: string;
  availableQuantity: number;
  customizationNote: string | null;
  thumbUrl: string;
}

interface CartSummaryView {
  cartId: number;
  items: CartItemView[];
  gstMode: "INCLUSIVE" | "EXCLUSIVE";
  advancePercent: number;
  subtotal: string;
  discount: string;
  taxIncludedOrAdded: string;
  total: string;
  advanceAmount: string;
  remainingAtPickup: string;
  appliedCoupon: { couponId: number; code: string } | null;
}

export function CartCheckoutClient({
  locale,
  brandName,
  mode,
  initialAuthenticated = false,
}: {
  locale: Locale;
  brandName: string;
  mode: "cart" | "checkout";
  initialAuthenticated?: boolean;
}) {
  const isHi = locale === "hi";
  const [summary, setSummary] = useState<CartSummaryView | null>(null);
  const [authenticated, setAuthenticated] = useState<boolean | null>(initialAuthenticated);
  const [couponInput, setCouponInput] = useState("");
  const [appliedCouponCode, setAppliedCouponCode] = useState<string>("");
  const [couponFeedback, setCouponFeedback] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);
  const [paymentOption, setPaymentOption] = useState<"ADVANCE" | "FULL_PAYMENT">("ADVANCE");
  const [acceptedPickupTerms, setAcceptedPickupTerms] = useState(false);
  const [termsError, setTermsError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "ok" | "warn" | "err"; text: string } | null>(
    null,
  );
  const [createdOrder, setCreatedOrder] = useState<{
    orderId: number;
    orderNumber: string;
    expectedPayNow: string;
  } | null>(null);

  async function loadCart(coupon = appliedCouponCode): Promise<CartSummaryView | null> {
    try {
      const qs = coupon ? `?coupon=${encodeURIComponent(coupon)}` : "";
      const res = await fetch(`/api/v1/cart${qs}`);
      if (res.status === 401) {
        setAuthenticated(false);
        return null;
      }
      const json = await res.json().catch(() => null);
      setAuthenticated(true);
      if (res.ok && json?.ok) {
        setSummary(json.data);
        return json.data as CartSummaryView;
      }
      setFeedback({
        type: "err",
        text:
          json?.error?.message ??
          (isHi ? "बैग का विवरण लोड नहीं हो सका।" : "Could not refresh pickup bag."),
      });
      return null;
    } catch {
      setFeedback({
        type: "err",
        text: isHi
          ? "नेटवर्क त्रुटि: कृपया इंटरनेट कनेक्शन जांचें।"
          : "Network error while loading studio pickup bag.",
      });
      return null;
    }
  }

  useEffect(() => {
    if (!initialAuthenticated) {
      return;
    }
    let active = true;
    async function init() {
      try {
        const res = await fetch("/api/v1/cart");
        if (!active) return;
        if (res.status === 401) {
          setAuthenticated(false);
          return;
        }
        const json = await res.json().catch(() => null);
        if (!active) return;
        setAuthenticated(true);
        if (res.ok && json?.ok) {
          setSummary(json.data);
        }
      } catch {
        if (active) setAuthenticated(false);
      }
    }
    void init();
    return () => {
      active = false;
    };
  }, [initialAuthenticated]);

  async function handleRemove(variantId: number) {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/v1/cart?variantId=${variantId}`, { method: "DELETE" });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ok) {
        setSummary(json.data);
      } else {
        setFeedback({
          type: "err",
          text:
            json?.error?.message ??
            (isHi ? "आइटम हटाया नहीं जा सका।" : "Could not remove item from pickup bag."),
        });
      }
    } catch {
      setFeedback({
        type: "err",
        text: isHi
          ? "नेटवर्क त्रुटि: आइटम हटाया नहीं जा सका।"
          : "Network error while updating bag.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleApplyCoupon(e: React.FormEvent) {
    e.preventDefault();
    setCouponFeedback(null);
    const cleaned = couponInput.trim().toUpperCase();
    if (!cleaned) {
      setCouponFeedback({
        type: "err",
        text: isHi ? "कृपया मान्य कूपन कोड दर्ज करें।" : "Please enter a coupon code.",
      });
      return;
    }
    if (!/^[A-Z0-9_-]{3,40}$/.test(cleaned)) {
      setCouponFeedback({
        type: "err",
        text: isHi
          ? "कूपन कोड में केवल अक्षर, अंक, '-' या '_' (3–40 वर्ण) हो सकते हैं।"
          : "Coupon code must be 3–40 letters, numbers, '-' or '_'.",
      });
      return;
    }
    setAppliedCouponCode(cleaned);
    const updated = await loadCart(cleaned);
    if (!updated) return;
    if (updated.appliedCoupon?.code === cleaned) {
      setCouponFeedback({
        type: "ok",
        text: isHi
          ? `कूपन लागू हुआ: ${updated.appliedCoupon.code}`
          : `Coupon applied: ${updated.appliedCoupon.code}`,
      });
    } else {
      setAppliedCouponCode("");
      setCouponFeedback({
        type: "err",
        text: isHi
          ? `कूपन "${cleaned}" अमान्य, समाप्त हो चुका या इस ऑर्डर राशि पर लागू नहीं है।`
          : `Coupon "${cleaned}" is invalid, expired, or ineligible for this bag.`,
      });
    }
  }

  async function handleClearCoupon() {
    setCouponInput("");
    setAppliedCouponCode("");
    setCouponFeedback(null);
    await loadCart("");
  }

  async function handleCheckout(e: React.FormEvent) {
    e.preventDefault();
    setTermsError(null);
    if (!summary || summary.items.length === 0) return;
    if (!acceptedPickupTerms) {
      setTermsError(
        isHi
          ? "कृपया आगे बढ़ने से पहले इन-स्टोर पिकअप और रद्दीकरण शर्तों की पुष्टि करें।"
          : "Please confirm the New Delhi in-store pickup and cancellation terms before placing your order.",
      );
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const idemKey = `chk_${summary.cartId}_${crypto.randomUUID()}`;
      const res = await fetch("/api/v1/checkout/cart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          couponCode: summary.appliedCoupon?.code ?? null,
          paymentOption,
          acceptedPickupTerms: true,
          idempotencyKey: idemKey,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setFeedback({
          type: "err",
          text:
            json?.error?.message ??
            (isHi ? "चेकआउट पूरा नहीं हो सका।" : "Checkout failed. Please review your bag."),
        });
        return;
      }

      const order = json.data as { orderId: number; orderNumber: string; expectedPayNow: string };
      setCreatedOrder(order);

      const payRes = await initiateOnlinePayment({
        orderId: order.orderId,
        purpose: paymentOption === "FULL_PAYMENT" ? "FULL_PAYMENT" : "ADVANCE",
        brandName,
        description: isHi ? `ऑर्डर ${order.orderNumber}` : `Order ${order.orderNumber}`,
        locale,
      });

      if (payRes.status === "CAPTURED") {
        setFeedback({ type: "ok", text: payRes.message });
      } else if (payRes.status === "UNCONFIGURED") {
        setFeedback({ type: "warn", text: `${order.orderNumber}: ${payRes.message}` });
      } else {
        setFeedback({ type: "err", text: `${order.orderNumber}: ${payRes.message}` });
      }

      await loadCart("");
    } catch {
      setFeedback({
        type: "err",
        text: isHi
          ? "नेटवर्क त्रुटि: ऑर्डर सबमिट नहीं हो सका। कृपया पुनः प्रयास करें।"
          : "Network error while placing pickup order. Please try again.",
      });
    } finally {
      setBusy(false);
    }
  }

  if (authenticated === false) {
    return (
      <div className="border border-[#B89A62]/40 bg-white p-8 text-center shadow-[0_2px_12px_rgba(41,37,37,0.03)]">
        <p className="text-sm text-[#292525]/85">
          {isHi
            ? "अपना स्टूडियो पिकअप बैग देखने और ऑर्डर करने के लिए कृपया OTP से साइन इन करें।"
            : "Please sign in with your Mobile or Email OTP to access your Studio Pickup Bag."}
        </p>
        <Link
          href={`/${locale}/auth/login?next=${encodeURIComponent(`/${locale}/${mode}`)}`}
          className="mt-5 inline-flex min-h-11 items-center bg-[#651E35] px-6 text-xs font-medium text-white uppercase hover:bg-[#4e1628]"
        >
          {isHi ? "OTP साइन इन करें" : "Sign In via OTP"}
        </Link>
      </div>
    );
  }

  if (!summary) {
    return (
      <p className="text-sm text-[#292525]/70">
        {isHi ? "स्टूडियो पिकअप बैग लोड हो रहा है..." : "Loading studio pickup bag..."}
      </p>
    );
  }

  if (createdOrder) {
    return (
      <div className="space-y-5 border border-[#B89A62] bg-white p-8">
        <div className="flex items-center gap-3 text-[#651E35]">
          <CheckCircle2 className="h-6 w-6" />
          <h2 className="font-serif text-3xl font-semibold">
            {locale === "hi" ? "पिकअप ऑर्डर दर्ज हुआ" : "Pickup Order Created"}
          </h2>
        </div>
        <p className="text-sm text-[#292525]/85">
          {locale === "hi" ? "ऑर्डर नंबर:" : "Order Number:"}{" "}
          <strong className="font-mono text-[#651E35]">{createdOrder.orderNumber}</strong> ·{" "}
          {locale === "hi" ? "देय ऑनलाइन राशि:" : "Online Amount:"}{" "}
          <strong>{formatInr(parseInrToPaise(createdOrder.expectedPayNow), locale)}</strong>
        </p>
        {feedback && (
          <div
            className={`border p-4 text-xs ${
              feedback.type === "ok"
                ? "border-[#B89A62] bg-[#F2E9DC] text-[#292525]"
                : "border-[#651E35]/40 bg-[#651E35]/5 text-[#651E35]"
            }`}
          >
            <p className="flex items-start gap-2">
              {feedback.type !== "ok" && <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />}
              <span>{feedback.text}</span>
            </p>
          </div>
        )}
        <div className="flex flex-wrap gap-3">
          <Link
            href={`/${locale}/account?tab=orders`}
            className="inline-flex min-h-11 items-center bg-[#651E35] px-6 text-xs font-medium text-white uppercase"
          >
            {locale === "hi" ? "मेरे ऑर्डर में देखें / भुगतान करें" : "View & Pay in My Orders"}
          </Link>
          <Link
            href={`/${locale}/collections`}
            className="inline-flex min-h-11 items-center border border-[#B89A62] px-5 text-xs font-medium text-[#292525] uppercase"
          >
            {locale === "hi" ? "खरीदारी जारी रखें" : "Continue Browsing"}
          </Link>
        </div>
      </div>
    );
  }

  if (summary.items.length === 0) {
    return (
      <div className="border border-[#B89A62]/35 bg-white p-8 text-center">
        <p className="text-sm text-[#292525]/75">
          {locale === "hi"
            ? "आपका स्टूडियो पिकअप बैग खाली है।"
            : "Your studio pickup bag is empty."}
        </p>
        <div className="mt-5 flex justify-center gap-3">
          <Link
            href={`/${locale}/collections`}
            className="inline-flex min-h-11 items-center bg-[#651E35] px-6 text-xs font-medium text-white uppercase"
          >
            {locale === "hi" ? "संग्रह देखें" : "Explore Collections"}
          </Link>
          <Link
            href={`/${locale}/fabrics`}
            className="inline-flex min-h-11 items-center border border-[#651E35] px-6 text-xs font-medium text-[#651E35] uppercase"
          >
            {locale === "hi" ? "फैब्रिक देखें" : "Browse Fabrics"}
          </Link>
        </div>
      </div>
    );
  }

  const dueNowDisplay = paymentOption === "FULL_PAYMENT" ? summary.total : summary.advanceAmount;
  const duePickupDisplay = paymentOption === "FULL_PAYMENT" ? "0.00" : summary.remainingAtPickup;

  return (
    <div className="grid gap-8 lg:grid-cols-12">
      <div className="space-y-4 lg:col-span-7">
        {summary.items.map((item) => (
          <div
            key={item.cartItemId}
            className="flex flex-wrap items-start gap-4 border border-[#B89A62]/30 bg-white p-4"
          >
            <div className="relative h-24 w-20 shrink-0 overflow-hidden bg-[#F2E9DC]">
              <Image
                src={item.thumbUrl}
                alt={locale === "hi" ? item.nameHi : item.nameEn}
                fill
                sizes="80px"
                className="object-cover"
              />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <Link
                href={`/${locale}/products/${item.slug}`}
                className="font-serif text-lg font-medium text-[#292525] hover:text-[#651E35]"
              >
                {locale === "hi" ? item.nameHi : item.nameEn}
              </Link>
              <p className="text-xs text-[#292525]/70">
                SKU: {item.sku} · {item.sizeCode ? `${item.sizeCode} · ` : ""}
                {locale === "hi" && item.colorNameHi ? item.colorNameHi : item.colorNameEn}
              </p>
              <p className="text-xs text-[#292525]/75">
                {isHi ? "मात्रा:" : "Qty:"} <strong>{item.quantity}</strong>{" "}
                {item.unit === "METER" ? (isHi ? "मीटर" : "m") : isHi ? "पीस" : "pcs"} ×{" "}
                {formatInr(parseInrToPaise(item.unitPrice), locale)}
              </p>
              {item.customizationNote && (
                <p className="text-xs italic text-[#651E35]">
                  {isHi ? "नोट:" : "Note:"} {item.customizationNote}
                </p>
              )}
            </div>
            <div className="flex flex-col items-end justify-between gap-2">
              <p className="text-sm font-semibold text-[#651E35]">
                {formatInr(parseInrToPaise(item.lineTotal), locale)}
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleRemove(item.productVariantId)}
                className="inline-flex min-h-11 items-center gap-1.5 px-2 text-xs text-[#292525]/70 hover:text-[#651E35]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{isHi ? "हटाएं" : "Remove"}</span>
              </button>
            </div>
          </div>
        ))}
      </div>

      <aside className="space-y-5 border border-[#B89A62]/40 bg-white p-5 sm:p-6 lg:col-span-5">
        <div className="border border-[#B89A62]/40 bg-[#F2E9DC]/70 p-3 text-xs">
          <p className="flex items-center gap-2 font-semibold text-[#651E35]">
            <ShieldCheck className="h-4 w-4 shrink-0" />
            <span>
              {isHi
                ? "केवल इन-स्टोर पिकअप (नई दिल्ली स्टूडियो)"
                : "In-Store Pickup Only · New Delhi Studio"}
            </span>
          </p>
          <p className="mt-1 text-[#292525]/75">
            {isHi
              ? "होम डिलीवरी या कूरियर शिपिंग उपलब्ध नहीं है।"
              : "No shipping fees or home delivery. Collect verified orders directly at our boutique."}
          </p>
        </div>

        <form noValidate onSubmit={handleApplyCoupon} className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <input
              aria-label={isHi ? "कूपन कोड" : "Coupon code"}
              value={couponInput}
              maxLength={40}
              onChange={(e) => {
                setCouponInput(e.target.value);
                if (couponFeedback) setCouponFeedback(null);
              }}
              placeholder={isHi ? "कूपन कोड दर्ज करें" : "Enter promo / coupon code"}
              className="h-11 min-w-0 flex-1 border border-[#B89A62]/50 px-3 text-xs uppercase"
            />
            <button
              type="submit"
              className="inline-flex min-h-11 items-center border border-[#651E35] px-4 text-xs font-medium text-[#651E35] uppercase hover:bg-[#651E35] hover:text-white"
            >
              {isHi ? "लागू करें" : "Apply"}
            </button>
            {(summary.appliedCoupon || couponInput.trim()) && (
              <button
                type="button"
                onClick={handleClearCoupon}
                className="inline-flex min-h-11 items-center border border-[#B89A62]/60 px-3 text-xs font-medium text-[#292525]"
              >
                {isHi ? "साफ़ करें" : "Clear"}
              </button>
            )}
          </div>
          {couponFeedback && (
            <p
              role={couponFeedback.type === "err" ? "alert" : "status"}
              className={`text-xs ${
                couponFeedback.type === "err" ? "text-[#651E35]" : "text-[#7A5C28]"
              }`}
            >
              {couponFeedback.text}
            </p>
          )}
        </form>
        {summary.appliedCoupon && !couponFeedback && (
          <p className="text-xs font-medium text-[#651E35]">
            {isHi ? "कूपन लागू:" : "Coupon applied:"} {summary.appliedCoupon.code}
          </p>
        )}

        <dl className="space-y-2 border-t border-[#F2E9DC] pt-4 text-sm">
          <div className="flex justify-between">
            <dt className="text-[#292525]/70">{isHi ? "उप-योग" : "Subtotal"}</dt>
            <dd>{formatInr(parseInrToPaise(summary.subtotal), locale)}</dd>
          </div>
          {Number(summary.discount) > 0 && (
            <div className="flex justify-between text-[#651E35]">
              <dt>{isHi ? "छूट" : "Discount"}</dt>
              <dd>- {formatInr(parseInrToPaise(summary.discount), locale)}</dd>
            </div>
          )}
          <div className="flex justify-between text-xs text-[#292525]/65">
            <dt>
              {isHi
                ? summary.gstMode === "INCLUSIVE"
                  ? "जीएसटी (सम्मिलित)"
                  : "जीएसटी (अतिरिक्त)"
                : `GST (${summary.gstMode === "INCLUSIVE" ? "Included" : "Added"})`}
            </dt>
            <dd>{formatInr(parseInrToPaise(summary.taxIncludedOrAdded), locale)}</dd>
          </div>
          <div className="flex justify-between border-t border-[#F2E9DC] pt-2 text-base font-semibold">
            <dt>{isHi ? "कुल राशि" : "Order Total"}</dt>
            <dd>{formatInr(parseInrToPaise(summary.total), locale)}</dd>
          </div>
        </dl>

        {mode === "cart" ? (
          <Link
            href={`/${locale}/checkout`}
            className="flex min-h-12 w-full items-center justify-center bg-[#651E35] px-4 text-center text-xs font-medium tracking-wider text-white uppercase hover:bg-[#4e1628]"
          >
            {isHi ? "पिकअप चेकआउट पर जाएं" : "Proceed to In-Store Pickup Checkout"}
          </Link>
        ) : (
          <form
            noValidate
            onSubmit={handleCheckout}
            className="space-y-4 border-t border-[#F2E9DC] pt-4"
          >
            <p className="text-xs font-semibold uppercase text-[#292525]">
              {locale === "hi" ? "ऑनलाइन भुगतान विकल्प" : "Online Payment Option"}
            </p>
            <label className="flex cursor-pointer items-start gap-2.5 border border-[#B89A62]/40 p-3 text-xs">
              <input
                type="radio"
                name="payOpt"
                checked={paymentOption === "ADVANCE"}
                onChange={() => setPaymentOption("ADVANCE")}
                className="mt-0.5 accent-[#651E35]"
              />
              <div>
                <p className="font-semibold text-[#651E35]">
                  {summary.advancePercent}%{" "}
                  {locale === "hi" ? "ऑनलाइन अग्रिम" : "Partial Advance Online"} (
                  {formatInr(parseInrToPaise(summary.advanceAmount), locale)})
                </p>
                <p className="text-[#292525]/70">
                  {locale === "hi"
                    ? `शेष ${formatInr(parseInrToPaise(summary.remainingAtPickup), locale)} पिकअप के समय देय`
                    : `Remaining ${formatInr(parseInrToPaise(summary.remainingAtPickup), locale)} payable at studio pickup`}
                </p>
              </div>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5 border border-[#B89A62]/40 p-3 text-xs">
              <input
                type="radio"
                name="payOpt"
                checked={paymentOption === "FULL_PAYMENT"}
                onChange={() => setPaymentOption("FULL_PAYMENT")}
                className="mt-0.5 accent-[#651E35]"
              />
              <div>
                <p className="font-semibold text-[#292525]">
                  100% {locale === "hi" ? "पूर्ण ऑनलाइन भुगतान" : "Full Online Payment"} (
                  {formatInr(parseInrToPaise(summary.total), locale)})
                </p>
              </div>
            </label>

            <div className="space-y-1 bg-[#FAF7F0] p-3 text-xs">
              <div className="flex justify-between font-semibold text-[#651E35]">
                <span>{locale === "hi" ? "अभी ऑनलाइन देय:" : "Due Now Online:"}</span>
                <span>{formatInr(parseInrToPaise(dueNowDisplay), locale)}</span>
              </div>
              <div className="flex justify-between text-[#292525]/70">
                <span>{locale === "hi" ? "पिकअप पर शेष:" : "Balance at Pickup:"}</span>
                <span>{formatInr(parseInrToPaise(duePickupDisplay), locale)}</span>
              </div>
            </div>

            <label
              className={`flex min-h-11 cursor-pointer items-start gap-3 border p-2.5 text-xs ${
                termsError
                  ? "border-[#651E35] bg-[#651E35]/5 text-[#651E35]"
                  : "border-transparent text-[#292525]/85"
              }`}
            >
              <input
                type="checkbox"
                checked={acceptedPickupTerms}
                aria-invalid={Boolean(termsError)}
                onChange={(e) => {
                  setAcceptedPickupTerms(e.target.checked);
                  if (e.target.checked) setTermsError(null);
                }}
                className="mt-0.5 h-5 w-5 shrink-0 accent-[#651E35]"
              />
              <span>
                {isHi
                  ? "मैं समझती हूँ कि यह ऑर्डर केवल नई दिल्ली स्टूडियो से इन-स्टोर पिकअप के लिए है (कोई होम डिलीवरी नहीं)।"
                  : "I confirm this order is for In-Store Pickup at the New Delhi studio (no home delivery) and accept the cancellation policy."}
              </span>
            </label>

            {termsError && (
              <p role="alert" className="text-xs text-[#651E35]">
                {termsError}
              </p>
            )}

            {feedback && (
              <p
                role="alert"
                className="border border-[#651E35] bg-[#651E35]/10 p-3 text-xs text-[#651E35]"
              >
                {feedback.text}
              </p>
            )}

            <button
              type="submit"
              disabled={busy}
              className="inline-flex min-h-12 w-full items-center justify-center bg-[#651E35] px-4 text-xs font-medium tracking-wider text-white uppercase hover:bg-[#4e1628] disabled:opacity-50"
            >
              {busy
                ? "..."
                : isHi
                  ? "ऑर्डर बनाएं व ऑनलाइन भुगतान करें"
                  : "Place Pickup Order & Pay Online"}
            </button>
          </form>
        )}
      </aside>
    </div>
  );
}
