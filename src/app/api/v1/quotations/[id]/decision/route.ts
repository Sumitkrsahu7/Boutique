import { NextRequest } from "next/server";
import { QuotationDecisionSchema } from "@/shared/schemas/commerce";
import {
  apiError,
  apiOk,
  getClientIp,
  recordAuditLog,
  requireCustomer,
} from "@/backend/auth/guards";
import { decideQuotationCustomer } from "@/database/repositories/studio.repository";

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireCustomer();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const quotationId = Number(id);
  if (!Number.isInteger(quotationId) || quotationId <= 0) {
    return apiError("INVALID_ID", "Invalid quotation ID.", 400);
  }

  const body = await req.json().catch(() => null);
  const parsed = QuotationDecisionSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(
      "VALIDATION_ERROR",
      "Invalid quotation decision payload.",
      400,
      parsed.error.flatten(),
    );
  }

  const ip = getClientIp(req);
  const result = await decideQuotationCustomer({
    quotationId,
    customerProfileId: auth.session.customerProfileId,
    customerUserId: auth.session.userId,
    decision: parsed.data.decision,
    customerRemarks: parsed.data.customerRemarks,
    acceptedAdvanceTerms: parsed.data.acceptedAdvanceTerms,
    ipAddress: ip,
  });

  if (!result.ok) {
    return apiError(result.code, result.message, 400);
  }

  await recordAuditLog({
    actorUserId: auth.session.userId,
    actorRole: "CUSTOMER",
    action: `QUOTATION_${parsed.data.decision}`,
    entityType: "QUOTATION",
    entityId: quotationId,
    after: result,
    ipAddress: ip,
  });

  return apiOk(result);
}
