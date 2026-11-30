import { NextRequest } from "next/server";
import { CartItemUpsertSchema } from "@/shared/schemas/commerce";
import { apiError, apiOk, requireCustomer } from "@/backend/auth/guards";
import {
  getCustomerCartSummary,
  removeCartItem,
  upsertCartItem,
} from "@/database/repositories/commerce.repository";

export async function GET(req: NextRequest) {
  const auth = await requireCustomer();
  if (!auth.ok) return auth.response;

  const coupon = req.nextUrl.searchParams.get("coupon");
  const summary = await getCustomerCartSummary(auth.session.customerProfileId, coupon);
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

  const summary = await getCustomerCartSummary(auth.session.customerProfileId);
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
  const summary = await getCustomerCartSummary(auth.session.customerProfileId);
  return apiOk(summary);
}
