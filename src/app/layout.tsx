import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { Cormorant_Garamond, DM_Sans, Noto_Sans_Devanagari } from "next/font/google";
import { getEnv } from "@/backend/config/env";
import "./globals.css";

const cormorant = Cormorant_Garamond({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-cormorant",
  display: "swap",
});

const dmSans = DM_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-dm-sans",
  display: "swap",
});

const notoDevanagari = Noto_Sans_Devanagari({
  subsets: ["devanagari"],
  weight: ["400", "600"],
  variable: "--font-devanagari",
  display: "swap",
  preload: false,
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#FAF7F0",
};

export async function generateMetadata(): Promise<Metadata> {
  let metadataBase: URL | undefined;
  try {
    metadataBase = new URL(getEnv().APP_URL);
  } catch {
    metadataBase = undefined;
  }
  return {
    metadataBase,
    title: "Bespoke Couture & Custom Tailoring Studio · New Delhi",
    description:
      "Premium women's fashion boutique, bespoke bridal couture, custom tailoring, handloom fabrics, and private consultations in New Delhi.",
  };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const hdrs = await headers();
  const locale = hdrs.get("x-boutique-locale") === "hi" ? "hi" : "en";
  const fontClasses =
    locale === "hi"
      ? `${cormorant.variable} ${dmSans.variable} ${notoDevanagari.variable}`
      : `${cormorant.variable} ${dmSans.variable}`;

  return (
    <html lang={locale} data-scroll-behavior="smooth" className={fontClasses}>
      <body className="min-h-screen bg-[#FAF7F0] text-[#292525] selection:bg-[#651E35] selection:text-white">
        {children}
      </body>
    </html>
  );
}
