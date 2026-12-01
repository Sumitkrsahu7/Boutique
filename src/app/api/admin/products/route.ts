import { NextRequest } from "next/server";
import { revalidateTag } from "next/cache";
import { z } from "zod";
import { MAX_PRIVATE_UPLOAD_BYTES } from "@/shared/constants/boutique";
import { getDbPool, sql } from "@/database/connection/pool";
import { withTransaction } from "@/database/connection/tx";
import {
  apiError,
  apiOk,
  enforceSharedRateLimit,
  getClientIp,
  recordAuditLog,
  requireAdmin,
} from "@/backend/auth/guards";
import {
  deletePublicImageVariantsBestEffort,
  savePublicProductImageVariants,
  StorageValidationError,
} from "@/backend/integrations/storage";

const CreateProductSchema = z.object({
  categoryId: z.number().int().positive(),
  productType: z.enum(["READY_MADE", "DESIGNER_OUTFIT", "FABRIC_MATERIAL"]),
  slug: z
    .string()
    .regex(/^[a-z0-9-]+$/)
    .min(3)
    .max(160),
  skuPrefix: z.string().min(3).max(40),
  nameEn: z.string().min(2).max(200),
  nameHi: z.string().min(2).max(200),
  shortDescriptionEn: z.string().max(400).optional(),
  shortDescriptionHi: z.string().max(400).optional(),
  descriptionEn: z.string().min(5),
  descriptionHi: z.string().min(5),
  fabricEn: z.string().max(150).optional(),
  fabricHi: z.string().max(150).optional(),
  startingPrice: z.number().nonnegative(),
  taxRatePercent: z.number().min(0).max(28).default(5),
  isCustomizable: z.boolean().default(false),
  isFeatured: z.boolean().default(false),
  status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]).default("PUBLISHED"),
  initialStockQty: z.number().nonnegative().default(5),
  unit: z.enum(["PIECE", "METER", "ROLL", "SET"]).default("PIECE"),
});

const PatchProductSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("UPDATE_PRODUCT"),
    productId: z.number().int().positive(),
    categoryId: z.number().int().positive(),
    nameEn: z.string().min(2).max(200),
    nameHi: z.string().min(2).max(200),
    shortDescriptionEn: z.string().max(400).nullable().optional(),
    shortDescriptionHi: z.string().max(400).nullable().optional(),
    descriptionEn: z.string().min(5),
    descriptionHi: z.string().min(5),
    fabricEn: z.string().max(150).nullable().optional(),
    fabricHi: z.string().max(150).nullable().optional(),
    startingPrice: z.number().nonnegative(),
    taxRatePercent: z.number().min(0).max(28),
    isCustomizable: z.boolean(),
    isFeatured: z.boolean(),
    status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]),
  }),
  z.object({
    action: z.literal("ADD_VARIANT"),
    productId: z.number().int().positive(),
    sku: z.string().min(3).max(60),
    sizeCode: z.string().max(30).nullable().optional(),
    colorNameEn: z.string().min(2).max(60),
    colorNameHi: z.string().max(60).nullable().optional(),
    unit: z.enum(["PIECE", "METER", "ROLL", "SET"]).default("PIECE"),
    sellingPrice: z.number().nonnegative(),
    initialStockQty: z.number().nonnegative().default(5),
  }),
]);

export async function GET(req: NextRequest) {
  const auth = await requireAdmin("products.read");
  if (!auth.ok) return auth.response;

  const pool = await getDbPool();
  const res = await pool.request().query(`
    ;WITH TopProducts AS (
      SELECT TOP 80 ProductId
      FROM dbo.Products
      ORDER BY UpdatedAtUtc DESC
    )
    SELECT
      p.ProductId, p.CategoryId, p.Slug, p.SkuPrefix, p.ProductType, p.NameEn, p.NameHi,
      p.ShortDescriptionEn, p.ShortDescriptionHi, p.DescriptionEn, p.DescriptionHi,
      p.FabricEn, p.FabricHi, p.StartingPrice, p.TaxRatePercent, p.Status,
      p.IsFeatured, p.IsCustomizable, p.UpdatedAtUtc,
      c.NameEn AS CategoryNameEn,
      img.PrimaryImageUrl,
      COALESCE(varAgg.VariantCount, 0) AS VariantCount,
      COALESCE(varAgg.AvailableStock, 0) AS AvailableStock
    FROM TopProducts tp
    INNER JOIN dbo.Products p ON p.ProductId = tp.ProductId
    INNER JOIN dbo.Categories c ON c.CategoryId = p.CategoryId
    OUTER APPLY (
      SELECT TOP 1 pi.CardUrl AS PrimaryImageUrl
      FROM dbo.ProductImages pi
      WHERE pi.ProductId = p.ProductId
      ORDER BY pi.IsPrimary DESC, pi.DisplayOrder ASC
    ) img
    OUTER APPLY (
      SELECT
        COALESCE(SUM(CASE WHEN pv.IsActive = 1 THEN 1 ELSE 0 END), 0) AS VariantCount,
        COALESCE(SUM(iv.AvailableQuantity), 0) AS AvailableStock
      FROM dbo.ProductVariants pv
      LEFT JOIN dbo.InventoryVariants iv ON iv.ProductVariantId = pv.ProductVariantId
      WHERE pv.ProductId = p.ProductId
    ) varAgg
    ORDER BY p.UpdatedAtUtc DESC
  `);

  if (req.nextUrl.searchParams.get("includeMeta") === "1") {
    const cats = await pool.request().query(`
      SELECT CategoryId, Slug, CategoryType, NameEn, NameHi
      FROM dbo.Categories
      WHERE IsActive = 1
      ORDER BY DisplayOrder ASC, CategoryId ASC
    `);
    return apiOk({ products: res.recordset, categories: cats.recordset });
  }

  return apiOk(res.recordset);
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin("products.write");
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = CreateProductSchema.safeParse(body);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", "Invalid product details.", 400, parsed.error.flatten());
  }

  try {
    const productId = await withTransaction(async (tx) => {
      const p = parsed.data;
      const insP = await new sql.Request(tx)
        .input("CatId", sql.Int, p.categoryId)
        .input("Type", sql.VarChar(20), p.productType)
        .input("Slug", sql.VarChar(160), p.slug)
        .input("SkuPrefix", sql.VarChar(40), p.skuPrefix)
        .input("NameEn", sql.NVarChar(200), p.nameEn)
        .input("NameHi", sql.NVarChar(200), p.nameHi)
        .input("ShortEn", sql.NVarChar(400), p.shortDescriptionEn ?? null)
        .input("ShortHi", sql.NVarChar(400), p.shortDescriptionHi ?? null)
        .input("DescEn", sql.NVarChar(sql.MAX), p.descriptionEn)
        .input("DescHi", sql.NVarChar(sql.MAX), p.descriptionHi)
        .input("FabEn", sql.NVarChar(150), p.fabricEn ?? null)
        .input("FabHi", sql.NVarChar(150), p.fabricHi ?? null)
        .input("Custom", sql.Bit, p.isCustomizable ? 1 : 0)
        .input("Price", sql.Decimal(12, 2), p.startingPrice)
        .input("Tax", sql.Decimal(5, 2), p.taxRatePercent)
        .input("Featured", sql.Bit, p.isFeatured ? 1 : 0)
        .input("Status", sql.VarChar(20), p.status).query<{ ProductId: number }>(`
          INSERT INTO dbo.Products (
            CategoryId, ProductType, Slug, SkuPrefix, NameEn, NameHi, ShortDescriptionEn, ShortDescriptionHi,
            DescriptionEn, DescriptionHi, FabricEn, FabricHi, IsCustomizable, StartingPrice, TaxRatePercent, IsFeatured, Status
          )
          OUTPUT INSERTED.ProductId
          VALUES (
            @CatId, @Type, @Slug, @SkuPrefix, @NameEn, @NameHi, @ShortEn, @ShortHi,
            @DescEn, @DescHi, @FabEn, @FabHi, @Custom, @Price, @Tax, @Featured, @Status
          )
        `);
      const pid = insP.recordset[0]!.ProductId;

      const sku = `${p.skuPrefix}-STD`;
      const insVar = await new sql.Request(tx)
        .input("Pid", sql.BigInt, pid)
        .input("Sku", sql.VarChar(60), sku)
        .input("Unit", sql.VarChar(20), p.unit)
        .input("Price", sql.Decimal(12, 2), p.startingPrice).query<{ ProductVariantId: number }>(`
          INSERT INTO dbo.ProductVariants (ProductId, Sku, SizeCode, ColorNameEn, Unit, SellingPrice)
          OUTPUT INSERTED.ProductVariantId
          VALUES (@Pid, @Sku, 'STD', N'Signature', @Unit, @Price)
        `);
      const pvId = insVar.recordset[0]!.ProductVariantId;

      const invType = p.productType === "FABRIC_MATERIAL" ? "FABRIC" : "READY_MADE";
      const insInv = await new sql.Request(tx)
        .input("Type", sql.VarChar(20), invType)
        .input("Pid", sql.BigInt, pid)
        .input("Sku", sql.VarChar(60), p.skuPrefix)
        .input("NameEn", sql.NVarChar(200), p.nameEn)
        .input("Unit", sql.VarChar(20), p.unit).query<{ InventoryItemId: number }>(`
          INSERT INTO dbo.InventoryItems (ItemType, ProductId, Sku, NameEn, Unit, ReorderThreshold)
          OUTPUT INSERTED.InventoryItemId
          VALUES (@Type, @Pid, @Sku, @NameEn, @Unit, 2.000)
        `);

      await new sql.Request(tx)
        .input("ItemId", sql.BigInt, insInv.recordset[0]!.InventoryItemId)
        .input("PvId", sql.BigInt, pvId)
        .input("Code", sql.VarChar(60), sku)
        .input("Cost", sql.Decimal(12, 2), Number((p.startingPrice * 0.5).toFixed(2)))
        .input("Sell", sql.Decimal(12, 2), p.startingPrice)
        .input("Qty", sql.Decimal(12, 3), p.initialStockQty).query(`
          INSERT INTO dbo.InventoryVariants (InventoryItemId, ProductVariantId, VariantCode, UnitCost, SellingPrice, OnHandQuantity)
          VALUES (@ItemId, @PvId, @Code, @Cost, @Sell, @Qty)
        `);

      return pid;
    });

    revalidateTag("categories", { expire: 0 });
    revalidateTag("products", { expire: 0 });
    await recordAuditLog({
      actorUserId: auth.session.userId,
      actorRole: auth.session.roles[0],
      action: "PRODUCT_CREATED",
      entityType: "PRODUCT",
      entityId: productId,
      after: { slug: parsed.data.slug, nameEn: parsed.data.nameEn },
      ipAddress: getClientIp(req),
    });

    return apiOk({ productId }, 201);
  } catch {
    return apiError(
      "PRODUCT_CREATE_FAILED",
      "Could not create product (verify unique slug and SKU prefix).",
      409,
    );
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdmin("products.write");
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = PatchProductSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(
      "VALIDATION_ERROR",
      "Invalid product update payload.",
      400,
      parsed.error.flatten(),
    );
  }

  const pool = await getDbPool();
  if (parsed.data.action === "UPDATE_PRODUCT") {
    const d = parsed.data;
    const upd = await pool
      .request()
      .input("Pid", sql.BigInt, d.productId)
      .input("CatId", sql.Int, d.categoryId)
      .input("NameEn", sql.NVarChar(200), d.nameEn)
      .input("NameHi", sql.NVarChar(200), d.nameHi)
      .input("ShortEn", sql.NVarChar(400), d.shortDescriptionEn ?? null)
      .input("ShortHi", sql.NVarChar(400), d.shortDescriptionHi ?? null)
      .input("DescEn", sql.NVarChar(sql.MAX), d.descriptionEn)
      .input("DescHi", sql.NVarChar(sql.MAX), d.descriptionHi)
      .input("FabEn", sql.NVarChar(150), d.fabricEn ?? null)
      .input("FabHi", sql.NVarChar(150), d.fabricHi ?? null)
      .input("Price", sql.Decimal(12, 2), d.startingPrice)
      .input("Tax", sql.Decimal(5, 2), d.taxRatePercent)
      .input("Custom", sql.Bit, d.isCustomizable ? 1 : 0)
      .input("Featured", sql.Bit, d.isFeatured ? 1 : 0)
      .input("Status", sql.VarChar(20), d.status).query(`
        UPDATE dbo.Products
        SET CategoryId = @CatId,
            NameEn = @NameEn,
            NameHi = @NameHi,
            ShortDescriptionEn = @ShortEn,
            ShortDescriptionHi = @ShortHi,
            DescriptionEn = @DescEn,
            DescriptionHi = @DescHi,
            FabricEn = @FabEn,
            FabricHi = @FabHi,
            StartingPrice = @Price,
            TaxRatePercent = @Tax,
            IsCustomizable = @Custom,
            IsFeatured = @Featured,
            Status = @Status,
            UpdatedAtUtc = SYSUTCDATETIME()
        WHERE ProductId = @Pid
      `);

    if ((upd.rowsAffected[0] ?? 0) === 0) {
      return apiError("NOT_FOUND", "Product not found.", 404);
    }

    revalidateTag("categories", { expire: 0 });
    revalidateTag("products", { expire: 0 });
    await recordAuditLog({
      actorUserId: auth.session.userId,
      actorRole: auth.session.roles[0],
      action: "PRODUCT_UPDATED",
      entityType: "PRODUCT",
      entityId: d.productId,
      after: { status: d.status, startingPrice: d.startingPrice, isFeatured: d.isFeatured },
      ipAddress: getClientIp(req),
    });

    return apiOk({ updated: true });
  }

  try {
    const v = parsed.data;
    const variantId = await withTransaction(async (tx) => {
      const prodRes = await new sql.Request(tx)
        .input("Pid", sql.BigInt, v.productId)
        .query<{ ProductId: number; ProductType: string; NameEn: string }>(
          "SELECT TOP 1 ProductId, ProductType, NameEn FROM dbo.Products WHERE ProductId = @Pid",
        );
      const prod = prodRes.recordset[0];
      if (!prod) {
        return null;
      }

      const insVar = await new sql.Request(tx)
        .input("Pid", sql.BigInt, v.productId)
        .input("Sku", sql.VarChar(60), v.sku.trim().toUpperCase())
        .input("Size", sql.VarChar(30), v.sizeCode?.trim() || "STD")
        .input("ColorEn", sql.NVarChar(60), v.colorNameEn.trim())
        .input("ColorHi", sql.NVarChar(60), v.colorNameHi?.trim() || null)
        .input("Unit", sql.VarChar(20), v.unit)
        .input("Price", sql.Decimal(12, 2), v.sellingPrice).query<{ ProductVariantId: number }>(`
          INSERT INTO dbo.ProductVariants (ProductId, Sku, SizeCode, ColorNameEn, ColorNameHi, Unit, SellingPrice)
          OUTPUT INSERTED.ProductVariantId
          VALUES (@Pid, @Sku, @Size, @ColorEn, @ColorHi, @Unit, @Price)
        `);
      const pvId = insVar.recordset[0]!.ProductVariantId;

      const invType = prod.ProductType === "FABRIC_MATERIAL" ? "FABRIC" : "READY_MADE";
      let invItemId: number;
      const existingInv = await new sql.Request(tx)
        .input("Pid", sql.BigInt, v.productId)
        .query<{ InventoryItemId: number }>(
          "SELECT TOP 1 InventoryItemId FROM dbo.InventoryItems WHERE ProductId = @Pid",
        );
      if (existingInv.recordset[0]) {
        invItemId = existingInv.recordset[0].InventoryItemId;
      } else {
        const insInv = await new sql.Request(tx)
          .input("Type", sql.VarChar(20), invType)
          .input("Pid", sql.BigInt, v.productId)
          .input("Sku", sql.VarChar(60), v.sku.trim().toUpperCase())
          .input("NameEn", sql.NVarChar(200), prod.NameEn)
          .input("Unit", sql.VarChar(20), v.unit).query<{ InventoryItemId: number }>(`
            INSERT INTO dbo.InventoryItems (ItemType, ProductId, Sku, NameEn, Unit, ReorderThreshold)
            OUTPUT INSERTED.InventoryItemId
            VALUES (@Type, @Pid, @Sku, @NameEn, @Unit, 2.000)
          `);
        invItemId = insInv.recordset[0]!.InventoryItemId;
      }

      await new sql.Request(tx)
        .input("ItemId", sql.BigInt, invItemId)
        .input("PvId", sql.BigInt, pvId)
        .input("Code", sql.VarChar(60), v.sku.trim().toUpperCase())
        .input("ColorHi", sql.NVarChar(80), v.colorNameHi?.trim() || null)
        .input("Cost", sql.Decimal(12, 2), Number((v.sellingPrice * 0.5).toFixed(2)))
        .input("Sell", sql.Decimal(12, 2), v.sellingPrice)
        .input("Qty", sql.Decimal(12, 3), v.initialStockQty).query(`
          INSERT INTO dbo.InventoryVariants (InventoryItemId, ProductVariantId, VariantCode, ColorNameHi, UnitCost, SellingPrice, OnHandQuantity)
          VALUES (@ItemId, @PvId, @Code, @ColorHi, @Cost, @Sell, @Qty)
        `);

      return pvId;
    });

    if (!variantId) {
      return apiError("NOT_FOUND", "Product not found.", 404);
    }

    revalidateTag("products", { expire: 0 });
    await recordAuditLog({
      actorUserId: auth.session.userId,
      actorRole: auth.session.roles[0],
      action: "PRODUCT_VARIANT_ADDED",
      entityType: "PRODUCT",
      entityId: v.productId,
      after: { productVariantId: variantId, sku: v.sku },
      ipAddress: getClientIp(req),
    });

    return apiOk({ productVariantId: variantId }, 201);
  } catch {
    return apiError(
      "VARIANT_CREATE_FAILED",
      "Could not create product variant (verify unique SKU).",
      409,
    );
  }
}

export async function PUT(req: NextRequest) {
  const auth = await requireAdmin("products.write");
  if (!auth.ok) return auth.response;

  const contentLengthHeader = req.headers.get("content-length");
  if (contentLengthHeader) {
    const contentLength = Number(contentLengthHeader);
    if (Number.isFinite(contentLength) && contentLength > MAX_PRIVATE_UPLOAD_BYTES + 262_144) {
      return apiError("FILE_TOO_LARGE", "Image file exceeds 10 MB upload limit.", 413);
    }
  }

  if (!(await enforceSharedRateLimit(`admin-upload:${auth.session.userId}`, 30, 300))) {
    return apiError("RATE_LIMITED", "Too many image uploads. Please wait a few minutes.", 429);
  }

  const formData = await req.formData().catch(() => null);
  const productId = Number(formData?.get("productId"));
  const file = formData?.get("file");
  const altTextEn = String(formData?.get("altTextEn") ?? "").trim();
  const altTextHi = String(formData?.get("altTextHi") ?? "").trim();
  const isPrimary = String(formData?.get("isPrimary") ?? "true") !== "false";

  if (!Number.isInteger(productId) || productId <= 0) {
    return apiError("VALIDATION_ERROR", "Valid productId is required.", 400);
  }
  if (!(file instanceof File)) {
    return apiError("FILE_REQUIRED", "Upload field 'file' is required.", 400);
  }
  if (file.size <= 0) {
    return apiError("EMPTY_FILE", "Image file cannot be empty.", 400);
  }
  if (file.size > MAX_PRIVATE_UPLOAD_BYTES) {
    return apiError("FILE_TOO_LARGE", "Image file exceeds 10 MB upload limit.", 413);
  }

  const pool = await getDbPool();
  const prodRes = await pool
    .request()
    .input("Pid", sql.BigInt, productId)
    .query<{ ProductId: number; Slug: string; NameEn: string; NameHi: string }>(
      "SELECT TOP 1 ProductId, Slug, NameEn, NameHi FROM dbo.Products WHERE ProductId = @Pid",
    );
  const prod = prodRes.recordset[0];
  if (!prod) {
    return apiError("NOT_FOUND", "Product not found.", 404);
  }

  let createdUrls: string[] = [];
  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    const variants = await savePublicProductImageVariants({ buffer, slugPrefix: prod.Slug });
    createdUrls = [variants.thumbnailUrl, variants.cardUrl, variants.detailUrl];

    const imageId = await withTransaction(async (tx) => {
      if (isPrimary) {
        await new sql.Request(tx)
          .input("Pid", sql.BigInt, productId)
          .query("UPDATE dbo.ProductImages SET IsPrimary = 0 WHERE ProductId = @Pid");
      }
      const insImg = await new sql.Request(tx)
        .input("Pid", sql.BigInt, productId)
        .input("Thumb", sql.NVarChar(500), variants.thumbnailUrl)
        .input("Card", sql.NVarChar(500), variants.cardUrl)
        .input("Detail", sql.NVarChar(500), variants.detailUrl)
        .input("W", sql.Int, variants.width)
        .input("H", sql.Int, variants.height)
        .input("AltEn", sql.NVarChar(250), (altTextEn || prod.NameEn).slice(0, 250))
        .input("AltHi", sql.NVarChar(250), (altTextHi || prod.NameHi).slice(0, 250))
        .input("Primary", sql.Bit, isPrimary ? 1 : 0).query<{ ProductImageId: number }>(`
          INSERT INTO dbo.ProductImages (
            ProductId, ThumbnailUrl, CardUrl, DetailUrl, Width, Height, AltTextEn, AltTextHi, IsPrimary, DisplayOrder
          )
          OUTPUT INSERTED.ProductImageId
          VALUES (@Pid, @Thumb, @Card, @Detail, @W, @H, @AltEn, @AltHi, @Primary, 0)
        `);
      return insImg.recordset[0]!.ProductImageId;
    });

    revalidateTag("products", { expire: 0 });
    await recordAuditLog({
      actorUserId: auth.session.userId,
      actorRole: auth.session.roles[0],
      action: "PRODUCT_IMAGE_UPLOADED",
      entityType: "PRODUCT",
      entityId: productId,
      after: { productImageId: imageId, cardUrl: variants.cardUrl, isPrimary },
      ipAddress: getClientIp(req),
    });

    return apiOk({ productImageId: imageId, ...variants }, 201);
  } catch (err) {
    if (createdUrls.length > 0) {
      await deletePublicImageVariantsBestEffort(createdUrls);
    }
    if (err instanceof StorageValidationError) {
      return apiError("IMAGE_UPLOAD_FAILED", err.message, 400);
    }
    return apiError("IMAGE_UPLOAD_FAILED", "Could not upload product image.", 400);
  }
}
