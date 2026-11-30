import { NextRequest } from "next/server";
import { DesignCommentSchema } from "@/shared/schemas/commerce";
import { apiError, apiOk, requireCustomer } from "@/backend/auth/guards";
import { getDbPool, sql } from "@/database/connection/pool";
import { getDesignRequestDetailScoped } from "@/database/repositories/studio.repository";

export async function GET(_req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireCustomer();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const designRequestId = Number(id);
  if (!Number.isInteger(designRequestId) || designRequestId <= 0) {
    return apiError("INVALID_ID", "Invalid design request ID.", 400);
  }

  const detail = await getDesignRequestDetailScoped({
    designRequestId,
    customerProfileId: auth.session.customerProfileId,
  });
  if (!detail) {
    return apiError("NOT_FOUND", "Design request not found.", 404);
  }

  return apiOk(detail);
}

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireCustomer();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const designRequestId = Number(id);
  if (!Number.isInteger(designRequestId) || designRequestId <= 0) {
    return apiError("INVALID_ID", "Invalid design request ID.", 400);
  }

  const detail = await getDesignRequestDetailScoped({
    designRequestId,
    customerProfileId: auth.session.customerProfileId,
  });
  if (!detail) {
    return apiError("NOT_FOUND", "Design request not found.", 404);
  }

  const body = await req.json().catch(() => null);
  const parsed = DesignCommentSchema.safeParse(body);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", "Comment text is required.", 400);
  }

  const pool = await getDbPool();
  await pool
    .request()
    .input("DrId", sql.BigInt, designRequestId)
    .input("UserId", sql.BigInt, auth.session.userId)
    .input("Body", sql.NVarChar(2000), parsed.data.body).query(`
      INSERT INTO dbo.DesignComments (DesignRequestId, AuthorUserId, Body, IsInternalNote)
      VALUES (@DrId, @UserId, @Body, 0)
    `);

  return apiOk({ posted: true }, 201);
}
