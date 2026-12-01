"use client";

import { useCallback, useEffect, useState } from "react";
import { formatInr, parseInrToPaise } from "@/shared/utils/money";
import { ConfirmDialog } from "@/frontend/components/ui/ConfirmDialog";

export interface CatalogMetaState {
  services: Array<{
    ServiceId: number;
    PricingMode: string;
    NameEn: string;
    BasePrice: number | null;
  }>;
  coupons: Array<{
    CouponId: number;
    Code: string;
    DiscountType: string;
    DiscountValue: number;
    IsActive: boolean;
  }>;
  reviews: Array<{
    ReviewId: number;
    FullName: string;
    Rating: number;
    Title: string;
    ModerationStatus: string;
  }>;
}

interface AdminProductRow {
  ProductId: number;
  CategoryId: number;
  Slug: string;
  SkuPrefix: string;
  ProductType: "READY_MADE" | "DESIGNER_OUTFIT" | "FABRIC_MATERIAL";
  NameEn: string;
  NameHi: string;
  ShortDescriptionEn: string | null;
  ShortDescriptionHi: string | null;
  DescriptionEn: string;
  DescriptionHi: string;
  FabricEn: string | null;
  FabricHi: string | null;
  StartingPrice: number;
  TaxRatePercent: number;
  Status: "DRAFT" | "PUBLISHED" | "ARCHIVED";
  IsFeatured: boolean;
  IsCustomizable: boolean;
  CategoryNameEn: string;
  PrimaryImageUrl: string | null;
  VariantCount: number;
  AvailableStock: number;
}

interface AdminCategoryRow {
  CategoryId: number;
  Slug: string;
  CategoryType: string;
  NameEn: string;
}

interface AdminCmsPageRow {
  ContentPageId: number;
  PageKey: string;
  TitleEn: string;
  TitleHi: string;
  BodyJsonEn: string;
  BodyJsonHi: string;
  SeoTitleEn: string | null;
  SeoTitleHi: string | null;
  SeoDescriptionEn: string | null;
  SeoDescriptionHi: string | null;
  IsPublished: boolean;
}

export function CatalogCmsSection({
  catalogMeta,
  canWriteProducts,
  canManageCms,
  canManageCoupons,
  onReloadCatalogMeta,
  setBanner,
}: {
  catalogMeta: CatalogMetaState | null;
  canWriteProducts: boolean;
  canManageCms: boolean;
  canManageCoupons: boolean;
  onReloadCatalogMeta: () => Promise<void>;
  setBanner: (msg: string | null) => void;
}) {
  const [products, setProducts] = useState<AdminProductRow[]>([]);
  const [categories, setCategories] = useState<AdminCategoryRow[]>([]);
  const [cmsPages, setCmsPages] = useState<AdminCmsPageRow[]>([]);

  const [couponCode, setCouponCode] = useState("");
  const [couponVal, setCouponVal] = useState(10);
  const [serviceDrafts, setServiceDrafts] = useState<Record<number, string>>({});

  // Create Product Form
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [createForm, setCreateForm] = useState({
    categoryId: 1,
    productType: "READY_MADE" as "READY_MADE" | "DESIGNER_OUTFIT" | "FABRIC_MATERIAL",
    slug: "",
    skuPrefix: "",
    nameEn: "",
    nameHi: "",
    shortDescriptionEn: "",
    shortDescriptionHi: "",
    descriptionEn: "",
    descriptionHi: "",
    fabricEn: "",
    fabricHi: "",
    startingPrice: 9500,
    taxRatePercent: 5,
    initialStockQty: 5,
    unit: "PIECE" as "PIECE" | "METER" | "ROLL" | "SET",
    isCustomizable: false,
    isFeatured: false,
    status: "PUBLISHED" as "DRAFT" | "PUBLISHED" | "ARCHIVED",
  });

  // Edit Selected Product + Upload Photo + Add Variant
  const [editingProd, setEditingProd] = useState<AdminProductRow | null>(null);
  const [confirmArchiveProd, setConfirmArchiveProd] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [variantForm, setVariantForm] = useState({
    sku: "",
    sizeCode: "",
    colorNameEn: "",
    colorNameHi: "",
    unit: "PIECE" as "PIECE" | "METER" | "ROLL" | "SET",
    sellingPrice: 0,
    initialStockQty: 5,
  });

  // CMS Editor State
  const [activeCmsKey, setActiveCmsKey] = useState("about-designer");
  const [cmsDraft, setCmsDraft] = useState({
    pageKey: "about-designer",
    titleEn: "",
    titleHi: "",
    bodyJsonEn: "{}",
    bodyJsonHi: "{}",
    seoTitleEn: "",
    seoTitleHi: "",
    seoDescriptionEn: "",
    seoDescriptionHi: "",
    isPublished: true,
  });

  const loadCatalogExtras = useCallback(async () => {
    try {
      const pRes = await fetch("/api/admin/products?includeMeta=1");
      const pJson = await pRes.json().catch(() => null);
      if (pRes.ok && pJson?.ok) {
        const cats: AdminCategoryRow[] = pJson.data.categories ?? [];
        setProducts(pJson.data.products ?? []);
        setCategories(cats);
        if (cats[0]) {
          setCreateForm((prev) => ({
            ...prev,
            categoryId: cats.some((c) => c.CategoryId === prev.categoryId)
              ? prev.categoryId
              : cats[0]!.CategoryId,
          }));
        }
      }
      if (canManageCms) {
        const cRes = await fetch("/api/admin/cms");
        const cJson = await cRes.json().catch(() => null);
        if (cRes.ok && cJson?.ok) {
          const pages: AdminCmsPageRow[] = cJson.data ?? [];
          setCmsPages(pages);
          setActiveCmsKey((currentKey) => {
            const match = pages.find((p) => p.PageKey === currentKey) ?? pages[0];
            if (match) {
              setCmsDraft({
                pageKey: match.PageKey,
                titleEn: match.TitleEn,
                titleHi: match.TitleHi,
                bodyJsonEn: match.BodyJsonEn,
                bodyJsonHi: match.BodyJsonHi,
                seoTitleEn: match.SeoTitleEn ?? "",
                seoTitleHi: match.SeoTitleHi ?? "",
                seoDescriptionEn: match.SeoDescriptionEn ?? "",
                seoDescriptionHi: match.SeoDescriptionHi ?? "",
                isPublished: match.IsPublished,
              });
              return match.PageKey;
            }
            return currentKey;
          });
        }
      }
    } catch {
      setBanner("Could not load products or CMS pages.");
    }
  }, [canManageCms, setBanner]);

  useEffect(() => {
    let active = true;
    (async () => {
      if (!active) return;
      await Promise.resolve();
      if (active) await loadCatalogExtras();
    })();
    return () => {
      active = false;
    };
  }, [loadCatalogExtras]);

  function selectCmsPage(pageKey: string) {
    setActiveCmsKey(pageKey);
    const match = cmsPages.find((p) => p.PageKey === pageKey);
    if (match) {
      setCmsDraft({
        pageKey: match.PageKey,
        titleEn: match.TitleEn,
        titleHi: match.TitleHi,
        bodyJsonEn: match.BodyJsonEn,
        bodyJsonHi: match.BodyJsonHi,
        seoTitleEn: match.SeoTitleEn ?? "",
        seoTitleHi: match.SeoTitleHi ?? "",
        seoDescriptionEn: match.SeoDescriptionEn ?? "",
        seoDescriptionHi: match.SeoDescriptionHi ?? "",
        isPublished: match.IsPublished,
      });
    } else {
      setCmsDraft({
        pageKey,
        titleEn: "",
        titleHi: "",
        bodyJsonEn: '{"sections":[]}',
        bodyJsonHi: '{"sections":[]}',
        seoTitleEn: "",
        seoTitleHi: "",
        seoDescriptionEn: "",
        seoDescriptionHi: "",
        isPublished: true,
      });
    }
  }

  async function handleCreateProduct(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/admin/products", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(createForm),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.ok) {
      setBanner(json?.error?.message ?? "Could not create product.");
      return;
    }
    setBanner(`Product created (ID ${json.data.productId}).`);
    setShowCreateForm(false);
    await loadCatalogExtras();
  }

  async function executeSaveProductEdit() {
    if (!editingProd) return;
    const res = await fetch("/api/admin/products", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "UPDATE_PRODUCT",
        productId: editingProd.ProductId,
        categoryId: editingProd.CategoryId,
        nameEn: editingProd.NameEn,
        nameHi: editingProd.NameHi,
        shortDescriptionEn: editingProd.ShortDescriptionEn || null,
        shortDescriptionHi: editingProd.ShortDescriptionHi || null,
        descriptionEn: editingProd.DescriptionEn,
        descriptionHi: editingProd.DescriptionHi,
        fabricEn: editingProd.FabricEn || null,
        fabricHi: editingProd.FabricHi || null,
        startingPrice: Number(editingProd.StartingPrice),
        taxRatePercent: Number(editingProd.TaxRatePercent),
        isCustomizable: editingProd.IsCustomizable,
        isFeatured: editingProd.IsFeatured,
        status: editingProd.Status,
      }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.ok) {
      setBanner(json?.error?.message ?? "Could not update product.");
      return;
    }
    setBanner(`Saved ${editingProd.NameEn} & invalidated storefront cache.`);
    setEditingProd(null);
    await loadCatalogExtras();
  }

  async function handleSaveProductEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingProd) return;
    if (editingProd.Status === "ARCHIVED") {
      setConfirmArchiveProd(true);
      return;
    }
    await executeSaveProductEdit();
  }

  async function handleAddVariant(e: React.FormEvent) {
    e.preventDefault();
    if (!editingProd) return;
    if (variantForm.sku.trim().length < 3 || variantForm.colorNameEn.trim().length < 2) {
      setBanner("Variant SKU (min 3 chars) and Colour Name EN (min 2 chars) are required.");
      return;
    }
    const res = await fetch("/api/admin/products", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "ADD_VARIANT",
        productId: editingProd.ProductId,
        sku: variantForm.sku.trim(),
        sizeCode: variantForm.sizeCode.trim() || null,
        colorNameEn: variantForm.colorNameEn.trim(),
        colorNameHi: variantForm.colorNameHi.trim() || null,
        unit: variantForm.unit,
        sellingPrice: Number(variantForm.sellingPrice),
        initialStockQty: Number(variantForm.initialStockQty),
      }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.ok) {
      setBanner(json?.error?.message ?? "Could not add product variant.");
      return;
    }
    setVariantForm({
      sku: "",
      sizeCode: "",
      colorNameEn: "",
      colorNameHi: "",
      unit: editingProd.ProductType === "FABRIC_MATERIAL" ? "METER" : "PIECE",
      sellingPrice: editingProd.StartingPrice,
      initialStockQty: 5,
    });
    setBanner(`Added variant (Variant ID ${json.data.productVariantId}) to ${editingProd.NameEn}.`);
    await loadCatalogExtras();
  }

  async function handleUploadProductPhoto(e: React.FormEvent) {
    e.preventDefault();
    if (!editingProd || !uploadFile) return;
    const fd = new FormData();
    fd.append("productId", String(editingProd.ProductId));
    fd.append("file", uploadFile);
    fd.append("altTextEn", editingProd.NameEn);
    fd.append("altTextHi", editingProd.NameHi);
    fd.append("isPrimary", "true");
    const res = await fetch("/api/admin/products", { method: "PUT", body: fd });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.ok) {
      setBanner(json?.error?.message ?? "Image upload failed.");
      return;
    }
    setUploadFile(null);
    setBanner(`Uploaded WebP variants for ${editingProd.NameEn}.`);
    await loadCatalogExtras();
  }

  async function handleSaveServicePrice(serviceId: number) {
    const raw = serviceDrafts[serviceId];
    if (raw === undefined) return;
    const basePrice = raw.trim() === "" ? null : Number(raw);
    const res = await fetch("/api/admin/catalog-meta", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "service_price", serviceId, basePrice }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.ok) {
      setBanner(json?.error?.message ?? "Service pricing update failed.");
      return;
    }
    setBanner("Service pricing updated.");
    await onReloadCatalogMeta();
  }

  async function handleCreateCoupon(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = couponCode.trim().toUpperCase();
    if (cleaned.length < 3 || !/^[A-Z0-9_-]{3,40}$/.test(cleaned)) {
      setBanner("Coupon code must be 3–40 letters, numbers, '-' or '_'.");
      return;
    }
    const res = await fetch("/api/admin/catalog-meta", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "coupon",
        code: cleaned,
        discountType: "PERCENT",
        discountValue: couponVal,
      }),
    });
    const json = await res.json().catch(() => null);
    if (res.ok && json?.ok) {
      setCouponCode("");
      setBanner(`Coupon ${cleaned} created.`);
      await onReloadCatalogMeta();
    } else {
      setBanner(json?.error?.message ?? "Could not create coupon.");
    }
  }

  async function handleModerateReview(reviewId: number, moderationStatus: "APPROVED" | "HIDDEN") {
    const res = await fetch("/api/admin/catalog-meta", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "review", reviewId, moderationStatus }),
    });
    const json = await res.json().catch(() => null);
    if (res.ok && json?.ok) {
      setBanner(`Review #${reviewId} marked as ${moderationStatus}.`);
      await onReloadCatalogMeta();
    } else {
      setBanner(json?.error?.message ?? "Review moderation update failed.");
    }
  }

  async function handleSaveCmsPage(e: React.FormEvent) {
    e.preventDefault();
    try {
      JSON.parse(cmsDraft.bodyJsonEn);
      JSON.parse(cmsDraft.bodyJsonHi);
    } catch {
      setBanner("Body JSON (EN and HI) must both be valid JSON.");
      return;
    }
    const res = await fetch("/api/admin/cms", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...cmsDraft,
        seoTitleEn: cmsDraft.seoTitleEn.trim() || null,
        seoTitleHi: cmsDraft.seoTitleHi.trim() || null,
        seoDescriptionEn: cmsDraft.seoDescriptionEn.trim() || null,
        seoDescriptionHi: cmsDraft.seoDescriptionHi.trim() || null,
      }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.ok) {
      setBanner(json?.error?.message ?? "Could not save CMS page.");
      return;
    }
    setBanner(`CMS page '${cmsDraft.pageKey}' saved.`);
    await loadCatalogExtras();
  }

  return (
    <div className="space-y-6 text-xs">
      {/* 1. Product Catalogue & Images */}
      <div className="space-y-4 border border-[#B89A62]/35 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-serif text-xl font-medium text-[#651E35]">
            Products, Variants & WebP Imagery
          </h2>
          {canWriteProducts && (
            <button
              type="button"
              onClick={() => setShowCreateForm((v) => !v)}
              className="min-h-11 bg-[#651E35] px-4 font-medium text-white uppercase"
            >
              {showCreateForm ? "Close Form" : "+ New Product"}
            </button>
          )}
        </div>

        {showCreateForm && canWriteProducts && (
          <form
            onSubmit={handleCreateProduct}
            className="grid gap-3 border border-[#F2E9DC] bg-[#FAF7F0] p-4 sm:grid-cols-3"
          >
            <select
              aria-label="Category"
              value={createForm.categoryId}
              onChange={(e) => setCreateForm({ ...createForm, categoryId: Number(e.target.value) })}
              className="h-11 border bg-white px-2"
            >
              {categories.map((c) => (
                <option key={c.CategoryId} value={c.CategoryId}>
                  {c.NameEn} ({c.CategoryType})
                </option>
              ))}
            </select>
            <select
              aria-label="Product type"
              value={createForm.productType}
              onChange={(e) =>
                setCreateForm({
                  ...createForm,
                  productType: e.target.value as typeof createForm.productType,
                })
              }
              className="h-11 border bg-white px-2"
            >
              <option value="READY_MADE">READY_MADE</option>
              <option value="DESIGNER_OUTFIT">DESIGNER_OUTFIT</option>
              <option value="FABRIC_MATERIAL">FABRIC_MATERIAL</option>
            </select>
            <input
              required
              aria-label="Product URL slug"
              placeholder="url-slug (lowercase-hyphens)"
              value={createForm.slug}
              onChange={(e) => setCreateForm({ ...createForm, slug: e.target.value })}
              className="h-11 border bg-white px-2"
            />
            <input
              required
              aria-label="SKU Prefix"
              placeholder="SKU Prefix (e.g. BRD-LEH-10)"
              value={createForm.skuPrefix}
              onChange={(e) => setCreateForm({ ...createForm, skuPrefix: e.target.value })}
              className="h-11 border bg-white px-2 uppercase"
            />
            <input
              required
              aria-label="Product Name English"
              placeholder="Product Name (English)"
              value={createForm.nameEn}
              onChange={(e) => setCreateForm({ ...createForm, nameEn: e.target.value })}
              className="h-11 border bg-white px-2"
            />
            <input
              required
              aria-label="Product Name Hindi"
              placeholder="उत्पाद नाम (हिन्दी)"
              value={createForm.nameHi}
              onChange={(e) => setCreateForm({ ...createForm, nameHi: e.target.value })}
              className="h-11 border bg-white px-2"
            />
            <input
              type="number"
              min="0"
              aria-label="Starting Price INR"
              placeholder="Starting Price (INR)"
              value={createForm.startingPrice}
              onChange={(e) =>
                setCreateForm({ ...createForm, startingPrice: Number(e.target.value) })
              }
              className="h-11 border bg-white px-2"
            />
            <input
              type="number"
              min="0"
              aria-label="Initial stock quantity"
              placeholder="Initial Stock"
              value={createForm.initialStockQty}
              onChange={(e) =>
                setCreateForm({ ...createForm, initialStockQty: Number(e.target.value) })
              }
              className="h-11 border bg-white px-2"
            />
            <select
              aria-label="Unit"
              value={createForm.unit}
              onChange={(e) =>
                setCreateForm({ ...createForm, unit: e.target.value as typeof createForm.unit })
              }
              className="h-11 border bg-white px-2"
            >
              <option value="PIECE">PIECE</option>
              <option value="METER">METER</option>
              <option value="ROLL">ROLL</option>
              <option value="SET">SET</option>
            </select>
            <textarea
              required
              rows={2}
              placeholder="Full Description (English)"
              value={createForm.descriptionEn}
              onChange={(e) => setCreateForm({ ...createForm, descriptionEn: e.target.value })}
              className="border bg-white p-2 sm:col-span-3"
            />
            <textarea
              required
              rows={2}
              placeholder="पूर्ण विवरण (हिन्दी)"
              value={createForm.descriptionHi}
              onChange={(e) => setCreateForm({ ...createForm, descriptionHi: e.target.value })}
              className="border bg-white p-2 sm:col-span-3"
            />
            <div className="flex flex-wrap items-center gap-4 sm:col-span-2">
              <label className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={createForm.isFeatured}
                  onChange={(e) => setCreateForm({ ...createForm, isFeatured: e.target.checked })}
                />
                Featured
              </label>
              <label className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={createForm.isCustomizable}
                  onChange={(e) =>
                    setCreateForm({ ...createForm, isCustomizable: e.target.checked })
                  }
                />
                Customizable
              </label>
            </div>
            <button
              type="submit"
              className="min-h-11 bg-[#651E35] px-4 font-medium text-white uppercase"
            >
              Save Product
            </button>
          </form>
        )}

        {editingProd && canWriteProducts && (
          <div className="space-y-4 border border-[#651E35]/40 bg-[#FAF7F0] p-4">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-[#651E35] uppercase">
                Editing: {editingProd.NameEn} ({editingProd.SkuPrefix})
              </h3>
              <button
                type="button"
                onClick={() => setEditingProd(null)}
                className="border px-3 py-1"
              >
                Close
              </button>
            </div>

            <form onSubmit={handleSaveProductEdit} className="grid gap-3 sm:grid-cols-3">
              <input
                required
                value={editingProd.NameEn}
                onChange={(e) => setEditingProd({ ...editingProd, NameEn: e.target.value })}
                placeholder="Name (EN)"
                className="h-11 border bg-white px-2"
              />
              <input
                required
                value={editingProd.NameHi}
                onChange={(e) => setEditingProd({ ...editingProd, NameHi: e.target.value })}
                placeholder="Name (HI)"
                className="h-11 border bg-white px-2"
              />
              <select
                value={editingProd.Status}
                onChange={(e) =>
                  setEditingProd({
                    ...editingProd,
                    Status: e.target.value as AdminProductRow["Status"],
                  })
                }
                className="h-11 border bg-white px-2"
              >
                <option value="PUBLISHED">PUBLISHED</option>
                <option value="DRAFT">DRAFT</option>
                <option value="ARCHIVED">ARCHIVED</option>
              </select>
              <input
                type="number"
                min="0"
                value={editingProd.StartingPrice}
                onChange={(e) =>
                  setEditingProd({ ...editingProd, StartingPrice: Number(e.target.value) })
                }
                className="h-11 border bg-white px-2"
              />
              <input
                type="number"
                min="0"
                max="28"
                value={editingProd.TaxRatePercent}
                onChange={(e) =>
                  setEditingProd({ ...editingProd, TaxRatePercent: Number(e.target.value) })
                }
                className="h-11 border bg-white px-2"
              />
              <label className="inline-flex items-center gap-2 bg-white px-3 border">
                <input
                  type="checkbox"
                  checked={editingProd.IsFeatured}
                  onChange={(e) => setEditingProd({ ...editingProd, IsFeatured: e.target.checked })}
                />
                Featured on Homepage
              </label>
              <button
                type="submit"
                className="min-h-11 bg-[#651E35] px-4 font-medium text-white uppercase sm:col-span-3"
              >
                Save Product Changes
              </button>
            </form>

            <form
              onSubmit={handleUploadProductPhoto}
              className="flex flex-wrap items-center gap-3 border-t border-[#B89A62]/30 pt-3"
            >
              <input
                type="file"
                aria-label="Upload primary product WebP photo"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => setUploadFile(e.target.files?.[0] ?? null)}
                className="text-xs"
              />
              <button
                type="submit"
                disabled={!uploadFile}
                className="min-h-10 bg-[#292525] px-4 text-white uppercase disabled:opacity-40"
              >
                Upload Primary WebP Photo
              </button>
            </form>

            <form
              onSubmit={handleAddVariant}
              className="grid gap-2.5 border-t border-[#B89A62]/30 pt-3 sm:grid-cols-4"
            >
              <p className="font-semibold text-[#651E35] uppercase sm:col-span-4">
                Add Product Variant (SKU / Size / Colour / Stock)
              </p>
              <input
                required
                aria-label="Variant SKU"
                placeholder="Variant SKU (e.g. BRD-LEH-10-M)"
                value={variantForm.sku}
                onChange={(e) => setVariantForm({ ...variantForm, sku: e.target.value })}
                className="h-10 border bg-white px-2 uppercase"
              />
              <input
                aria-label="Size code"
                placeholder="Size (S, M, FREE, 2.5M)"
                value={variantForm.sizeCode}
                onChange={(e) => setVariantForm({ ...variantForm, sizeCode: e.target.value })}
                className="h-10 border bg-white px-2"
              />
              <input
                required
                aria-label="Colour name English"
                placeholder="Colour (EN, e.g. Sindoor Red)"
                value={variantForm.colorNameEn}
                onChange={(e) => setVariantForm({ ...variantForm, colorNameEn: e.target.value })}
                className="h-10 border bg-white px-2"
              />
              <input
                aria-label="Colour name Hindi"
                placeholder="रंग (हिन्दी, optional)"
                value={variantForm.colorNameHi}
                onChange={(e) => setVariantForm({ ...variantForm, colorNameHi: e.target.value })}
                className="h-10 border bg-white px-2"
              />
              <select
                aria-label="Variant unit"
                value={variantForm.unit}
                onChange={(e) =>
                  setVariantForm({
                    ...variantForm,
                    unit: e.target.value as typeof variantForm.unit,
                  })
                }
                className="h-10 border bg-white px-2"
              >
                <option value="PIECE">PIECE</option>
                <option value="METER">METER</option>
                <option value="ROLL">ROLL</option>
                <option value="SET">SET</option>
              </select>
              <input
                type="number"
                min={0}
                aria-label="Variant selling price INR"
                placeholder="Selling Price (INR)"
                value={variantForm.sellingPrice}
                onChange={(e) =>
                  setVariantForm({ ...variantForm, sellingPrice: Number(e.target.value) })
                }
                className="h-10 border bg-white px-2"
              />
              <input
                type="number"
                min={0}
                aria-label="Variant initial stock"
                placeholder="Initial Stock"
                value={variantForm.initialStockQty}
                onChange={(e) =>
                  setVariantForm({ ...variantForm, initialStockQty: Number(e.target.value) })
                }
                className="h-10 border bg-white px-2"
              />
              <button
                type="submit"
                className="min-h-10 bg-[#651E35] px-4 font-medium text-white uppercase"
              >
                + Add Variant
              </button>
            </form>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="border-b border-[#B89A62]/30 bg-[#F2E9DC]/60 uppercase">
              <tr>
                <th className="p-2.5">SKU / Title</th>
                <th className="p-2.5">Category</th>
                <th className="p-2.5">Price</th>
                <th className="p-2.5">Stock</th>
                <th className="p-2.5">Status</th>
                <th className="p-2.5">Action</th>
              </tr>
            </thead>
            <tbody>
              {products.map((p) => (
                <tr key={p.ProductId} className="border-b border-[#F2E9DC]">
                  <td className="p-2.5">
                    <span className="font-mono font-semibold text-[#651E35]">{p.SkuPrefix}</span> ·{" "}
                    {p.NameEn}
                  </td>
                  <td className="p-2.5">{p.CategoryNameEn}</td>
                  <td className="p-2.5">{formatInr(parseInrToPaise(p.StartingPrice), "en")}</td>
                  <td className="p-2.5">{p.AvailableStock}</td>
                  <td className="p-2.5 font-semibold">{p.Status}</td>
                  <td className="p-2.5">
                    {canWriteProducts && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingProd(p);
                          setVariantForm({
                            sku: "",
                            sizeCode: "",
                            colorNameEn: "",
                            colorNameHi: "",
                            unit: p.ProductType === "FABRIC_MATERIAL" ? "METER" : "PIECE",
                            sellingPrice: p.StartingPrice,
                            initialStockQty: 5,
                          });
                        }}
                        className="min-h-9 border border-[#651E35] px-3 text-[#651E35]"
                      >
                        Edit / Variants / Photo
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* 2. Tailoring Service Pricing & Coupons / Reviews */}
      {catalogMeta && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-3 border border-[#B89A62]/35 bg-white p-5">
            <h2 className="font-serif text-xl font-medium text-[#651E35]">
              Tailoring Service Pricing
            </h2>
            {catalogMeta.services.map((s) => {
              const isCustomOnly = s.PricingMode === "CUSTOM_QUOTATION";
              const draft =
                serviceDrafts[s.ServiceId] ?? (s.BasePrice !== null ? String(s.BasePrice) : "");
              return (
                <div
                  key={s.ServiceId}
                  className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F2E9DC] pb-2"
                >
                  <div>
                    <p className="font-semibold">{s.NameEn}</p>
                    <p className="text-[11px] text-[#575050]">{s.PricingMode}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min="0"
                      aria-label={`Price in INR for ${s.NameEn}`}
                      disabled={isCustomOnly}
                      placeholder={isCustomOnly ? "Quote only" : "INR"}
                      value={draft}
                      onChange={(e) =>
                        setServiceDrafts({ ...serviceDrafts, [s.ServiceId]: e.target.value })
                      }
                      className="h-10 w-28 border px-2 disabled:bg-[#F2E9DC]/60"
                    />
                    {canWriteProducts && !isCustomOnly && (
                      <button
                        type="button"
                        onClick={() => void handleSaveServicePrice(s.ServiceId)}
                        className="min-h-10 bg-[#651E35] px-3 text-white"
                      >
                        Save
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="space-y-3 border border-[#B89A62]/35 bg-white p-5">
            <h2 className="font-serif text-xl font-medium text-[#651E35]">Coupons & Reviews</h2>
            {canManageCoupons && (
              <form noValidate onSubmit={handleCreateCoupon} className="flex flex-wrap gap-2">
                <input
                  required
                  aria-label="New coupon code"
                  value={couponCode}
                  maxLength={40}
                  onChange={(e) => setCouponCode(e.target.value)}
                  placeholder="COUPONCODE"
                  className="h-11 min-w-0 flex-1 border px-2 uppercase"
                />
                <input
                  type="number"
                  min={1}
                  max={75}
                  aria-label="Coupon discount percentage"
                  value={couponVal}
                  onChange={(e) => setCouponVal(Number(e.target.value))}
                  className="h-11 w-20 border px-2"
                />
                <button type="submit" className="min-h-11 bg-[#651E35] px-4 text-white">
                  Create %
                </button>
              </form>
            )}
            <ul className="space-y-1.5 pt-1">
              {catalogMeta.coupons.slice(0, 5).map((c) => (
                <li
                  key={c.CouponId}
                  className="flex justify-between border-b border-[#F2E9DC] pb-1"
                >
                  <span className="font-mono font-semibold">{c.Code}</span>
                  <span>
                    {c.DiscountValue} ({c.DiscountType})
                  </span>
                </li>
              ))}
            </ul>
            <div className="space-y-2 border-t border-[#F2E9DC] pt-3">
              {catalogMeta.reviews.map((r) => (
                <div
                  key={r.ReviewId}
                  className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F2E9DC] pb-2"
                >
                  <div>
                    <p className="font-semibold">
                      {r.Title} ({r.Rating}/5) — {r.FullName}
                    </p>
                    <p className="text-[#575050]">Status: {r.ModerationStatus}</p>
                  </div>
                  {canManageCms && (
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleModerateReview(r.ReviewId, "APPROVED")}
                        className="min-h-9 bg-[#651E35] px-3 text-white"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleModerateReview(r.ReviewId, "HIDDEN")}
                        className="min-h-9 border px-3"
                      >
                        Hide
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 3. Bilingual ContentPages & SEO Editor */}
      {canManageCms && (
        <form
          onSubmit={handleSaveCmsPage}
          className="space-y-3 border border-[#B89A62]/35 bg-white p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-serif text-xl font-medium text-[#651E35]">
              Bilingual CMS Pages & SEO Metadata
            </h2>
            <select
              aria-label="Select CMS page"
              value={activeCmsKey}
              onChange={(e) => selectCmsPage(e.target.value)}
              className="h-11 border bg-white px-3"
            >
              {cmsPages.map((p) => (
                <option key={p.PageKey} value={p.PageKey}>
                  {p.PageKey} — {p.TitleEn}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <input
              required
              value={cmsDraft.titleEn}
              onChange={(e) => setCmsDraft({ ...cmsDraft, titleEn: e.target.value })}
              placeholder="Title (English)"
              className="h-11 border px-2"
            />
            <input
              required
              value={cmsDraft.titleHi}
              onChange={(e) => setCmsDraft({ ...cmsDraft, titleHi: e.target.value })}
              placeholder="शीर्षक (हिन्दी)"
              className="h-11 border px-2"
            />
            <input
              value={cmsDraft.seoTitleEn}
              onChange={(e) => setCmsDraft({ ...cmsDraft, seoTitleEn: e.target.value })}
              placeholder="SEO Title (EN)"
              className="h-11 border px-2"
            />
            <input
              value={cmsDraft.seoTitleHi}
              onChange={(e) => setCmsDraft({ ...cmsDraft, seoTitleHi: e.target.value })}
              placeholder="SEO शीर्षक (HI)"
              className="h-11 border px-2"
            />
            <textarea
              required
              rows={4}
              value={cmsDraft.bodyJsonEn}
              onChange={(e) => setCmsDraft({ ...cmsDraft, bodyJsonEn: e.target.value })}
              placeholder="Body JSON (EN)"
              className="border p-2 font-mono text-[11px]"
            />
            <textarea
              required
              rows={4}
              value={cmsDraft.bodyJsonHi}
              onChange={(e) => setCmsDraft({ ...cmsDraft, bodyJsonHi: e.target.value })}
              placeholder="Body JSON (HI)"
              className="border p-2 font-mono text-[11px]"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={cmsDraft.isPublished}
                onChange={(e) => setCmsDraft({ ...cmsDraft, isPublished: e.target.checked })}
              />
              Published publicly
            </label>
            <button
              type="submit"
              className="min-h-11 bg-[#651E35] px-5 font-medium text-white uppercase"
            >
              Save CMS Page
            </button>
          </div>
        </form>
      )}
      <ConfirmDialog
        open={confirmArchiveProd}
        title="Confirm Product Archive"
        description={
          editingProd
            ? `Are you sure you want to archive "${editingProd.NameEn}"? It will be hidden from the storefront catalog.`
            : ""
        }
        confirmLabel="Archive Product"
        danger
        onCancel={() => setConfirmArchiveProd(false)}
        onConfirm={() => {
          setConfirmArchiveProd(false);
          void executeSaveProductEdit();
        }}
      />
    </div>
  );
}
