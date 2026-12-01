import { unstable_cache } from "next/cache";
import { getDbPool, sql } from "@/database/connection/pool";
import { escapeSqlLike } from "@/shared/utils/sql-like";

export interface PublicBusinessSettings {
  brandNameEn: string;
  brandNameHi: string;
  logoUrl: string | null;
  taglineEn: string | null;
  taglineHi: string | null;
  addressEn: string;
  addressHi: string;
  city: string;
  phone: string;
  whatsAppNumber: string | null;
  supportEmail: string;
  gstin: string | null;
  timezone: string;
  defaultAdvancePercent: number;
  readyMadeAdvancePercent: number;
  fabricAdvancePercent: number;
  gstMode: "INCLUSIVE" | "EXCLUSIVE";
  announcementBarEn: string | null;
  announcementBarHi: string | null;
}

export interface CategorySummary {
  categoryId: number;
  slug: string;
  categoryType: string;
  nameEn: string;
  nameHi: string;
  descriptionEn: string | null;
  descriptionHi: string | null;
  displayOrder: number;
}

export interface ProductCardItem {
  productId: number;
  slug: string;
  productType: string;
  categorySlug: string;
  categoryNameEn: string;
  categoryNameHi: string;
  nameEn: string;
  nameHi: string;
  shortDescriptionEn: string | null;
  shortDescriptionHi: string | null;
  fabricEn: string | null;
  fabricHi: string | null;
  startingPrice: string;
  minDiscountPrice: string | null;
  isCustomizable: boolean;
  isFeatured: boolean;
  cardUrl: string;
  thumbUrl: string;
  altTextEn: string;
  altTextHi: string | null;
  totalAvailableStock: number;
}

export const getCachedBusinessSettings = unstable_cache(
  async (): Promise<PublicBusinessSettings> => {
    const pool = await getDbPool();
    const res = await pool.request().query<{
      BrandNameEn: string;
      BrandNameHi: string;
      LogoUrl: string | null;
      TaglineEn: string | null;
      TaglineHi: string | null;
      AddressEn: string;
      AddressHi: string;
      City: string;
      Phone: string;
      WhatsAppNumber: string | null;
      SupportEmail: string;
      Gstin: string | null;
      Timezone: string;
      DefaultAdvancePercent: number;
      ReadyMadeAdvancePercent: number;
      FabricAdvancePercent: number;
      GstMode: "INCLUSIVE" | "EXCLUSIVE";
      AnnouncementBarEn: string | null;
      AnnouncementBarHi: string | null;
    }>(`
      SELECT TOP 1
        BrandNameEn, BrandNameHi, LogoUrl, TaglineEn, TaglineHi,
        AddressEn, AddressHi, City, Phone, WhatsAppNumber, SupportEmail,
        Gstin, Timezone, DefaultAdvancePercent, ReadyMadeAdvancePercent,
        FabricAdvancePercent, GstMode, AnnouncementBarEn, AnnouncementBarHi
      FROM dbo.BusinessSettings
      WHERE SettingId = 1
    `);

    const row = res.recordset[0];
    if (!row) {
      return {
        brandNameEn: "Atelier [Brand Name]",
        brandNameHi: "एटेलियर [ब्रांड नाम]",
        logoUrl: null,
        taglineEn: "Bespoke Indian Couture & Custom Tailoring",
        taglineHi: "भारतीय कॉउचर एवं कस्टम टेलरिंग स्टूडियो",
        addressEn: "[Boutique Street Address], New Delhi, India",
        addressHi: "[बुटीक पता], नई दिल्ली, भारत",
        city: "New Delhi, India",
        phone: "+91-00000-00000",
        whatsAppNumber: null,
        supportEmail: "concierge@example-boutique.in",
        gstin: null,
        timezone: "Asia/Kolkata",
        defaultAdvancePercent: 15,
        readyMadeAdvancePercent: 25,
        fabricAdvancePercent: 25,
        gstMode: "INCLUSIVE",
        announcementBarEn: "In-Store Pickup Only · New Delhi Studio",
        announcementBarHi: "केवल स्टोर से पिकअप · नई दिल्ली स्टूडियो",
      };
    }

    return {
      brandNameEn: row.BrandNameEn,
      brandNameHi: row.BrandNameHi,
      logoUrl: row.LogoUrl,
      taglineEn: row.TaglineEn,
      taglineHi: row.TaglineHi,
      addressEn: row.AddressEn,
      addressHi: row.AddressHi,
      city: row.City,
      phone: row.Phone,
      whatsAppNumber: row.WhatsAppNumber,
      supportEmail: row.SupportEmail,
      gstin: row.Gstin,
      timezone: row.Timezone,
      defaultAdvancePercent: Number(row.DefaultAdvancePercent),
      readyMadeAdvancePercent: Number(row.ReadyMadeAdvancePercent),
      fabricAdvancePercent: Number(row.FabricAdvancePercent),
      gstMode: row.GstMode,
      announcementBarEn: row.AnnouncementBarEn,
      announcementBarHi: row.AnnouncementBarHi,
    };
  },
  ["public-business-settings"],
  { revalidate: 300, tags: ["business-settings"] },
);

export const getCachedCategories = unstable_cache(
  async (): Promise<CategorySummary[]> => {
    const pool = await getDbPool();
    const res = await pool.request().query<{
      CategoryId: number;
      Slug: string;
      CategoryType: string;
      NameEn: string;
      NameHi: string;
      DescriptionEn: string | null;
      DescriptionHi: string | null;
      DisplayOrder: number;
    }>(`
      SELECT CategoryId, Slug, CategoryType, NameEn, NameHi, DescriptionEn, DescriptionHi, DisplayOrder
      FROM dbo.Categories
      WHERE IsActive = 1
      ORDER BY DisplayOrder ASC
    `);

    return res.recordset.map((r) => ({
      categoryId: r.CategoryId,
      slug: r.Slug,
      categoryType: r.CategoryType,
      nameEn: r.NameEn,
      nameHi: r.NameHi,
      descriptionEn: r.DescriptionEn,
      descriptionHi: r.DescriptionHi,
      displayOrder: r.DisplayOrder,
    }));
  },
  ["public-categories"],
  { revalidate: 300, tags: ["categories"] },
);

async function listPublishedProductsUncached(params: {
  categorySlug?: string;
  productType?: string;
  search?: string;
  featuredOnly?: boolean;
  customizableOnly?: boolean;
  inStockOnly?: boolean;
  minPrice?: number;
  maxPrice?: number;
  sort?: "featured" | "price_asc" | "price_desc" | "newest";
  page?: number;
  pageSize?: number;
}): Promise<{ items: ProductCardItem[]; total: number; page: number; pageSize: number }> {
  const pool = await getDbPool();
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(24, Math.max(1, params.pageSize ?? 12));
  const offset = (page - 1) * pageSize;

  const orderBy =
    params.sort === "price_asc"
      ? "p.StartingPrice ASC, p.ProductId DESC"
      : params.sort === "price_desc"
        ? "p.StartingPrice DESC, p.ProductId DESC"
        : params.sort === "newest"
          ? "p.CreatedAtUtc DESC, p.ProductId DESC"
          : "p.IsFeatured DESC, p.ProductId ASC";

  const trimmedSearch = params.search?.trim();
  const safeSearch = trimmedSearch ? `%${escapeSqlLike(trimmedSearch.slice(0, 80))}%` : null;

  const req = pool
    .request()
    .input("CategorySlug", sql.VarChar(120), params.categorySlug ?? null)
    .input("ProductType", sql.VarChar(20), params.productType ?? null)
    .input("SearchTerm", sql.NVarChar(240), safeSearch)
    .input("FeaturedOnly", sql.Bit, params.featuredOnly ? 1 : null)
    .input("CustomizableOnly", sql.Bit, params.customizableOnly ? 1 : null)
    .input("InStockOnly", sql.Bit, params.inStockOnly ? 1 : null)
    .input("MinPrice", sql.Decimal(12, 2), params.minPrice ?? null)
    .input("MaxPrice", sql.Decimal(12, 2), params.maxPrice ?? null)
    .input("Offset", sql.Int, offset)
    .input("PageSize", sql.Int, pageSize);

  const whereClause = `
    WHERE p.Status = 'PUBLISHED'
      AND (@CategorySlug IS NULL OR c.Slug = @CategorySlug)
      AND (@ProductType IS NULL OR p.ProductType = @ProductType)
      AND (@FeaturedOnly IS NULL OR p.IsFeatured = 1)
      AND (@CustomizableOnly IS NULL OR p.IsCustomizable = 1)
      AND (@InStockOnly IS NULL OR EXISTS (
          SELECT 1
          FROM dbo.ProductVariants pvs
          INNER JOIN dbo.InventoryVariants ivs ON ivs.ProductVariantId = pvs.ProductVariantId
          WHERE pvs.ProductId = p.ProductId AND pvs.IsActive = 1 AND ivs.AvailableQuantity > 0
      ))
      AND (@MinPrice IS NULL OR p.StartingPrice >= @MinPrice)
      AND (@MaxPrice IS NULL OR p.StartingPrice <= @MaxPrice)
      AND (@SearchTerm IS NULL OR (
          p.NameEn LIKE @SearchTerm OR p.NameHi LIKE @SearchTerm
          OR p.SkuPrefix LIKE @SearchTerm
          OR p.FabricEn LIKE @SearchTerm OR p.FabricHi LIKE @SearchTerm
      ))
  `;

  const countRes = await req.query<{ TotalCount: number }>(`
    SELECT COUNT(*) AS TotalCount
    FROM dbo.Products p
    INNER JOIN dbo.Categories c ON c.CategoryId = p.CategoryId
    ${whereClause}
  `);

  const rowsRes = await req.query<{
    ProductId: number;
    Slug: string;
    ProductType: string;
    CategorySlug: string;
    CategoryNameEn: string;
    CategoryNameHi: string;
    NameEn: string;
    NameHi: string;
    ShortDescriptionEn: string | null;
    ShortDescriptionHi: string | null;
    FabricEn: string | null;
    FabricHi: string | null;
    StartingPrice: number;
    MinDiscountPrice: number | null;
    IsCustomizable: boolean;
    IsFeatured: boolean;
    CardUrl: string | null;
    ThumbUrl: string | null;
    AltTextEn: string | null;
    AltTextHi: string | null;
    TotalAvailableStock: number | null;
  }>(`
    SELECT
      p.ProductId, p.Slug, p.ProductType,
      c.Slug AS CategorySlug, c.NameEn AS CategoryNameEn, c.NameHi AS CategoryNameHi,
      p.NameEn, p.NameHi, p.ShortDescriptionEn, p.ShortDescriptionHi,
      p.FabricEn, p.FabricHi, p.StartingPrice,
      (SELECT MIN(pv.DiscountPrice) FROM dbo.ProductVariants pv WHERE pv.ProductId = p.ProductId AND pv.IsActive = 1 AND pv.DiscountPrice IS NOT NULL) AS MinDiscountPrice,
      p.IsCustomizable, p.IsFeatured,
      img.CardUrl, img.ThumbnailUrl AS ThumbUrl, img.AltTextEn, img.AltTextHi,
      COALESCE((
        SELECT SUM(iv.AvailableQuantity)
        FROM dbo.ProductVariants pv2
        INNER JOIN dbo.InventoryVariants iv ON iv.ProductVariantId = pv2.ProductVariantId
        WHERE pv2.ProductId = p.ProductId AND pv2.IsActive = 1
      ), 0) AS TotalAvailableStock
    FROM dbo.Products p
    INNER JOIN dbo.Categories c ON c.CategoryId = p.CategoryId
    OUTER APPLY (
      SELECT TOP 1 CardUrl, ThumbnailUrl, AltTextEn, AltTextHi
      FROM dbo.ProductImages pi
      WHERE pi.ProductId = p.ProductId
      ORDER BY pi.IsPrimary DESC, pi.DisplayOrder ASC
    ) img
    ${whereClause}
    ORDER BY ${orderBy}
    OFFSET @Offset ROWS FETCH NEXT @PageSize ROWS ONLY
  `);

  return {
    total: countRes.recordset[0]?.TotalCount ?? 0,
    page,
    pageSize,
    items: rowsRes.recordset.map((r) => ({
      productId: Number(r.ProductId),
      slug: r.Slug,
      productType: r.ProductType,
      categorySlug: r.CategorySlug,
      categoryNameEn: r.CategoryNameEn,
      categoryNameHi: r.CategoryNameHi,
      nameEn: r.NameEn,
      nameHi: r.NameHi,
      shortDescriptionEn: r.ShortDescriptionEn,
      shortDescriptionHi: r.ShortDescriptionHi,
      fabricEn: r.FabricEn,
      fabricHi: r.FabricHi,
      startingPrice: Number(r.StartingPrice).toFixed(2),
      minDiscountPrice: r.MinDiscountPrice !== null ? Number(r.MinDiscountPrice).toFixed(2) : null,
      isCustomizable: Boolean(r.IsCustomizable),
      isFeatured: Boolean(r.IsFeatured),
      cardUrl: r.CardUrl ?? `/images/catalog/${r.Slug}-card.webp`,
      thumbUrl: r.ThumbUrl ?? `/images/catalog/${r.Slug}-thumb.webp`,
      altTextEn: r.AltTextEn ?? r.NameEn,
      altTextHi: r.AltTextHi ?? r.NameHi,
      totalAvailableStock: Number(r.TotalAvailableStock ?? 0),
    })),
  };
}

export const listPublishedProducts = unstable_cache(
  listPublishedProductsUncached,
  ["public-products-list"],
  { revalidate: 60, tags: ["products", "categories"] },
);

async function getPublishedProductBySlugUncached(slug: string) {
  const pool = await getDbPool();
  const prodRes = await pool.request().input("Slug", sql.VarChar(160), slug).query<{
    ProductId: number;
    CategoryId: number;
    CategorySlug: string;
    CategoryNameEn: string;
    CategoryNameHi: string;
    ProductType: string;
    Slug: string;
    SkuPrefix: string;
    NameEn: string;
    NameHi: string;
    DescriptionEn: string;
    DescriptionHi: string;
    FabricEn: string | null;
    FabricHi: string | null;
    CareInstructionsEn: string | null;
    CareInstructionsHi: string | null;
    CustomizationInfoEn: string | null;
    CustomizationInfoHi: string | null;
    IsCustomizable: boolean;
    StartingPrice: number;
    TaxRatePercent: number;
    HsnCode: string | null;
    SeoTitleEn: string | null;
    SeoTitleHi: string | null;
    SeoDescriptionEn: string | null;
    SeoDescriptionHi: string | null;
  }>(`
      SELECT TOP 1
        p.ProductId, p.CategoryId, c.Slug AS CategorySlug, c.NameEn AS CategoryNameEn, c.NameHi AS CategoryNameHi,
        p.ProductType, p.Slug, p.SkuPrefix, p.NameEn, p.NameHi, p.DescriptionEn, p.DescriptionHi,
        p.FabricEn, p.FabricHi, p.CareInstructionsEn, p.CareInstructionsHi,
        p.CustomizationInfoEn, p.CustomizationInfoHi, p.IsCustomizable, p.StartingPrice,
        p.TaxRatePercent, p.HsnCode, p.SeoTitleEn, p.SeoTitleHi, p.SeoDescriptionEn, p.SeoDescriptionHi
      FROM dbo.Products p
      INNER JOIN dbo.Categories c ON c.CategoryId = p.CategoryId
      WHERE p.Slug = @Slug AND p.Status = 'PUBLISHED'
    `);

  const product = prodRes.recordset[0];
  if (!product) return null;

  const [variantsRes, imagesRes, related] = await Promise.all([
    pool.request().input("ProductId", sql.BigInt, product.ProductId).query<{
      ProductVariantId: number;
      Sku: string;
      SizeCode: string | null;
      ColorNameEn: string;
      ColorNameHi: string | null;
      ColorHex: string | null;
      Unit: string;
      MinOrderQuantity: number;
      StepQuantity: number;
      SellingPrice: number;
      DiscountPrice: number | null;
      AvailableQuantity: number | null;
    }>(`
        SELECT
          pv.ProductVariantId, pv.Sku, pv.SizeCode, pv.ColorNameEn, pv.ColorNameHi, pv.ColorHex,
          pv.Unit, pv.MinOrderQuantity, pv.StepQuantity, pv.SellingPrice, pv.DiscountPrice,
          COALESCE(iv.AvailableQuantity, 0) AS AvailableQuantity
        FROM dbo.ProductVariants pv
        LEFT JOIN dbo.InventoryVariants iv ON iv.ProductVariantId = pv.ProductVariantId
        WHERE pv.ProductId = @ProductId AND pv.IsActive = 1
        ORDER BY pv.ProductVariantId ASC
      `),
    pool.request().input("ProductId", sql.BigInt, product.ProductId).query<{
      ProductImageId: number;
      ThumbnailUrl: string;
      CardUrl: string;
      DetailUrl: string;
      Width: number;
      Height: number;
      AltTextEn: string;
      AltTextHi: string | null;
      IsPrimary: boolean;
    }>(`
        SELECT ProductImageId, ThumbnailUrl, CardUrl, DetailUrl, Width, Height, AltTextEn, AltTextHi, IsPrimary
        FROM dbo.ProductImages
        WHERE ProductId = @ProductId
        ORDER BY IsPrimary DESC, DisplayOrder ASC
      `),
    listPublishedProductsUncached({
      categorySlug: product.CategorySlug,
      page: 1,
      pageSize: 4,
    }),
  ]);

  return {
    product: {
      productId: Number(product.ProductId),
      categorySlug: product.CategorySlug,
      categoryNameEn: product.CategoryNameEn,
      categoryNameHi: product.CategoryNameHi,
      productType: product.ProductType,
      slug: product.Slug,
      skuPrefix: product.SkuPrefix,
      nameEn: product.NameEn,
      nameHi: product.NameHi,
      descriptionEn: product.DescriptionEn,
      descriptionHi: product.DescriptionHi,
      fabricEn: product.FabricEn,
      fabricHi: product.FabricHi,
      careInstructionsEn: product.CareInstructionsEn,
      careInstructionsHi: product.CareInstructionsHi,
      customizationInfoEn: product.CustomizationInfoEn,
      customizationInfoHi: product.CustomizationInfoHi,
      isCustomizable: Boolean(product.IsCustomizable),
      startingPrice: Number(product.StartingPrice).toFixed(2),
      taxRatePercent: Number(product.TaxRatePercent),
      hsnCode: product.HsnCode,
      seoTitleEn: product.SeoTitleEn,
      seoTitleHi: product.SeoTitleHi,
      seoDescriptionEn: product.SeoDescriptionEn,
      seoDescriptionHi: product.SeoDescriptionHi,
    },
    variants: variantsRes.recordset.map((v) => ({
      productVariantId: Number(v.ProductVariantId),
      sku: v.Sku,
      sizeCode: v.SizeCode,
      colorNameEn: v.ColorNameEn,
      colorNameHi: v.ColorNameHi,
      colorHex: v.ColorHex,
      unit: v.Unit,
      minOrderQuantity: Number(v.MinOrderQuantity),
      stepQuantity: Number(v.StepQuantity),
      sellingPrice: Number(v.SellingPrice).toFixed(2),
      discountPrice: v.DiscountPrice !== null ? Number(v.DiscountPrice).toFixed(2) : null,
      availableQuantity: Number(v.AvailableQuantity ?? 0),
    })),
    images: imagesRes.recordset.map((im) => ({
      productImageId: Number(im.ProductImageId),
      thumbnailUrl: im.ThumbnailUrl,
      cardUrl: im.CardUrl,
      detailUrl: im.DetailUrl,
      width: im.Width,
      height: im.Height,
      altTextEn: im.AltTextEn,
      altTextHi: im.AltTextHi,
    })),
    related: related.items.filter((item) => item.slug !== slug).slice(0, 3),
  };
}

export const getPublishedProductBySlug = unstable_cache(
  getPublishedProductBySlugUncached,
  ["public-product-detail"],
  { revalidate: 120, tags: ["products"] },
);

export const getCachedServices = unstable_cache(
  async () => {
    const pool = await getDbPool();
    const res = await pool.request().query<{
      ServiceId: number;
      Slug: string;
      ServiceGroup: string;
      PricingMode: "FIXED" | "STARTING_FROM" | "CUSTOM_QUOTATION";
      NameEn: string;
      NameHi: string;
      DescriptionEn: string;
      DescriptionHi: string;
      EstimatedDaysMin: number;
      EstimatedDaysMax: number;
      TierLabelEn: string | null;
      TierLabelHi: string | null;
      BasePrice: number | null;
    }>(`
      SELECT
        s.ServiceId, s.Slug, s.ServiceGroup, s.PricingMode,
        s.NameEn, s.NameHi, s.DescriptionEn, s.DescriptionHi,
        s.EstimatedDaysMin, s.EstimatedDaysMax,
        sp.TierLabelEn, sp.TierLabelHi,
        CASE WHEN s.PricingMode = 'CUSTOM_QUOTATION' THEN NULL ELSE sp.BasePrice END AS BasePrice
      FROM dbo.Services s
      OUTER APPLY (
        SELECT TOP 1 TierLabelEn, TierLabelHi, BasePrice
        FROM dbo.ServicePricing sp
        WHERE sp.ServiceId = s.ServiceId AND sp.IsActive = 1
        ORDER BY sp.ServicePricingId ASC
      ) sp
      WHERE s.IsActive = 1
      ORDER BY s.ServiceId ASC
    `);

    return res.recordset.map((r) => ({
      serviceId: r.ServiceId,
      slug: r.Slug,
      serviceGroup: r.ServiceGroup,
      pricingMode: r.PricingMode,
      nameEn: r.NameEn,
      nameHi: r.NameHi,
      descriptionEn: r.DescriptionEn,
      descriptionHi: r.DescriptionHi,
      estimatedDaysMin: r.EstimatedDaysMin,
      estimatedDaysMax: r.EstimatedDaysMax,
      tierLabelEn: r.TierLabelEn,
      tierLabelHi: r.TierLabelHi,
      basePrice: r.BasePrice !== null ? Number(r.BasePrice).toFixed(2) : null,
    }));
  },
  ["public-services"],
  { revalidate: 300, tags: ["services"] },
);

export const getPublishedContentPage = unstable_cache(
  async (pageKey: string) => {
    const pool = await getDbPool();
    const res = await pool.request().input("PageKey", sql.VarChar(80), pageKey).query<{
      PageKey: string;
      TitleEn: string;
      TitleHi: string;
      BodyJsonEn: string;
      BodyJsonHi: string;
      SeoTitleEn: string | null;
      SeoTitleHi: string | null;
      SeoDescriptionEn: string | null;
      SeoDescriptionHi: string | null;
    }>(`
        SELECT TOP 1 PageKey, TitleEn, TitleHi, BodyJsonEn, BodyJsonHi, SeoTitleEn, SeoTitleHi, SeoDescriptionEn, SeoDescriptionHi
        FROM dbo.ContentPages
        WHERE PageKey = @PageKey AND IsPublished = 1
      `);

    return res.recordset[0] ?? null;
  },
  ["public-content-page"],
  { revalidate: 300, tags: ["content-pages"] },
);

export async function listApprovedReviews(limit = 12, productId?: number) {
  const pool = await getDbPool();
  const res = await pool
    .request()
    .input("Limit", sql.Int, Math.min(30, limit))
    .input("ProductId", sql.BigInt, productId ?? null).query<{
    ReviewId: number;
    CustomerName: string;
    Rating: number;
    Title: string;
    Body: string;
    VerifiedPurchase: boolean;
    CreatedAtUtc: Date;
  }>(`
      SELECT TOP (@Limit)
        r.ReviewId, cp.FullName AS CustomerName, r.Rating, r.Title, r.Body, r.VerifiedPurchase, r.CreatedAtUtc
      FROM dbo.Reviews r
      INNER JOIN dbo.CustomerProfiles cp ON cp.CustomerProfileId = r.CustomerProfileId
      WHERE r.ModerationStatus = 'APPROVED'
        AND (@ProductId IS NULL OR r.ProductId = @ProductId)
      ORDER BY r.CreatedAtUtc DESC
    `);

  return res.recordset;
}

export const getCachedPublishedProductsShowcase = unstable_cache(
  async (params: { categorySlug?: string; featuredOnly?: boolean; pageSize?: number }) => {
    return listPublishedProductsUncached({
      categorySlug: params.categorySlug,
      featuredOnly: params.featuredOnly,
      page: 1,
      pageSize: params.pageSize ?? 6,
    });
  },
  ["public-products-showcase"],
  { revalidate: 60, tags: ["products"] },
);

export const getCachedApprovedReviews = unstable_cache(
  async (limit = 6) => {
    return listApprovedReviews(limit);
  },
  ["public-approved-reviews"],
  { revalidate: 120, tags: ["reviews"] },
);

export const getCachedApprovedProductReviews = unstable_cache(
  async (productId: number, limit = 10) => {
    return listApprovedReviews(limit, productId);
  },
  ["public-product-reviews"],
  { revalidate: 120, tags: ["reviews"] },
);
