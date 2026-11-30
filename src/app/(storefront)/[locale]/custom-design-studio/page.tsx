import type { Metadata } from "next";
import { getEnv } from "@/backend/config/env";
import { getMessages, resolveLocale } from "@/frontend/lib/i18n";
import { formatPageMetadataAlternates } from "@/frontend/lib/storefront-data";
import { getCustomerSession } from "@/backend/auth/session";
import { listCustomerMeasurements } from "@/database/repositories/measurements.repository";
import { DesignStudioClient } from "@/frontend/features/studio/DesignStudioClient";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = resolveLocale(rawLocale);
  return {
    title: locale === "hi" ? "कस्टम डिज़ाइन स्टूडियो" : "Custom Design Studio",
    alternates: formatPageMetadataAlternates(getEnv().APP_URL, "/custom-design-studio", locale),
  };
}

export default async function CustomDesignStudioPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale: rawLocale } = await params;
  const locale = resolveLocale(rawLocale);
  const m = getMessages(locale);
  const session = await getCustomerSession().catch(() => null);
  const rawMeasurements = session
    ? await listCustomerMeasurements(session.customerProfileId).catch(() => [])
    : [];
  const initialMeasurements = rawMeasurements.map((mp) => ({
    MeasurementProfileId: Number(mp.MeasurementProfileId),
    GarmentType: mp.GarmentType,
    ProfileLabel: mp.ProfileLabel,
    Unit: mp.Unit,
  }));

  return (
    <div className="mx-auto max-w-5xl px-4 py-12 sm:px-6 lg:px-8">
      <div className="border-b border-[#B89A62]/30 pb-6">
        <p className="text-xs tracking-[0.2em] text-[#7A5C28] uppercase">{m.brand.madeInDelhi}</p>
        <h1 className="mt-2 font-serif text-3xl font-semibold text-[#292525] sm:text-5xl">
          {m.studio.title}
        </h1>
        <p className="mt-3 max-w-3xl text-sm leading-relaxed text-[#292525]/80 sm:text-base">
          {m.studio.subtitle}
        </p>
        <p className="mt-3 border-l-2 border-[#651E35] pl-3 text-xs font-medium text-[#651E35]">
          {m.studio.advanceNote}
        </p>
      </div>

      <div className="mt-8">
        <DesignStudioClient
          locale={locale}
          initialAuthenticated={Boolean(session)}
          initialMeasurements={initialMeasurements}
        />
      </div>
    </div>
  );
}
