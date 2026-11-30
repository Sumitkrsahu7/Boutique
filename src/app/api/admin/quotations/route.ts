import { NextRequest } from "next/server";
import { QuotationCreateSchema } from "@/shared/schemas/commerce";
import { apiError, apiOk, getClientIp, recordAuditLog, requireAdmin } from "@/backend/auth/guards";
import { createAndSendQuotation } from "@/database/repositories/studio.repository";

export async function POST(req: NextRequest) {
  const auth = await requireAdmin("quotations.write");
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = QuotationCreateSchema.safeParse(body);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", "Invalid quotation payload.", 400, parsed.error.flatten());
  }

  const created = await createAndSendQuotation({
    designRequestId: parsed.data.designRequestId,
    staffProfileId: auth.session.staffProfileId,
    staffUserId: auth.session.userId,
    discountAmount: parsed.data.discountAmount,
    estimatedDeliveryDays: parsed.data.estimatedDeliveryDays,
    validDays: parsed.data.validDays,
    termsSnapshot: parsed.data.termsSnapshot,
    items: parsed.data.items,
  });

  if (!created) return apiError("NOT_FOUND", "Design request not found.", 404);

  await recordAuditLog({
    actorUserId: auth.session.userId,
    actorRole: auth.session.roles[0],
    action: "QUOTATION_SENT",
    entityType: "QUOTATION",
    entityId: created.quotationId,
    after: created,
    ipAddress: getClientIp(req),
  });

  return apiOk(created, 201);
}
