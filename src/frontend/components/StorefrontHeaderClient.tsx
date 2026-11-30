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
  const menuBtnRef = useRef<HTMLButtonElement | null>(null);
  const firstNavLinkRef = useRef<HTMLAnchorElement | null>(null);
  const otherLocale = locale === "en" ? "hi" : "en";

  useEffect(() => {
    if (!menuOpen) return;
    firstNavLinkRef.current?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenuOpen(false);
        menuBtnRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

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
          {links.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              className="whitespace-nowrap text-[13px] font-medium text-[#292525]/90 transition-colors hover:text-[#651E35] 2xl:text-sm"
            >
              {l.label}
            </Link>
          ))}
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
            aria-label={nav.cart}
            className="inline-flex h-11 items-center gap-1.5 bg-[#651E35] px-3 text-xs font-medium text-[#FAF7F0] transition-colors hover:bg-[#51162A] sm:px-3.5"
          >
            <ShoppingBag className="h-4 w-4 shrink-0" />
            <span className="hidden sm:inline">{nav.cart}</span>
          </Link>
        </div>
      </div>

      {menuOpen && (
        <nav
          id="mobile-storefront-nav"
          aria-label={locale === "hi" ? "मोबाइल नेविगेशन" : "Mobile navigation"}
          className="max-h-[calc(100dvh-7.5rem)] overflow-y-auto border-t border-[#B89A62]/30 bg-[#FAF7F0] px-4 py-3 xl:hidden"
        >
          <div className="grid grid-cols-1 gap-1 pb-6">
            {links.map((l, idx) => (
              <Link
                key={l.href}
                ref={idx === 0 ? firstNavLinkRef : undefined}
                href={l.href}
                onClick={() => setMenuOpen(false)}
                className="flex min-h-11 items-center border-b border-[#F2E9DC] px-2 text-sm font-medium text-[#292525] focus-visible:ring-2 focus-visible:ring-[#651E35] focus-visible:outline-none"
              >
                {l.label}
              </Link>
            ))}
            <Link
              href={`/${locale}/alterations-repairs`}
              onClick={() => setMenuOpen(false)}
              className="flex min-h-11 items-center border-b border-[#F2E9DC] px-2 text-sm font-medium text-[#292525]"
            >
              {nav.alterations}
            </Link>
            <Link
              href={`/${locale}/about-designer`}
              onClick={() => setMenuOpen(false)}
              className="flex min-h-11 items-center border-b border-[#F2E9DC] px-2 text-sm font-medium text-[#292525]"
            >
              {nav.about}
            </Link>
            <Link
              href={`/${locale}/reviews`}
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
              onClick={() => setMenuOpen(false)}
              className="flex min-h-11 items-center px-2 text-sm font-medium text-[#292525]"
            >
              {nav.faqs}
            </Link>
          </div>
        </nav>
      )}
    </header>
  );
}
