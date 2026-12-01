import Link from "next/link";
import type { ReactNode } from "react";
import { MapPin, Phone, Mail, Clock, ShieldCheck } from "lucide-react";
import { getMessages, pickLocalized, type Locale } from "@/frontend/lib/i18n";
import type {
  CategorySummary,
  PublicBusinessSettings,
} from "@/database/repositories/storefront.repository";
import { StorefrontHeaderClient } from "@/frontend/components/StorefrontHeaderClient";

interface StorefrontShellProps {
  locale: Locale;
  settings: PublicBusinessSettings;
  categories: CategorySummary[];
  children: ReactNode;
}

export function StorefrontShell({ locale, settings, categories, children }: StorefrontShellProps) {
  const m = getMessages(locale);
  const brandName = pickLocalized(locale, settings.brandNameEn, settings.brandNameHi);
  const announcement = pickLocalized(
    locale,
    settings.announcementBarEn ?? m.brand.pickupBanner,
    settings.announcementBarHi ?? m.brand.pickupBanner,
  );
  const address = pickLocalized(locale, settings.addressEn, settings.addressHi);
  const garmentCategories = categories.filter((c) => c.categoryType === "GARMENT");

  return (
    <div lang={locale} className="flex min-h-screen flex-col bg-[#FAF7F0] text-[#292525]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:bg-[#651E35] focus:px-4 focus:py-2 focus:text-white"
      >
        {locale === "hi" ? "मुख्य सामग्री पर जाएं" : "Skip to content"}
      </a>

      <StorefrontHeaderClient
        locale={locale}
        brandName={brandName}
        announcement={announcement}
        nav={m.nav}
      />

      <main id="main-content" tabIndex={-1} className="flex-1 focus:outline-none">
        {children}
      </main>

      <footer className="border-t border-[#B89A62]/30 bg-[#292525] text-[#FAF7F0]">
        <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 sm:px-6 md:grid-cols-2 lg:grid-cols-4 lg:px-8">
          <div className="space-y-4">
            <div>
              <p className="font-serif text-2xl font-semibold text-[#FAF7F0]">{brandName}</p>
              <p className="mt-1 text-xs tracking-widest text-[#B89A62] uppercase">
                {pickLocalized(locale, settings.taglineEn, settings.taglineHi)}
              </p>
            </div>
            <div className="space-y-2 text-sm text-[#FAF7F0]/85">
              <p className="flex items-start gap-2">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#B89A62]" />
                <span>{address}</span>
              </p>
              <p className="flex items-center gap-2">
                <Phone className="h-4 w-4 shrink-0 text-[#B89A62]" />
                <a
                  href={`tel:${settings.phone.replace(/[^\d+]/g, "")}`}
                  className="underline-offset-4 hover:text-[#FAF7F0] hover:underline"
                >
                  {settings.phone}
                </a>
              </p>
              <p className="flex items-center gap-2">
                <Mail className="h-4 w-4 shrink-0 text-[#B89A62]" />
                <a
                  href={`mailto:${settings.supportEmail}`}
                  className="underline-offset-4 hover:text-[#FAF7F0] hover:underline"
                >
                  {settings.supportEmail}
                </a>
              </p>
              <p className="flex items-center gap-2">
                <Clock className="h-4 w-4 shrink-0 text-[#B89A62]" />
                <span>
                  {locale === "hi"
                    ? "सोम – शनि · सुबह 11:00 – रात 8:00 IST (रविवार अवकाश)"
                    : "Mon – Sat · 11:00 AM – 8:00 PM IST (Sunday Closed)"}
                </span>
              </p>
            </div>
          </div>

          <div>
            <h2 className="font-serif text-lg font-medium text-[#B89A62]">
              {m.footer.collectionsHeading}
            </h2>
            <ul className="mt-4 space-y-2 text-sm text-[#FAF7F0]/80">
              {garmentCategories.slice(0, 7).map((cat) => (
                <li key={cat.categoryId}>
                  <Link
                    href={`/${locale}/collections/${cat.slug}`}
                    className="hover:text-[#B89A62]"
                  >
                    {pickLocalized(locale, cat.nameEn, cat.nameHi)}
                  </Link>
                </li>
              ))}
              <li>
                <Link href={`/${locale}/fabrics`} className="hover:text-[#B89A62]">
                  {m.nav.fabrics}
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h2 className="font-serif text-lg font-medium text-[#B89A62]">
              {m.footer.studioHeading}
            </h2>
            <ul className="mt-4 space-y-2 text-sm text-[#FAF7F0]/80">
              <li>
                <Link href={`/${locale}/custom-design-studio`} className="hover:text-[#B89A62]">
                  {m.nav.studio}
                </Link>
              </li>
              <li>
                <Link href={`/${locale}/custom-tailoring`} className="hover:text-[#B89A62]">
                  {m.nav.tailoring}
                </Link>
              </li>
              <li>
                <Link href={`/${locale}/alterations-repairs`} className="hover:text-[#B89A62]">
                  {m.nav.alterations}
                </Link>
              </li>
              <li>
                <Link href={`/${locale}/appointments`} className="hover:text-[#B89A62]">
                  {m.nav.appointments}
                </Link>
              </li>
              <li>
                <Link href={`/${locale}/lookbook`} className="hover:text-[#B89A62]">
                  {m.nav.lookbook}
                </Link>
              </li>
              <li>
                <Link href={`/${locale}/about-designer`} className="hover:text-[#B89A62]">
                  {m.nav.about}
                </Link>
              </li>
              <li>
                <Link href={`/${locale}/reviews`} className="hover:text-[#B89A62]">
                  {m.nav.reviews}
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h2 className="font-serif text-lg font-medium text-[#B89A62]">
              {m.footer.policiesHeading}
            </h2>
            <ul className="mt-4 space-y-2 text-sm text-[#FAF7F0]/80">
              <li>
                <Link href={`/${locale}/account`} className="hover:text-[#B89A62]">
                  {m.nav.account}
                </Link>
              </li>
              <li>
                <Link href={`/${locale}/faqs`} className="hover:text-[#B89A62]">
                  {m.nav.faqs}
                </Link>
              </li>
              <li>
                <Link href={`/${locale}/contact`} className="hover:text-[#B89A62]">
                  {m.nav.contact}
                </Link>
              </li>
              <li>
                <Link href={`/${locale}/legal/privacy-policy`} className="hover:text-[#B89A62]">
                  {m.footer.privacyPolicy}
                </Link>
              </li>
              <li>
                <Link
                  href={`/${locale}/legal/terms-and-conditions`}
                  className="hover:text-[#B89A62]"
                >
                  {m.footer.terms}
                </Link>
              </li>
              <li>
                <Link
                  href={`/${locale}/legal/cancellation-refund-policy`}
                  className="hover:text-[#B89A62]"
                >
                  {m.footer.cancellationRefund}
                </Link>
              </li>
            </ul>
            <div className="mt-5 border border-[#B89A62]/30 bg-[#FAF7F0]/5 p-3 text-xs text-[#FAF7F0]/80">
              <p className="flex items-center gap-1.5 font-medium text-[#B89A62]">
                <ShieldCheck className="h-4 w-4" />
                <span>{locale === "hi" ? "केवल इन-स्टोर पिकअप" : "In-Store Pickup Only"}</span>
              </p>
              <p className="mt-1">{m.footer.pickupOnlyFooter}</p>
            </div>
          </div>
        </div>

        <div className="border-t border-[#FAF7F0]/15 px-4 py-4 text-center text-xs text-[#FAF7F0]/80">
          {brandName} · {locale === "hi" ? "नई दिल्ली, भारत" : settings.city}
          {settings.gstin
            ? ` · GSTIN: ${settings.gstin}`
            : locale === "hi"
              ? " · GSTIN एडमिन सेटिंग्स द्वारा प्रबंधनीय"
              : " · GSTIN configurable in Admin Settings"}
        </div>
      </footer>
    </div>
  );
}
