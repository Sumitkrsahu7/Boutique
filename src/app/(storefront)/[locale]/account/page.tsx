import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getMessages, pickLocalized, resolveLocale } from "@/frontend/lib/i18n";
import { getSafeBusinessSettings } from "@/frontend/lib/storefront-data";
import { getCustomerSession } from "@/backend/auth/session";
import { CustomerAccountClient } from "@/frontend/features/account/CustomerAccountClient";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = resolveLocale(rawLocale);
  return {
    title: locale === "hi" ? "मेरा खाता" : "My Account",
    robots: { index: false, follow: false },
  };
}

export default async function CustomerAccountPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { locale: rawLocale } = await params;
  const sp = await searchParams;
  const locale = resolveLocale(rawLocale);
  const session = await getCustomerSession().catch(() => null);

  if (!session) {
    redirect(`/${locale}/auth/login?next=${encodeURIComponent(`/${locale}/account`)}`);
  }

  const [m, settings] = [getMessages(locale), await getSafeBusinessSettings()];

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
      <div className="border-b border-[#B89A62]/30 pb-5">
        <p className="text-xs tracking-[0.2em] text-[#7A5C28] uppercase">
          {pickLocalized(locale, settings.brandNameEn, settings.brandNameHi)}
        </p>
        <h1 className="mt-1 font-serif text-3xl font-semibold text-[#292525] sm:text-4xl">
          {m.nav.account}
        </h1>
      </div>

      <div className="mt-6">
        <CustomerAccountClient
          locale={locale}
          brandName={pickLocalized(locale, settings.brandNameEn, settings.brandNameHi)}
          initialTab={sp.tab ?? "orders"}
        />
      </div>
    </div>
  );
}
