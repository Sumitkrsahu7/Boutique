import { NextRequest } from "next/server";
import { apiError, apiOk } from "@/backend/auth/guards";
import { listPublishedProducts } from "@/database/repositories/storefront.repository";

const ALLOWED_PRODUCT_TYPES = new Set(["READY_MADE", "DESIGNER_OUTFIT", "FABRIC_MATERIAL"]);

function parseOptionalNonNegNumber(raw: string | null): number | undefined | null {
  if (raw === null || raw === "") return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 10_000_000) return null;
  return parsed;
}

function parsePositiveIntWithBounds(
  raw: string | null,
  fallback: number,
  max: number,
): number | null {
  if (raw === null || raw === "") return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > max) return null;
  return parsed;
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const sortParam = sp.get("sort");
  const sort =
    sortParam === "price_asc" || sortParam === "price_desc" || sortParam === "newest"
      ? sortParam
      : "featured";

  const productTypeRaw = sp.get("type");
  if (productTypeRaw && !ALLOWED_PRODUCT_TYPES.has(productTypeRaw)) {
    return apiError("VALIDATION_ERROR", "Invalid product type filter.", 400);
  }

  const minPrice = parseOptionalNonNegNumber(sp.get("minPrice"));
  const maxPrice = parseOptionalNonNegNumber(sp.get("maxPrice"));
  if (minPrice === null || maxPrice === null) {
    return apiError("VALIDATION_ERROR", "Invalid price range parameters.", 400);
  }

  const page = parsePositiveIntWithBounds(sp.get("page"), 1, 500);
  const pageSize = parsePositiveIntWithBounds(sp.get("pageSize"), 12, 48);
  if (page === null || pageSize === null) {
    return apiError("VALIDATION_ERROR", "Invalid pagination parameters.", 400);
  }

  const data = await listPublishedProducts({
    categorySlug: sp.get("category") ?? undefined,
    productType: productTypeRaw ?? undefined,
    search: sp.get("q") ?? undefined,
    featuredOnly: sp.get("featured") === "1",
    customizableOnly: sp.get("customizable") === "1",
    inStockOnly: sp.get("inStock") === "1",
    minPrice,
    maxPrice,
    sort,
    page,
    pageSize,
  });

  return apiOk(data.items, 200, {
    total: data.total,
    page: data.page,
    pageSize: data.pageSize,
  });
}
