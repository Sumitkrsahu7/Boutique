import { NextRequest } from "next/server";
import { getDbPool, sql } from "@/database/connection/pool";
import { CartItemUpsertSchema } from "@/shared/schemas/commerce";
import { apiError, apiOk, requireCustomer } from "@/backend/auth/guards";
import {
  getCustomerCartSummary,
  removeCartItem,
  upsertCartItem,
} from "@/database/repositories/commerce.repository";

async function enrichCartSummaryWithVariantBounds(
  summary: Awaited<ReturnType<typeof getCustomerCartSummary>>,
) {
  if (!summary.items.length) {
    return summary;
  }
  const pool = await getDbPool();
  const variantIds = Array.from(
    new Set(summary.items.map((i) => Number(i.productVariantId))),
  ).filter((id) => Number.isInteger(id) && id > 0);
  if (!variantIds.length) {
    return summary;
  }

  const req = pool.request();
  const placeholders = variantIds.map((id, idx) => {
    const paramName = `VarId${idx}`;
    req.input(paramName, sql.BigInt, id);
    return `@${paramName}`;
  });

  const res = await req.query<{
    ProductVariantId: number;
    MinOrderQuantity: number;
    StepQuantity: number;
  }>(
    `SELECT ProductVariantId, MinOrderQuantity, StepQuantity FROM dbo.ProductVariants WHERE ProductVariantId IN (${placeholders.join(",")})`,
  );

  const boundsByVariant = new Map(
    res.recordset.map((r) => [
      Number(r.ProductVariantId),
      {
        minOrderQuantity: Number(r.MinOrderQuantity || 1),
        stepQuantity: Number(r.StepQuantity || 1),
      },
    ]),
  );

  return {
    ...summary,
    items: summary.items.map((item) => {
      const bounds = boundsByVariant.get(Number(item.productVariantId));
      return {
        ...item,
        productVariantId: Number(item.productVariantId),
        minOrderQuantity: bounds?.minOrderQuantity ?? 1,
        stepQuantity: bounds?.stepQuantity ?? (item.unit === "METER" ? 0.25 : 1),
      };
    }),
  };
}

export async function GET(req: NextRequest) {
  const auth = await requireCustomer();
  if (!auth.ok) return auth.response;

  const coupon = req.nextUrl.searchParams.get("coupon");
  const summary = await enrichCartSummaryWithVariantBounds(
    await getCustomerCartSummary(auth.session.customerProfileId, coupon),
  );
  return apiOk(summary);
}

export async function POST(req: NextRequest) {
  const auth = await requireCustomer();
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = CartItemUpsertSchema.safeParse(body);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", "Invalid cart item details.", 400, parsed.error.flatten());
  }

  const res = await upsertCartItem({
    customerProfileId: auth.session.customerProfileId,
    productVariantId: parsed.data.productVariantId,
    quantity: parsed.data.quantity,
    customizationNote: parsed.data.customizationNote,
  });

  if (!res.ok) {
    return apiError(res.code, res.message, 400);
  }

  const summary = await enrichCartSummaryWithVariantBounds(
    await getCustomerCartSummary(auth.session.customerProfileId),
  );
  return apiOk(summary);
}

export async function DELETE(req: NextRequest) {
  const auth = await requireCustomer();
  if (!auth.ok) return auth.response;

  const variantId = Number(req.nextUrl.searchParams.get("variantId"));
  if (!Number.isInteger(variantId) || variantId <= 0) {
    return apiError("INVALID_VARIANT", "Valid variantId required.", 400);
  }

  await removeCartItem(auth.session.customerProfileId, variantId);
  const summary = await enrichCartSummaryWithVariantBounds(
    await getCustomerCartSummary(auth.session.customerProfileId),
  );
  return apiOk(summary);
}
