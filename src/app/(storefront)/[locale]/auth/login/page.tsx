import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { resolveLocale } from "@/frontend/lib/i18n";
import { getCustomerSession } from "@/backend/auth/session";
import { getOAuthCapabilities } from "@/backend/auth/oauth";
import { CustomerOtpAuthClient } from "@/frontend/features/auth/CustomerOtpAuthClient";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = resolveLocale(rawLocale);
  return {
    title: locale === "hi" ? "ग्राहक लॉगिन" : "Client Sign In",
    robots: { index: false, follow: false },
  };
}

export default async function CustomerLoginPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ next?: string }>;
}) {
  const { locale: rawLocale } = await params;
  const sp = await searchParams;
  const locale = resolveLocale(rawLocale);
  const session = await getCustomerSession().catch(() => null);

  if (session) {
    redirect(`/${locale}/account`);
  }

  const oauthCaps = getOAuthCapabilities();

  return (
    <div className="mx-auto max-w-4xl px-4 py-14 sm:px-6 lg:px-8">
      <div className="mb-8 text-center">
        <p className="text-xs tracking-[0.2em] text-[#7A5C28] uppercase">
          {locale === "hi" ? "नई दिल्ली कॉउचर स्टूडियो" : "New Delhi Couture Studio"}
        </p>
        <h1 className="mt-2 font-serif text-3xl font-semibold text-[#292525] sm:text-4xl">
          {locale === "hi" ? "ग्राहक पोर्टल प्रवेश" : "Client Portal Sign In"}
        </h1>
      </div>

      <CustomerOtpAuthClient
        locale={locale}
        nextPath={sp.next ?? `/${locale}/account`}
        oauthCapabilities={oauthCaps}
      />
    </div>
  );
}
