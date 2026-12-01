import type { Metadata } from "next";
import Link from "next/link";
import { MapPin, Phone, Mail, Clock, ShieldCheck } from "lucide-react";
import { getMessages, pickLocalized, resolveLocale } from "@/frontend/lib/i18n";
import {
  formatPageMetadataAlternates,
  getSafeAppUrl,
  getSafeBusinessSettings,
} from "@/frontend/lib/storefront-data";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = resolveLocale(rawLocale);
  return {
    title: locale === "hi" ? "संपर्क एवं स्टूडियो पता" : "Contact & New Delhi Studio",
    alternates: formatPageMetadataAlternates(getSafeAppUrl(), "/contact", locale),
  };
}

export default async function ContactPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: rawLocale } = await params;
  const locale = resolveLocale(rawLocale);
  const m = getMessages(locale);
  const settings = await getSafeBusinessSettings();

  return (
    <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
      <div className="border-b border-[#B89A62]/30 pb-6">
        <p className="text-xs tracking-[0.2em] text-[#7A5C28] uppercase">
          {locale === "hi" ? "नई दिल्ली, भारत" : settings.city}
        </p>
        <h1 className="mt-2 font-serif text-3xl font-semibold text-[#292525] sm:text-5xl">
          {m.nav.contact}
        </h1>
      </div>

      <div className="mt-10 grid gap-8 lg:grid-cols-2">
        <div className="space-y-6 border border-[#B89A62]/35 bg-white p-8">
          <h2 className="font-serif text-2xl font-medium text-[#651E35]">
            {pickLocalized(locale, settings.brandNameEn, settings.brandNameHi)}
          </h2>
          <div className="space-y-4 text-sm text-[#292525]/85">
            <p className="flex items-start gap-3">
              <MapPin className="mt-0.5 h-5 w-5 shrink-0 text-[#651E35]" />
              <span>{pickLocalized(locale, settings.addressEn, settings.addressHi)}</span>
            </p>
            <p className="flex items-center gap-3">
              <Phone className="h-5 w-5 shrink-0 text-[#651E35]" />
              <a
                href={`tel:${settings.phone.replace(/[^\d+]/g, "")}`}
                className="underline-offset-4 hover:text-[#651E35] hover:underline"
              >
                {settings.phone}
              </a>
            </p>
            <p className="flex items-center gap-3">
              <Mail className="h-5 w-5 shrink-0 text-[#651E35]" />
              <a
                href={`mailto:${settings.supportEmail}`}
                className="underline-offset-4 hover:text-[#651E35] hover:underline"
              >
                {settings.supportEmail}
              </a>
            </p>
            <p className="flex items-center gap-3">
              <Clock className="h-5 w-5 shrink-0 text-[#651E35]" />
              <span>
                {locale === "hi"
                  ? "सोमवार – शनिवार: सुबह 11:00 – रात 8:00 IST (रविवार अवकाश)"
                  : "Monday – Saturday: 11:00 AM – 8:00 PM IST (Closed Sundays)"}
              </span>
            </p>
          </div>

          <div className="border border-[#B89A62]/40 bg-[#F2E9DC] p-4 text-xs text-[#292525]">
            <p className="flex items-center gap-2 font-semibold text-[#651E35]">
              <ShieldCheck className="h-4 w-4" />
              <span>{m.cart.pickupOnlyBadge}</span>
            </p>
            <p className="mt-1">{m.home.pickupPolicyNotice}</p>
          </div>
        </div>

        <div className="flex flex-col justify-between border border-[#B89A62]/35 bg-[#F2E9DC]/60 p-8">
          <div className="space-y-3">
            <h2 className="font-serif text-2xl font-medium text-[#292525]">
              {locale === "hi" ? "निजी परामर्श या कस्टम ब्रीफ बुक करें" : "Visit or Consult Online"}
            </h2>
            <p className="text-sm leading-relaxed text-[#292525]/80">
              {locale === "hi"
                ? "ट्रूसो परामर्श, फैब्रिक चयन या माप लेने के लिए पहले से समय आरक्षित करें।"
                : "Reserve an in-person bridal/tailoring appointment at our New Delhi boutique or schedule a private online video consultation."}
            </p>
          </div>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link
              href={`/${locale}/appointments`}
              className="inline-flex min-h-12 items-center bg-[#651E35] px-6 text-xs font-medium text-white uppercase"
            >
              {m.nav.appointments}
            </Link>
            <Link
              href={`/${locale}/custom-design-studio`}
              className="inline-flex min-h-12 items-center border border-[#651E35] bg-white px-6 text-xs font-medium text-[#651E35] uppercase"
            >
              {m.nav.studio}
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
