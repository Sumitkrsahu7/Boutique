"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { ChevronLeft, ChevronRight, X, ZoomIn } from "lucide-react";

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
  const [zoomOpen, setZoomOpen] = useState(false);
  const zoomBtnRef = useRef<HTMLButtonElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const galleryList = images.length > 0 ? images : null;
  const active = galleryList?.[selectedIndex] ?? galleryList?.[0];
  const activeSrc = active?.detailUrl ?? fallbackSrc;
  const activeAlt = active?.altText || fallbackAlt;

  useEffect(() => {
    if (!zoomOpen) return;
    closeBtnRef.current?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        setZoomOpen(false);
        zoomBtnRef.current?.focus();
      } else if (galleryList && galleryList.length > 1 && e.key === "ArrowRight") {
        setSelectedIndex((prev) => (prev + 1) % galleryList.length);
      } else if (galleryList && galleryList.length > 1 && e.key === "ArrowLeft") {
        setSelectedIndex((prev) => (prev - 1 + galleryList.length) % galleryList.length);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [zoomOpen, galleryList]);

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
        <button
          ref={zoomBtnRef}
          type="button"
          onClick={() => setZoomOpen(true)}
          aria-label={`Zoom image: ${activeAlt}`}
          className="absolute right-3 bottom-3 inline-flex min-h-11 items-center gap-1.5 border border-[#B89A62]/70 bg-[#FAF7F0]/95 px-3 text-xs font-medium text-[#292525] shadow-sm transition-colors hover:border-[#651E35] hover:text-[#651E35]"
        >
          <ZoomIn className="h-4 w-4" />
          <span className="hidden sm:inline">Zoom</span>
        </button>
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

      {zoomOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={activeAlt}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setZoomOpen(false);
              zoomBtnRef.current?.focus();
            }
          }}
        >
          <div className="relative flex max-h-[90dvh] w-full max-w-4xl flex-col items-center bg-[#FAF7F0] p-3 sm:p-5">
            <div className="flex w-full items-center justify-between gap-3 border-b border-[#B89A62]/30 pb-2">
              <p className="truncate text-xs font-medium text-[#292525]">{activeAlt}</p>
              <button
                ref={closeBtnRef}
                type="button"
                onClick={() => {
                  setZoomOpen(false);
                  zoomBtnRef.current?.focus();
                }}
                aria-label="Close zoomed preview"
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center border border-[#B89A62]/60 text-[#292525] hover:bg-[#F2E9DC]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="relative mt-3 aspect-[3/4] h-[72dvh] max-w-full overflow-hidden bg-[#F2E9DC]">
              <Image src={activeSrc} alt={activeAlt} fill sizes="90vw" className="object-contain" />
            </div>
            {galleryList && galleryList.length > 1 && (
              <div className="mt-3 flex items-center gap-3">
                <button
                  type="button"
                  onClick={() =>
                    setSelectedIndex((prev) => (prev - 1 + galleryList.length) % galleryList.length)
                  }
                  aria-label="Previous image"
                  className="inline-flex h-11 w-11 items-center justify-center border border-[#B89A62] bg-white text-[#292525] hover:bg-[#F2E9DC]"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="text-xs font-medium text-[#292525]">
                  {selectedIndex + 1} / {Math.min(8, galleryList.length)}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedIndex((prev) => (prev + 1) % galleryList.length)}
                  aria-label="Next image"
                  className="inline-flex h-11 w-11 items-center justify-center border border-[#B89A62] bg-white text-[#292525] hover:bg-[#F2E9DC]"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
