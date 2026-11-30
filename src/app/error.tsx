"use client";

import Link from "next/link";

export default function GlobalErrorPage({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#FAF7F0] px-4 py-16 text-center text-[#292525]">
      <p className="text-xs font-semibold tracking-[0.22em] text-[#7A5C28] uppercase">
        Atelier Studio Notice
      </p>
      <h1 className="mt-3 font-serif text-3xl font-semibold sm:text-4xl">
        Something unexpected happened
      </h1>
      <p className="mt-3 max-w-md text-sm text-[#292525]/75">
        Please try refreshing this page or return to the boutique home page.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <button
          type="button"
          onClick={() => reset()}
          className="inline-flex min-h-11 items-center bg-[#651E35] px-6 text-xs font-medium tracking-wider text-white uppercase"
        >
          Try Again
        </button>
        <Link
          href="/en"
          className="inline-flex min-h-11 items-center border border-[#651E35] px-6 text-xs font-medium tracking-wider text-[#651E35] uppercase"
        >
          Return Home
        </Link>
      </div>
    </div>
  );
}
