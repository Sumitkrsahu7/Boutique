"use client";

import { useState } from "react";
import Link from "next/link";
import { Heart, ShoppingBag, CheckCircle2, Ruler } from "lucide-react";
import type { Locale } from "@/frontend/lib/i18n";
import { formatInr, parseInrToPaise } from "@/shared/utils/money";

export interface ProductVariantView {
  productVariantId: number;
  sku: string;
  sizeCode: string | null;
  colorNameEn: string;
  colorNameHi: string | null;
  colorHex: string | null;
  unit: string;
  minOrderQuantity: number;
  stepQuantity: number;
  sellingPrice: string;
  discountPrice: string | null;
  availableQuantity: number;
}

interface ProductPurchaseBoxProps {
  locale: Locale;
  slug: string;
  productId: number;
  productType: string;
  isCustomizable: boolean;
  variants: ProductVariantView[];
  labels: {
    inStock: string;
    outOfStock: string;
    addToCart: string;
    addToWishlist: string;
    selectMeters: string;
    selectPieces: string;
  };
}

export function ProductPurchaseBox({
  locale,
  slug,
  productId,
  productType,
  isCustomizable,
  variants,
  labels,
}: ProductPurchaseBoxProps) {
  const [selectedId, setSelectedId] = useState<number>(variants[0]?.productVariantId ?? 0);
  const selected = variants.find((v) => v.productVariantId === selectedId) ?? variants[0];
  const [quantity, setQuantity] = useState<number>(selected?.minOrderQuantity ?? 1);
  const [note, setNote] = useState("");
  const [statusMsg, setStatusMsg] = useState<{ type: "ok" | "err" | "auth"; text: string } | null>(
    null,
  );
  const [wishlistMsg, setWishlistMsg] = useState<string | null>(null);
  const [wishlistSaved, setWishlistSaved] = useState(false);
  const [wishlistBusy, setWishlistBusy] = useState(false);
  const [sizeGuideOpen, setSizeGuideOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!selected) {
    return (
      <p className="border border-[#B89A62]/30 bg-white p-4 text-sm text-[#651E35]">
        {labels.outOfStock}
      </p>
    );
  }

  const current = selected;
  const effectivePrice = current.discountPrice ?? current.sellingPrice;
  const priceText = formatInr(parseInrToPaise(effectivePrice), locale);
  const regularText = current.discountPrice
    ? formatInr(parseInrToPaise(current.sellingPrice), locale)
    : null;
  const isMeter = current.unit === "METER" || productType === "FABRIC_MATERIAL";

  function handleSelectVariant(v: ProductVariantView) {
    setSelectedId(v.productVariantId);
    setQuantity(v.minOrderQuantity);
    setStatusMsg(null);
  }

  function adjustQty(delta: number) {
    if (current.availableQuantity <= 0) {
      setQuantity(current.minOrderQuantity);
      return;
    }
    const step = current.stepQuantity > 0 ? current.stepQuantity : 1;
    const raw = Number((quantity + delta * step).toFixed(2));
    const bounded = Math.max(current.minOrderQuantity, Math.min(current.availableQuantity, raw));
    setQuantity(bounded);
  }

  function handleDirectQtyInput(rawVal: string) {
    const parsed = Number(rawVal);
    if (!Number.isFinite(parsed)) return;
    const step = current.stepQuantity > 0 ? current.stepQuantity : 1;
    const steps = Math.max(0, Math.round((parsed - current.minOrderQuantity) / step));
    const snapped = Number((current.minOrderQuantity + steps * step).toFixed(2));
    const maxAllowed = Math.max(current.minOrderQuantity, current.availableQuantity);
    setQuantity(Math.min(maxAllowed, Math.max(current.minOrderQuantity, snapped)));
  }

  async function handleAddToCart() {
    if (busy) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/v1/cart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productVariantId: Number(current.productVariantId),
          quantity: Number(quantity),
          customizationNote: note.trim() || undefined,
        }),
      });
      if (res.status === 401) {
        setStatusMsg({
          type: "auth",
          text:
            locale === "hi"
              ? "बैग में जोड़ने के लिए कृपया अपने मोबाइल या ईमेल OTP से लॉगिन करें।"
              : "Please sign in with your Mobile or Email OTP to add items to your studio bag.",
        });
        return;
      }
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setStatusMsg({
          type: "err",
          text:
            data?.error?.message ??
            (locale === "hi" ? "बैग में जोड़ना संभव नहीं हुआ।" : "Could not add item to bag."),
        });
        return;
      }
      if (Array.isArray(data?.data?.items)) {
        window.dispatchEvent(
          new CustomEvent("boutique:bag-count", { detail: { count: data.data.items.length } }),
        );
      }
      setStatusMsg({
        type: "ok",
        text:
          locale === "hi"
            ? "आपके स्टूडियो पिकअप बैग में जोड़ दिया गया।"
            : "Added to your New Delhi studio pickup bag.",
      });
    } catch {
      setStatusMsg({
        type: "err",
        text:
          locale === "hi"
            ? "नेटवर्क त्रुटि: कृपया कनेक्शन जांचकर पुनः प्रयास करें।"
            : "Network error while adding to your bag. Please retry.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleWishlist() {
    if (wishlistBusy) return;
    setWishlistBusy(true);
    setWishlistMsg(null);
    try {
      const res = await fetch("/api/v1/account/wishlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId: Number(productId) }),
      });
      if (res.status === 401) {
        setStatusMsg({
          type: "auth",
          text:
            locale === "hi"
              ? "विशलिस्ट सहेजने के लिए कृपया लॉगिन करें।"
              : "Please sign in to save items to your wishlist.",
        });
        return;
      }
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok) {
        const saved = Boolean(data.data?.saved);
        setWishlistSaved(saved);
        setWishlistMsg(
          saved
            ? locale === "hi"
              ? "विशलिस्ट में सहेजा गया"
              : "Saved to wishlist"
            : locale === "hi"
              ? "विशलिस्ट से हटाया गया"
              : "Removed from wishlist",
        );
      } else {
        setWishlistMsg(
          data?.error?.message ??
            (locale === "hi" ? "विशलिस्ट अपडेट नहीं हो सकी।" : "Could not update wishlist."),
        );
      }
    } catch {
      setWishlistMsg(
        locale === "hi" ? "नेटवर्क त्रुटि हुई।" : "Network error while updating wishlist.",
      );
    } finally {
      setWishlistBusy(false);
    }
  }

  const sizeOptions = Array.from(
    new Set(variants.map((v) => v.sizeCode).filter((s): s is string => Boolean(s))),
  );

  return (
    <div className="space-y-6 border-t border-[#B89A62]/30 pt-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-baseline gap-3">
          <span className="font-serif text-3xl font-semibold text-[#651E35]">
            {priceText}
            {isMeter ? (locale === "hi" ? " / मीटर" : " / meter") : ""}
          </span>
          {regularText && (
            <span className="text-base text-[#575050] line-through">{regularText}</span>
          )}
        </div>
        <span
          className={`px-2.5 py-1 text-xs font-medium ${
            selected.availableQuantity > 0
              ? "bg-[#F2E9DC] text-[#292525]"
              : "bg-[#651E35]/10 text-[#651E35]"
          }`}
        >
          {selected.availableQuantity > 0
            ? `${labels.inStock} (${selected.availableQuantity} ${
                isMeter ? (locale === "hi" ? "मी." : "m") : locale === "hi" ? "नग" : "pcs"
              })`
            : labels.outOfStock}
        </span>
      </div>

      <div className="space-y-2">
        <p className="text-xs font-medium tracking-wider text-[#292525]/70 uppercase">
          {locale === "hi" ? "विकल्प / साइज व रंग चुनें" : "Select Variant / Size & Colour"}
        </p>
        <div className="flex flex-wrap gap-2">
          {variants.map((v) => {
            const active = v.productVariantId === selected.productVariantId;
            return (
              <button
                key={v.productVariantId}
                type="button"
                aria-pressed={active}
                onClick={() => handleSelectVariant(v)}
                className={`flex min-h-11 items-center gap-2 border px-3.5 py-2 text-xs font-medium transition-colors ${
                  active
                    ? "border-[#651E35] bg-[#651E35] text-white"
                    : "border-[#B89A62]/50 bg-white text-[#292525] hover:border-[#651E35]"
                }`}
              >
                {v.colorHex && (
                  <span
                    className="inline-block h-3.5 w-3.5 rounded-full border border-black/20"
                    style={{ backgroundColor: v.colorHex }}
                  />
                )}
                <span>
                  {v.sizeCode ? `${v.sizeCode} · ` : ""}
                  {locale === "hi" && v.colorNameHi ? v.colorNameHi : v.colorNameEn}
                </span>
              </button>
            );
          })}
        </div>
        <p className="text-xs text-[#575050]">SKU: {selected.sku}</p>
        {(sizeOptions.length > 0 || isCustomizable) && (
          <div>
            <button
              type="button"
              aria-expanded={sizeGuideOpen}
              onClick={() => setSizeGuideOpen((prev) => !prev)}
              className="inline-flex min-h-11 items-center gap-1.5 text-xs font-medium text-[#651E35] underline underline-offset-4"
            >
              <Ruler className="h-3.5 w-3.5" />
              <span>
                {locale === "hi" ? "साइज व फिटिंग मार्गदर्शन" : "Size & Studio Fitting Guide"}
              </span>
            </button>
            {sizeGuideOpen && (
              <div className="mt-2 space-y-2 border border-[#B89A62]/40 bg-[#FAF7F0] p-3 text-xs text-[#292525]">
                {sizeOptions.length > 0 && (
                  <p>
                    {locale === "hi" ? "उपलब्ध साइज कोड:" : "Available variant sizes:"}{" "}
                    <strong>{sizeOptions.join(", ")}</strong>
                  </p>
                )}
                <p>
                  {locale === "hi"
                    ? "हर बेस्पोक व सेमी-स्टिच्ड परिधान की अंतिम फिटिंग आपकी माप पुस्तिका या इन-स्टोर ट्रायल के अनुसार की जाती है।"
                    : "Bespoke and customizable outfits are tailored to your personal Measurement Book profile and refined during your New Delhi studio fitting."}
                </p>
                <Link
                  href={`/${locale}/account?tab=measurements`}
                  className="inline-block font-semibold text-[#651E35] underline underline-offset-4"
                >
                  {locale === "hi"
                    ? "मेरी माप पुस्तिका देखें / अपडेट करें →"
                    : "Open Measurement Book →"}
                </Link>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="space-y-2">
        <p
          id="purchase-qty-label"
          className="block text-xs font-medium tracking-wider text-[#292525]/80 uppercase"
        >
          {isMeter ? labels.selectMeters : labels.selectPieces}
        </p>
        <div
          role="group"
          aria-labelledby="purchase-qty-label"
          className="inline-flex items-center border border-[#B89A62]/60 bg-white"
        >
          <button
            type="button"
            onClick={() => adjustQty(-1)}
            disabled={quantity <= selected.minOrderQuantity || selected.availableQuantity <= 0}
            className="h-11 w-11 text-lg font-medium disabled:opacity-40"
            aria-label={locale === "hi" ? "मात्रा घटाएं" : "Decrease quantity"}
          >
            −
          </button>
          <input
            type="number"
            aria-label={isMeter ? labels.selectMeters : labels.selectPieces}
            min={selected.minOrderQuantity}
            max={Math.max(selected.minOrderQuantity, selected.availableQuantity)}
            step={selected.stepQuantity > 0 ? selected.stepQuantity : 1}
            disabled={selected.availableQuantity <= 0}
            value={quantity}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v)) setQuantity(v);
            }}
            onBlur={(e) => handleDirectQtyInput(e.target.value)}
            className="h-11 w-20 bg-white text-center text-sm font-semibold text-[#292525]"
          />
          {isMeter && (
            <span className="pr-2 text-xs text-[#575050]">{locale === "hi" ? "मी." : "m"}</span>
          )}
          <button
            type="button"
            onClick={() => adjustQty(1)}
            disabled={quantity >= selected.availableQuantity || selected.availableQuantity <= 0}
            className="h-11 w-11 text-lg font-medium disabled:opacity-40"
            aria-label={locale === "hi" ? "मात्रा बढ़ाएं" : "Increase quantity"}
          >
            +
          </button>
        </div>
      </div>

      {isCustomizable && (
        <div className="space-y-1.5">
          <label
            htmlFor="customization-note"
            className="block text-xs font-medium tracking-wider text-[#292525]/70 uppercase"
          >
            {locale === "hi"
              ? "फिटिंग / कस्टमाइज़ेशन नोट (वैकल्पिक)"
              : "Fitting / Tailoring Note (Optional)"}
          </label>
          <textarea
            id="customization-note"
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={500}
            placeholder={
              locale === "hi"
                ? "उदा.: आस्तीन की लंबाई, ब्लाउज़ गला या ट्राई-डेट नोट..."
                : "e.g., blouse sleeve length, neckline note, or preferred trial date..."
            }
            className="w-full border border-[#B89A62]/50 bg-white px-3 py-2 text-sm text-[#292525]"
          />
        </div>
      )}

      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          onClick={handleAddToCart}
          aria-busy={busy}
          disabled={busy || selected.availableQuantity <= 0}
          className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 bg-[#651E35] px-6 text-sm font-medium text-white transition-colors hover:bg-[#4e1628] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <ShoppingBag className="h-4 w-4" />
          <span>{busy ? "..." : labels.addToCart}</span>
        </button>

        <button
          type="button"
          onClick={handleWishlist}
          disabled={wishlistBusy}
          aria-pressed={wishlistSaved}
          className="inline-flex min-h-12 items-center gap-2 border border-[#B89A62] bg-white px-4 text-xs font-medium text-[#292525] hover:bg-[#F2E9DC] disabled:opacity-50"
        >
          <Heart className={`h-4 w-4 text-[#651E35] ${wishlistSaved ? "fill-[#651E35]" : ""}`} />
          <span>{labels.addToWishlist}</span>
        </button>
      </div>

      {wishlistMsg && <p className="text-xs text-[#651E35]">{wishlistMsg}</p>}

      {statusMsg && (
        <div
          role={statusMsg.type === "err" ? "alert" : "status"}
          className={`border p-3 text-sm ${
            statusMsg.type === "ok"
              ? "border-[#B89A62] bg-[#F2E9DC] text-[#292525]"
              : "border-[#651E35] bg-[#651E35]/10 text-[#651E35]"
          }`}
        >
          <p className="flex items-center gap-2">
            {statusMsg.type === "ok" && (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#651E35]" />
            )}
            <span>{statusMsg.text}</span>
          </p>
          {statusMsg.type === "err" && (
            <button
              type="button"
              onClick={handleAddToCart}
              disabled={busy}
              className="mt-2 inline-flex min-h-9 items-center border border-[#651E35] bg-white px-3 text-xs font-semibold text-[#651E35] hover:bg-[#651E35] hover:text-white"
            >
              {locale === "hi" ? "पुनः प्रयास करें" : "Retry Add to Bag"}
            </button>
          )}
          {statusMsg.type === "ok" && (
            <Link
              href={`/${locale}/cart`}
              className="mt-2 inline-block text-xs font-semibold text-[#651E35] underline underline-offset-4"
            >
              {locale === "hi" ? "स्टूडियो पिकअप बैग देखें →" : "Go to Studio Pickup Bag →"}
            </Link>
          )}
          {statusMsg.type === "auth" && (
            <Link
              href={`/${locale}/auth/login?next=${encodeURIComponent(`/${locale}/products/${slug}`)}`}
              className="mt-2 inline-block text-xs font-semibold text-[#651E35] underline underline-offset-4"
            >
              {locale === "hi" ? "लॉगिन / पंजीकरण पेज पर जाएं →" : "Sign In / Register via OTP →"}
            </Link>
          )}
        </div>
      )}

      {/* Mobile sticky thumb-friendly purchase bar */}
      <div className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-between gap-3 border-t border-[#B89A62]/50 bg-[#FAF7F0]/95 px-4 py-2.5 shadow-[0_-4px_16px_rgba(41,37,37,0.08)] lg:hidden">
        <div className="min-w-0">
          <p className="truncate font-serif text-lg font-semibold text-[#651E35]">
            {priceText}
            {isMeter ? (locale === "hi" ? " / मी." : " / m") : ""}
          </p>
          <p className="truncate text-[11px] text-[#292525]/70">
            {selected.sizeCode ? `${selected.sizeCode} · ` : ""}
            {locale === "hi" && selected.colorNameHi ? selected.colorNameHi : selected.colorNameEn}
          </p>
        </div>
        <button
          type="button"
          onClick={handleAddToCart}
          disabled={busy || selected.availableQuantity <= 0}
          className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 bg-[#651E35] px-5 text-xs font-medium text-white uppercase disabled:cursor-not-allowed disabled:opacity-50"
        >
          <ShoppingBag className="h-4 w-4" />
          <span>{busy ? "..." : labels.addToCart}</span>
        </button>
      </div>
    </div>
  );
}
