"use client";

import Link from "next/link";
import { useParams } from "next/navigation";

export default function StorefrontErrorPage({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const params = useParams<{ locale?: string }>();
  const locale = params?.locale === "hi" ? "hi" : "en";

  return (
    <div className="mx-auto flex min-h-[55vh] max-w-2xl flex-col items-center justify-center px-4 py-16 text-center">
      <p className="text-xs font-semibold tracking-[0.2em] text-[#7A5C28] uppercase">
        {locale === "hi" ? "स्टूडियो सूचना" : "Studio Notice"}
      </p>
      <h1 className="mt-3 font-serif text-3xl font-semibold text-[#292525]">
        {locale === "hi" ? "यह पृष्ठ लोड नहीं हो सका" : "We could not load this page"}
      </h1>
      <p className="mt-2 text-sm text-[#292525]/75">
        {locale === "hi"
          ? "कृपया पुनः प्रयास करें या मुख्य कैटलॉग पर लौटें।"
          : "Please retry in a moment or continue browsing our New Delhi couture collection."}
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <button
          type="button"
          onClick={() => reset()}
          className="inline-flex min-h-11 items-center bg-[#651E35] px-6 text-xs font-medium text-white uppercase"
        >
          {locale === "hi" ? "पुनः प्रयास करें" : "Try Again"}
        </button>
        <Link
          href={`/${locale}/collections`}
          className="inline-flex min-h-11 items-center border border-[#651E35] px-6 text-xs font-medium text-[#651E35] uppercase"
        >
          {locale === "hi" ? "कलेक्शन देखें" : "View Collections"}
        </Link>
      </div>
    </div>
  );
}
