import { NextRequest } from "next/server";
import { z } from "zod";
import { getDbPool, sql } from "@/database/connection/pool";
import { apiError, apiOk, enforceSharedRateLimit, requireCustomer } from "@/backend/auth/guards";
import { listApprovedReviews } from "@/database/repositories/storefront.repository";

const ReviewCreateSchema = z.object({
  productId: z.number().int().positive().optional().nullable(),
  rating: z.number().int().min(1).max(5),
  title: z.string().min(3).max(150),
  body: z.string().min(10).max(1500),
});

export async function GET() {
  const reviews = await listApprovedReviews(20);
  return apiOk(reviews);
}

export async function POST(req: NextRequest) {
  const auth = await requireCustomer();
  if (!auth.ok) return auth.response;

  if (!(await enforceSharedRateLimit(`review:${auth.session.userId}`, 5, 3600))) {
    return apiError("RATE_LIMITED", "Too many review submissions. Please try again later.", 429);
  }

  const body = await req.json().catch(() => null);
  const parsed = ReviewCreateSchema.safeParse(body);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", "Invalid review submission.", 400, parsed.error.flatten());
  }

  const pool = await getDbPool();
  if (parsed.data.productId) {
    const prodRes = await pool
      .request()
      .input("ProdId", sql.BigInt, parsed.data.productId)
      .query<{ ProductId: number }>(
        "SELECT TOP 1 ProductId FROM dbo.Products WHERE ProductId = @ProdId AND Status = 'PUBLISHED'",
      );
    if (!prodRes.recordset[0]) {
      return apiError("NOT_FOUND", "Referenced product not found.", 404);
    }
  }

  const purchased = await pool
    .request()
    .input("CustId", sql.BigInt, auth.session.customerProfileId)
    .input("ProdId", sql.BigInt, parsed.data.productId ?? null).query<{ Cnt: number }>(`
      SELECT COUNT(*) AS Cnt
      FROM dbo.Orders o
      WHERE o.CustomerProfileId = @CustId
        AND o.Status IN ('PICKED_UP', 'COMPLETED')
        AND (
          @ProdId IS NULL
          OR EXISTS (
            SELECT 1
            FROM dbo.OrderItems oi
            INNER JOIN dbo.ProductVariants pv ON pv.ProductVariantId = oi.ProductVariantId
            WHERE oi.OrderId = o.OrderId AND pv.ProductId = @ProdId
          )
        )
    `);

  await pool
    .request()
    .input("CustId", sql.BigInt, auth.session.customerProfileId)
    .input("ProdId", sql.BigInt, parsed.data.productId ?? null)
    .input("Rating", sql.TinyInt, parsed.data.rating)
    .input("Title", sql.NVarChar(150), parsed.data.title)
    .input("Body", sql.NVarChar(1500), parsed.data.body)
    .input("Verified", sql.Bit, (purchased.recordset[0]?.Cnt ?? 0) > 0 ? 1 : 0).query(`
      INSERT INTO dbo.Reviews (CustomerProfileId, ProductId, Rating, Title, Body, ModerationStatus, VerifiedPurchase)
      VALUES (@CustId, @ProdId, @Rating, @Title, @Body, 'PENDING', @Verified)
    `);

  return apiOk({ submitted: true, status: "PENDING" }, 201);
}
