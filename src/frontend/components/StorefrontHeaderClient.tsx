"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Menu, ShoppingBag, User, Heart, X } from "lucide-react";
import type { Locale, Messages } from "@/frontend/lib/i18n";

interface StorefrontHeaderClientProps {
  locale: Locale;
  brandName: string;
  announcement: string;
  nav: Messages["nav"];
}

function LanguageSwitchLink({ locale, label }: { locale: Locale; label: string }) {
  const pathname = usePathname() || `/${locale}`;
  const searchParams = useSearchParams();
  const otherLocale = locale === "en" ? "hi" : "en";

  const switchedPath =
    pathname === `/${locale}` || pathname.startsWith(`/${locale}/`)
      ? `/${otherLocale}${pathname.slice(locale.length + 1)}`
      : `/${otherLocale}`;
  const qs = searchParams.toString();
  const href = qs ? `${switchedPath}?${qs}` : switchedPath;

  return (
    <Link
      href={href}
      hrefLang={otherLocale === "hi" ? "hi-IN" : "en-IN"}
      className="inline-flex min-h-11 items-center border border-[#B89A62]/60 px-2.5 py-2 text-xs font-medium text-[#651E35] transition-colors hover:bg-[#F2E9DC] sm:px-3"
    >
      {label}
    </Link>
  );
}

export function StorefrontHeaderClient({
  locale,
  brandName,
  announcement,
  nav,
}: StorefrontHeaderClientProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [bagCount, setBagCount] = useState<number | null>(null);
  const pathname = usePathname() || `/${locale}`;
  const menuBtnRef = useRef<HTMLButtonElement | null>(null);
  const drawerRef = useRef<HTMLElement | null>(null);
  const firstNavLinkRef = useRef<HTMLAnchorElement | null>(null);
  const prevMenuOpenRef = useRef(false);
  const otherLocale = locale === "en" ? "hi" : "en";

  useEffect(() => {
    function syncStoredCount() {
      try {
        const raw = window.sessionStorage.getItem("boutique_bag_count");
        if (raw !== null) {
          const parsed = Number(raw);
          if (Number.isInteger(parsed) && parsed >= 0) setBagCount(parsed);
        }
      } catch {
        // ignore storage errors
      }
    }
    function onBagCount(e: Event) {
      const detail = (e as CustomEvent<{ count?: number }>).detail;
      if (typeof detail?.count === "number" && detail.count >= 0) {
        setBagCount(detail.count);
        try {
          window.sessionStorage.setItem("boutique_bag_count", String(detail.count));
        } catch {
          // ignore
        }
      }
    }
    syncStoredCount();
    window.addEventListener("boutique:bag-count", onBagCount);
    return () => window.removeEventListener("boutique:bag-count", onBagCount);
  }, []);

  useEffect(() => {
    if (!menuOpen) {
      if (prevMenuOpenRef.current) {
        menuBtnRef.current?.focus();
      }
      prevMenuOpenRef.current = false;
      return;
    }
    prevMenuOpenRef.current = true;
    firstNavLinkRef.current?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setMenuOpen(false);
        return;
      }
      if (e.key === "Tab" && drawerRef.current) {
        const focusables = Array.from(
          drawerRef.current.querySelectorAll<HTMLElement>("a[href], button:not([disabled])"),
        );
        if (focusables.length === 0) return;
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  const isActivePath = (href: string) => pathname === href || pathname.startsWith(`${href}/`);

  const links = [
    { href: `/${locale}/collections`, label: nav.collections },
    { href: `/${locale}/fabrics`, label: nav.fabrics },
    { href: `/${locale}/custom-tailoring`, label: nav.tailoring },
    { href: `/${locale}/custom-design-studio`, label: nav.studio },
    { href: `/${locale}/appointments`, label: nav.appointments },
    { href: `/${locale}/lookbook`, label: nav.lookbook },
    { href: `/${locale}/contact`, label: nav.contact },
  ];

  return (
    <header className="sticky top-0 z-40 border-b border-[#B89A62]/35 bg-[#FAF7F0]/[0.98]">
      <div className="bg-[#651E35] px-3 py-2 text-center text-[11px] leading-snug tracking-wide text-[#FAF7F0] sm:px-4 sm:text-xs">
        {announcement}
      </div>

      <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-3 py-2.5 sm:gap-4 sm:px-6 sm:py-3.5 lg:px-8">
        <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3 xl:flex-none xl:shrink-0">
          <button
            ref={menuBtnRef}
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center border border-[#B89A62]/50 text-[#292525] focus-visible:ring-2 focus-visible:ring-[#651E35] focus-visible:outline-none xl:hidden"
            aria-label={
              locale === "hi" ? "नेविगेशन मेनू खोलें या बंद करें" : "Toggle navigation menu"
            }
            aria-expanded={menuOpen}
            aria-controls="mobile-storefront-nav"
          >
            {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>

          <Link href={`/${locale}`} className="flex min-w-0 flex-col">
            <span className="truncate font-serif text-lg font-semibold tracking-wide text-[#651E35] sm:text-xl">
              {brandName}
            </span>
            <span className="truncate text-[10px] font-semibold tracking-[0.18em] text-[#7A5C28] uppercase">
              {locale === "hi" ? "नई दिल्ली कॉउचर स्टूडियो" : "New Delhi Couture"}
            </span>
          </Link>
        </div>

        <nav
          aria-label={locale === "hi" ? "मुख्य नेविगेशन" : "Primary navigation"}
          className="hidden items-center gap-3.5 xl:flex 2xl:gap-5"
        >
          {links.map((l) => {
            const active = isActivePath(l.href);
            return (
              <Link
                key={l.href}
                href={l.href}
                aria-current={active ? "page" : undefined}
                className={`whitespace-nowrap text-[13px] font-medium transition-colors hover:text-[#651E35] 2xl:text-sm ${
                  active
                    ? "text-[#651E35] underline decoration-[#B89A62] decoration-2 underline-offset-8"
                    : "text-[#292525]/90"
                }`}
              >
                {l.label}
              </Link>
            );
          })}
        </nav>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
          <Suspense
            fallback={
              <Link
                href={`/${otherLocale}`}
                className="inline-flex min-h-11 items-center border border-[#B89A62]/60 px-2.5 py-2 text-xs font-medium text-[#651E35]"
              >
                {nav.switchLanguage}
              </Link>
            }
          >
            <LanguageSwitchLink locale={locale} label={nav.switchLanguage} />
          </Suspense>

          <Link
            href={`/${locale}/account`}
            aria-label={nav.account}
            aria-current={isActivePath(`/${locale}/account`) ? "page" : undefined}
            className="inline-flex h-11 w-11 items-center justify-center rounded-full text-[#292525] hover:bg-[#F2E9DC]"
          >
            <User className="h-5 w-5" />
          </Link>
          <Link
            href={`/${locale}/account?tab=wishlist`}
            aria-label={nav.wishlist}
            className="hidden h-11 w-11 items-center justify-center rounded-full text-[#292525] hover:bg-[#F2E9DC] sm:inline-flex"
          >
            <Heart className="h-5 w-5" />
          </Link>
          <Link
            href={`/${locale}/cart`}
            aria-label={bagCount && bagCount > 0 ? `${nav.cart} (${bagCount})` : nav.cart}
            aria-current={isActivePath(`/${locale}/cart`) ? "page" : undefined}
            className="inline-flex h-11 items-center gap-1.5 bg-[#651E35] px-3 text-xs font-medium text-[#FAF7F0] transition-colors hover:bg-[#4e1628] sm:px-3.5"
          >
            <ShoppingBag className="h-4 w-4 shrink-0" />
            <span className="hidden sm:inline">{nav.cart}</span>
            {bagCount !== null && bagCount > 0 && (
              <span className="inline-flex min-w-5 items-center justify-center bg-[#FAF7F0] px-1 text-[10px] font-bold text-[#651E35]">
                {bagCount}
              </span>
            )}
          </Link>
        </div>
      </div>

      {menuOpen && (
        <div
          className="fixed inset-x-0 bottom-0 top-[7.25rem] z-30 bg-black/40 xl:hidden"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMenuOpen(false);
          }}
        >
          <nav
            ref={drawerRef}
            id="mobile-storefront-nav"
            aria-label={locale === "hi" ? "मोबाइल नेविगेशन" : "Mobile navigation"}
            className="max-h-[calc(100dvh-7.5rem)] overflow-y-auto border-t border-[#B89A62]/30 bg-[#FAF7F0] px-4 py-3 shadow-xl"
          >
            <div className="grid grid-cols-1 gap-1 pb-6">
              {links.map((l, idx) => (
                <Link
                  key={l.href}
                  ref={idx === 0 ? firstNavLinkRef : undefined}
                  href={l.href}
                  aria-current={isActivePath(l.href) ? "page" : undefined}
                  onClick={() => setMenuOpen(false)}
                  className="flex min-h-11 items-center border-b border-[#F2E9DC] px-2 text-sm font-medium text-[#292525] focus-visible:ring-2 focus-visible:ring-[#651E35] focus-visible:outline-none"
                >
                  {l.label}
                </Link>
              ))}
              <Link
                href={`/${locale}/alterations-repairs`}
                aria-current={isActivePath(`/${locale}/alterations-repairs`) ? "page" : undefined}
                onClick={() => setMenuOpen(false)}
                className="flex min-h-11 items-center border-b border-[#F2E9DC] px-2 text-sm font-medium text-[#292525]"
              >
                {nav.alterations}
              </Link>
              <Link
                href={`/${locale}/about-designer`}
                aria-current={isActivePath(`/${locale}/about-designer`) ? "page" : undefined}
                onClick={() => setMenuOpen(false)}
                className="flex min-h-11 items-center border-b border-[#F2E9DC] px-2 text-sm font-medium text-[#292525]"
              >
                {nav.about}
              </Link>
              <Link
                href={`/${locale}/reviews`}
                aria-current={isActivePath(`/${locale}/reviews`) ? "page" : undefined}
                onClick={() => setMenuOpen(false)}
                className="flex min-h-11 items-center border-b border-[#F2E9DC] px-2 text-sm font-medium text-[#292525]"
              >
                {nav.reviews}
              </Link>
              <Link
                href={`/${locale}/account?tab=wishlist`}
                onClick={() => setMenuOpen(false)}
                className="flex min-h-11 items-center border-b border-[#F2E9DC] px-2 text-sm font-medium text-[#292525]"
              >
                {nav.wishlist}
              </Link>
              <Link
                href={`/${locale}/faqs`}
                aria-current={isActivePath(`/${locale}/faqs`) ? "page" : undefined}
                onClick={() => setMenuOpen(false)}
                className="flex min-h-11 items-center px-2 text-sm font-medium text-[#292525]"
              >
                {nav.faqs}
              </Link>
            </div>
          </nav>
        </div>
      )}
    </header>
  );
}
