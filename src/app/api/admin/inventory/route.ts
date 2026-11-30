import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiOk, getClientIp, recordAuditLog, requireAdmin } from "@/backend/auth/guards";
import { adjustInventoryStock, listInventoryAdmin } from "@/database/repositories/admin.repository";

const AdjustSchema = z.object({
  inventoryVariantId: z.number().int().positive(),
  quantityDelta: z.number().refine((v) => v !== 0, "Adjustment cannot be zero"),
  reason: z.string().min(4).max(500),
});

export async function GET(req: NextRequest) {
  const auth = await requireAdmin("inventory.read");
  if (!auth.ok) return auth.response;

  const t = req.nextUrl.searchParams.get("type");
  const itemType = t === "READY_MADE" || t === "FABRIC" || t === "MATERIAL" ? t : undefined;
  const rows = await listInventoryAdmin(itemType);
  return apiOk(rows);
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin("inventory.write");
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = AdjustSchema.safeParse(body);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", "Invalid stock adjustment.", 400, parsed.error.flatten());
  }

  const result = await adjustInventoryStock({
    inventoryVariantId: parsed.data.inventoryVariantId,
    staffProfileId: auth.session.staffProfileId,
    staffUserId: auth.session.userId,
    quantityDelta: parsed.data.quantityDelta,
    reason: parsed.data.reason,
  });

  if (!result.ok) {
    return apiError("STOCK_ADJUSTMENT_REJECTED", result.message, 400);
  }

  await recordAuditLog({
    actorUserId: auth.session.userId,
    actorRole: auth.session.roles[0],
    action: "INVENTORY_ADJUSTED",
    entityType: "INVENTORY_VARIANT",
    entityId: parsed.data.inventoryVariantId,
    after: {
      delta: parsed.data.quantityDelta,
      newOnHand: result.newOnHand,
      reason: parsed.data.reason,
    },
    ipAddress: getClientIp(req),
  });

  return apiOk(result);
}
