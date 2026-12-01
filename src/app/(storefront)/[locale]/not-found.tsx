import Link from "next/link";

export default function LocaleNotFound() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-20 text-center">
      <p className="text-xs font-semibold tracking-[0.2em] text-[#7A5C28] uppercase">404</p>
      <h1 className="mt-3 font-serif text-4xl font-semibold text-[#292525]">
        Collection or Page Not Found · पृष्ठ उपलब्ध नहीं है
      </h1>
      <p className="mt-4 text-sm leading-relaxed text-[#575050]">
        The requested garment, fabric, or boutique page may have been archived or moved. Explore our
        active curated collections below.
      </p>
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        <Link
          href="/en/collections"
          className="inline-flex min-h-11 items-center bg-[#651E35] px-6 text-xs font-medium tracking-wider text-white uppercase hover:bg-[#4e1628]"
        >
          Browse Collections (EN)
        </Link>
        <Link
          href="/hi/collections"
          className="inline-flex min-h-11 items-center border border-[#651E35] bg-white px-6 text-xs font-medium text-[#651E35] hover:bg-[#F2E9DC]"
        >
          संग्रह देखें (हिन्दी)
        </Link>
      </div>
    </div>
  );
}
