import { NextRequest } from "next/server";
import { getDbPool, sql } from "@/database/connection/pool";
import { apiError, apiOk, requireCustomer } from "@/backend/auth/guards";

export async function GET() {
  const auth = await requireCustomer();
  if (!auth.ok) return auth.response;

  const pool = await getDbPool();
  const res = await pool.request().input("UserId", sql.BigInt, auth.session.userId).query(`
      SELECT TOP 30 NotificationId, Channel, TemplateCode, TitleEn, TitleHi, BodyEn, BodyHi, Status, ReadAtUtc, CreatedAtUtc
      FROM dbo.Notifications
      WHERE UserId = @UserId AND Channel = 'IN_APP'
      ORDER BY CreatedAtUtc DESC
    `);
  return apiOk(res.recordset);
}

export async function PATCH(req: NextRequest) {
  const auth = await requireCustomer();
  if (!auth.ok) return auth.response;

  const body = (await req.json().catch(() => null)) as { notificationId?: number } | null;
  let notificationId: number | null = null;
  if (body?.notificationId !== undefined && body?.notificationId !== null) {
    const parsedId = Number(body.notificationId);
    if (!Number.isInteger(parsedId) || parsedId <= 0) {
      return apiError("INVALID_ID", "Valid notificationId is required.", 400);
    }
    notificationId = parsedId;
  }
  const pool = await getDbPool();
  await pool
    .request()
    .input("UserId", sql.BigInt, auth.session.userId)
    .input("NId", sql.BigInt, notificationId).query(`
      UPDATE dbo.Notifications
      SET ReadAtUtc = SYSUTCDATETIME(), Status = 'READ'
      WHERE UserId = @UserId
        AND ReadAtUtc IS NULL
        AND (@NId IS NULL OR NotificationId = @NId)
    `);
  return apiOk({ markedRead: true });
}
