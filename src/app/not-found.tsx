import Link from "next/link";

export default function RootNotFoundPage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#FAF7F0] px-4 py-16 text-center text-[#292525]">
      <p className="text-xs font-semibold tracking-[0.22em] text-[#7A5C28] uppercase">404</p>
      <h1 className="mt-3 font-serif text-3xl font-semibold sm:text-5xl">Page Not Found</h1>
      <p className="mt-3 max-w-md text-sm text-[#292525]/75">
        The bespoke creation or studio page you are looking for is unavailable.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <Link
          href="/en"
          className="inline-flex min-h-11 items-center bg-[#651E35] px-6 text-xs font-medium tracking-wider text-white uppercase"
        >
          Explore Boutique
        </Link>
        <Link
          href="/hi"
          className="inline-flex min-h-11 items-center border border-[#B89A62] px-6 text-xs font-medium tracking-wider text-[#651E35] uppercase"
        >
          हिन्दी संस्करण
        </Link>
      </div>
    </div>
  );
}
