"use client";

import { useState } from "react";
import Image from "next/image";

export interface ProductGalleryImage {
  productImageId: number;
  thumbnailUrl: string;
  cardUrl: string;
  detailUrl: string;
  altText: string;
}

interface ProductGalleryClientProps {
  images: ProductGalleryImage[];
  fallbackSrc: string;
  fallbackAlt: string;
}

export function ProductGalleryClient({
  images,
  fallbackSrc,
  fallbackAlt,
}: ProductGalleryClientProps) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const active = images[selectedIndex] ?? images[0];
  const activeSrc = active?.detailUrl ?? fallbackSrc;
  const activeAlt = active?.altText || fallbackAlt;

  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="relative aspect-[3/4] w-full overflow-hidden border border-[#B89A62]/30 bg-[#F2E9DC]">
        <Image
          src={activeSrc}
          alt={activeAlt}
          fill
          priority
          sizes="(max-width: 1024px) 100vw, 50vw"
          className="object-cover"
        />
      </div>

      {images.length > 1 && (
        <div
          role="group"
          aria-label="Product image gallery thumbnails"
          className="grid grid-cols-4 gap-2.5 sm:gap-3"
        >
          {images.slice(0, 8).map((im, idx) => {
            const isSelected = idx === selectedIndex;
            return (
              <button
                key={im.productImageId}
                type="button"
                onClick={() => setSelectedIndex(idx)}
                aria-pressed={isSelected}
                aria-label={`${fallbackAlt} — view ${idx + 1}`}
                className={`relative aspect-[3/4] min-h-11 overflow-hidden border bg-[#F2E9DC] transition-all focus-visible:ring-2 focus-visible:ring-[#651E35] focus-visible:outline-none ${
                  isSelected
                    ? "border-[#651E35] ring-2 ring-[#651E35]/40"
                    : "border-[#B89A62]/30 opacity-85 hover:opacity-100"
                }`}
              >
                <Image
                  src={im.thumbnailUrl}
                  alt={im.altText || fallbackAlt}
                  fill
                  sizes="160px"
                  className="object-cover"
                />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
