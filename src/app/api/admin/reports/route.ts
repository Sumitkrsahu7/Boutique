import { NextRequest } from "next/server";
import { getDbPool, sql } from "@/database/connection/pool";
import { apiError, apiOk, requireAdmin } from "@/backend/auth/guards";
import { isValidIsoDate } from "@/shared/utils/date-ist";

export async function GET(req: NextRequest) {
  const auth = await requireAdmin("reports.read");
  if (!auth.ok) return auth.response;

  const fromDate = req.nextUrl.searchParams.get("fromDate");
  const toDate = req.nextUrl.searchParams.get("toDate");

  if ((fromDate && !isValidIsoDate(fromDate)) || (toDate && !isValidIsoDate(toDate))) {
    return apiError("INVALID_DATE", "Date filter must use YYYY-MM-DD calendar format.", 400);
  }
  if (fromDate && toDate && fromDate > toDate) {
    return apiError("INVALID_DATE_RANGE", "fromDate must be on or before toDate.", 400);
  }

  const pool = await getDbPool();
  const [byChannel, byStatus, taxSummary] = await Promise.all([
    pool
      .request()
      .input("From", sql.Date, fromDate || null)
      .input("To", sql.Date, toDate || null).query(`
        SELECT OrderChannel, COUNT(*) AS OrderCount, COALESCE(SUM(TotalAmount), 0) AS GrossTotal, COALESCE(SUM(PaidAmount), 0) AS CollectedAmount
        FROM dbo.Orders
        WHERE (@From IS NULL OR CAST(CreatedAtUtc AS DATE) >= @From)
          AND (@To IS NULL OR CAST(CreatedAtUtc AS DATE) <= @To)
        GROUP BY OrderChannel
      `),
    pool.request().query(`
      SELECT Status, COUNT(*) AS OrderCount, COALESCE(SUM(RemainingBalance), 0) AS PendingBalance
      FROM dbo.Orders
      GROUP BY Status
    `),
    pool
      .request()
      .input("From", sql.Date, fromDate || null)
      .input("To", sql.Date, toDate || null).query(`
        SELECT COALESCE(SUM(TaxAmount), 0) AS TotalGstRecorded, COALESCE(SUM(DiscountAmount), 0) AS TotalDiscounts
        FROM dbo.Orders
        WHERE Status NOT IN ('CANCELLED', 'REFUNDED')
          AND (@From IS NULL OR CAST(CreatedAtUtc AS DATE) >= @From)
          AND (@To IS NULL OR CAST(CreatedAtUtc AS DATE) <= @To)
      `),
  ]);

  return apiOk({
    byChannel: byChannel.recordset,
    byStatus: byStatus.recordset,
    taxSummary: taxSummary.recordset[0] ?? null,
  });
}
