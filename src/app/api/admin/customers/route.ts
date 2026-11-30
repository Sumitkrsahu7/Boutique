import { NextRequest } from "next/server";
import { getDbPool, sql } from "@/database/connection/pool";
import { apiOk, requireAdmin } from "@/backend/auth/guards";
import { escapeSqlLike } from "@/shared/utils/sql-like";

export async function GET(req: NextRequest) {
  const auth = await requireAdmin("customers.read");
  if (!auth.ok) return auth.response;

  const q = req.nextUrl.searchParams.get("q");
  const safeQ = q ? `%${escapeSqlLike(q.trim().slice(0, 80))}%` : null;
  const pool = await getDbPool();
  const res = await pool.request().input("Q", sql.NVarChar(180), safeQ).query(`
      SELECT TOP 60
        cp.CustomerProfileId, cp.FullName, cp.PreferredCommunication, cp.CreatedAtUtc,
        u.Email, u.MobileE164, u.EmailVerified, u.MobileVerified, u.Status,
        (SELECT COUNT(*) FROM dbo.Orders o WHERE o.CustomerProfileId = cp.CustomerProfileId) AS OrderCount,
        (SELECT COUNT(*) FROM dbo.MeasurementProfiles mp WHERE mp.CustomerProfileId = cp.CustomerProfileId AND mp.IsArchived = 0) AS MeasurementCount
      FROM dbo.CustomerProfiles cp
      INNER JOIN dbo.Users u ON u.UserId = cp.UserId
      WHERE @Q IS NULL OR cp.FullName LIKE @Q OR u.Email LIKE @Q OR u.MobileE164 LIKE @Q
      ORDER BY cp.CreatedAtUtc DESC
    `);

  return apiOk(res.recordset);
}
