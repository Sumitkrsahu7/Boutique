import type { Metadata } from "next";
import { getEnv } from "@/backend/config/env";
import { getMessages, resolveLocale } from "@/frontend/lib/i18n";
import { formatPageMetadataAlternates } from "@/frontend/lib/storefront-data";
import { getCachedServices } from "@/database/repositories/storefront.repository";
import { AppointmentBookingClient } from "@/frontend/features/appointments/AppointmentBookingClient";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = resolveLocale(rawLocale);
  return {
    title: locale === "hi" ? "अपॉइंटमेंट बुक करें" : "Book Studio or Video Appointment",
    alternates: formatPageMetadataAlternates(getEnv().APP_URL, "/appointments", locale),
  };
}

export default async function AppointmentsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale: rawLocale } = await params;
  const locale = resolveLocale(rawLocale);
  const m = getMessages(locale);
  const services = await getCachedServices().catch(() => []);

  return (
    <div className="mx-auto max-w-5xl px-4 py-12 sm:px-6 lg:px-8">
      <div className="border-b border-[#B89A62]/30 pb-6">
        <p className="text-xs tracking-[0.2em] text-[#7A5C28] uppercase">
          {locale === "hi" ? "IST समय क्षेत्र · नई दिल्ली" : "Asia/Kolkata (IST) · New Delhi"}
        </p>
        <h1 className="mt-2 font-serif text-3xl font-semibold text-[#292525] sm:text-5xl">
          {m.appointments.title}
        </h1>
        <p className="mt-3 max-w-3xl text-sm text-[#292525]/80 sm:text-base">
          {m.appointments.subtitle}
        </p>
      </div>

      <div className="mt-8">
        <AppointmentBookingClient
          locale={locale}
          services={services.map((s) => ({
            serviceId: s.serviceId,
            nameEn: s.nameEn,
            nameHi: s.nameHi,
          }))}
        />
      </div>
    </div>
  );
}
