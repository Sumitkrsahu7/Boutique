import { NextRequest } from "next/server";
import { getDbPool, sql } from "@/database/connection/pool";
import { withTransaction } from "@/database/connection/tx";
import { apiError, apiOk, requireCustomer } from "@/backend/auth/guards";

export async function GET() {
  const auth = await requireCustomer();
  if (!auth.ok) return auth.response;

  const pool = await getDbPool();
  const res = await pool.request().input("CustId", sql.BigInt, auth.session.customerProfileId)
    .query(`
      SELECT p.ProductId, p.Slug, p.NameEn, p.NameHi, p.StartingPrice, img.CardUrl
      FROM dbo.Wishlists w
      INNER JOIN dbo.WishlistItems wi ON wi.WishlistId = w.WishlistId
      INNER JOIN dbo.Products p ON p.ProductId = wi.ProductId
      OUTER APPLY (
        SELECT TOP 1 CardUrl FROM dbo.ProductImages pi WHERE pi.ProductId = p.ProductId ORDER BY pi.IsPrimary DESC, pi.DisplayOrder ASC
      ) img
      WHERE w.CustomerProfileId = @CustId AND p.Status = 'PUBLISHED'
      ORDER BY wi.AddedAtUtc DESC
    `);
  return apiOk(res.recordset);
}

export async function POST(req: NextRequest) {
  const auth = await requireCustomer();
  if (!auth.ok) return auth.response;

  const body = (await req.json().catch(() => null)) as { productId?: number } | null;
  const productId = Number(body?.productId);
  if (!Number.isInteger(productId) || productId <= 0) {
    return apiError("INVALID_PRODUCT", "Valid productId required.", 400);
  }

  const pool = await getDbPool();
  const prodRes = await pool
    .request()
    .input("PId", sql.BigInt, productId)
    .query<{ ProductId: number }>(
      "SELECT TOP 1 ProductId FROM dbo.Products WHERE ProductId = @PId AND Status = 'PUBLISHED'",
    );
  if (!prodRes.recordset[0]) {
    return apiError("NOT_FOUND", "Product not found.", 404);
  }

  const saved = await withTransaction(async (tx) => {
    const wRes = await new sql.Request(tx).input(
      "CustId",
      sql.BigInt,
      auth.session.customerProfileId,
    ).query<{ WishlistId: number }>(`
        IF NOT EXISTS (SELECT 1 FROM dbo.Wishlists WITH (UPDLOCK, HOLDLOCK) WHERE CustomerProfileId = @CustId)
          INSERT INTO dbo.Wishlists (CustomerProfileId) VALUES (@CustId);
        SELECT WishlistId FROM dbo.Wishlists WHERE CustomerProfileId = @CustId;
      `);
    const wishlistId = wRes.recordset[0]!.WishlistId;

    const exists = await new sql.Request(tx)
      .input("WId", sql.BigInt, wishlistId)
      .input("PId", sql.BigInt, productId)
      .query<{ WishlistItemId: number }>(
        "SELECT WishlistItemId FROM dbo.WishlistItems WITH (UPDLOCK, HOLDLOCK) WHERE WishlistId = @WId AND ProductId = @PId",
      );

    if (exists.recordset[0]) {
      await new sql.Request(tx)
        .input("Id", sql.BigInt, exists.recordset[0].WishlistItemId)
        .query("DELETE FROM dbo.WishlistItems WHERE WishlistItemId = @Id");
      return false;
    }

    await new sql.Request(tx)
      .input("WId", sql.BigInt, wishlistId)
      .input("PId", sql.BigInt, productId)
      .query("INSERT INTO dbo.WishlistItems (WishlistId, ProductId) VALUES (@WId, @PId)");
    return true;
  });

  return apiOk({ saved });
}
