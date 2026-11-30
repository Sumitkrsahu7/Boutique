import { NextRequest } from "next/server";
import { revalidateTag } from "next/cache";
import { z } from "zod";
import { getDbPool, sql } from "@/database/connection/pool";
import { apiError, apiOk, getClientIp, recordAuditLog, requireAdmin } from "@/backend/auth/guards";

const ServicePriceUpdateSchema = z.object({
  kind: z.literal("service_price"),
  serviceId: z.number().int().positive(),
  basePrice: z.number().nonnegative().nullable(),
});

const ReviewModerationSchema = z.object({
  kind: z.literal("review"),
  reviewId: z.number().int().positive(),
  moderationStatus: z.enum(["APPROVED", "HIDDEN", "PENDING"]),
});

const CouponCreateSchema = z
  .object({
    kind: z.literal("coupon"),
    code: z.string().min(3).max(40),
    discountType: z.enum(["PERCENT", "FLAT"]),
    discountValue: z.number().positive(),
    minOrderAmount: z.number().nonnegative().default(0),
    validDays: z.number().int().min(1).max(365).default(30),
  })
  .superRefine((d, ctx) => {
    if (d.discountType === "PERCENT" && d.discountValue > 100) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["discountValue"],
        message: "Percentage discount cannot exceed 100%.",
      });
    }
  });

export async function GET() {
  const auth = await requireAdmin("products.read");
  if (!auth.ok) return auth.response;

  const canManageCoupons = auth.session.permissions.has("coupons.manage");
  const canManageCms = auth.session.permissions.has("cms.manage");

  const pool = await getDbPool();
  const [services, coupons, reviews, pages] = await Promise.all([
    pool.request().query(`
      SELECT s.ServiceId, s.Slug, s.PricingMode, s.NameEn, sp.ServicePricingId, sp.BasePrice
      FROM dbo.Services s
      LEFT JOIN dbo.ServicePricing sp ON sp.ServiceId = s.ServiceId
      ORDER BY s.ServiceId ASC
    `),
    canManageCoupons
      ? pool.request().query("SELECT TOP 30 * FROM dbo.Coupons ORDER BY CouponId DESC")
      : Promise.resolve({ recordset: [] }),
    canManageCms
      ? pool.request().query(`
          SELECT TOP 30 r.ReviewId, cp.FullName, r.Rating, r.Title, r.ModerationStatus, r.CreatedAtUtc
          FROM dbo.Reviews r INNER JOIN dbo.CustomerProfiles cp ON cp.CustomerProfileId = r.CustomerProfileId
          ORDER BY r.CreatedAtUtc DESC
        `)
      : Promise.resolve({ recordset: [] }),
    canManageCms
      ? pool
          .request()
          .query(
            "SELECT ContentPageId, PageKey, TitleEn, TitleHi, IsPublished, UpdatedAtUtc FROM dbo.ContentPages ORDER BY PageKey ASC",
          )
      : Promise.resolve({ recordset: [] }),
  ]);

  return apiOk({
    services: services.recordset,
    coupons: coupons.recordset,
    reviews: reviews.recordset,
    contentPages: pages.recordset,
  });
}

export async function POST(req: NextRequest) {
  const preAuth = await requireAdmin();
  if (!preAuth.ok) return preAuth.response;

  const body = await req.json().catch(() => null);
  const kind = (body as { kind?: string } | null)?.kind;

  if (kind === "service_price") {
    const auth = await requireAdmin("products.write");
    if (!auth.ok) return auth.response;
    const parsed = ServicePriceUpdateSchema.safeParse(body);
    if (!parsed.success) return apiError("VALIDATION_ERROR", "Invalid service price payload.", 400);

    const pool = await getDbPool();
    const svcRes = await pool
      .request()
      .input("Id", sql.Int, parsed.data.serviceId)
      .query<{ PricingMode: string }>("SELECT PricingMode FROM dbo.Services WHERE ServiceId = @Id");
    const svc = svcRes.recordset[0];
    if (!svc) return apiError("NOT_FOUND", "Service not found.", 404);
    if (svc.PricingMode === "CUSTOM_QUOTATION" && parsed.data.basePrice !== null) {
      return apiError(
        "MISLEADING_PRICE_BLOCKED",
        "Custom quotation services cannot display a fixed numeric price.",
        400,
      );
    }

    await pool
      .request()
      .input("Id", sql.Int, parsed.data.serviceId)
      .input("Price", sql.Decimal(12, 2), parsed.data.basePrice)
      .query("UPDATE dbo.ServicePricing SET BasePrice = @Price WHERE ServiceId = @Id");
    revalidateTag("services", { expire: 0 });
    await recordAuditLog({
      actorUserId: auth.session.userId,
      actorRole: auth.session.roles[0],
      action: "SERVICE_PRICE_UPDATED",
      entityType: "SERVICE",
      entityId: parsed.data.serviceId,
      after: { basePrice: parsed.data.basePrice },
      ipAddress: getClientIp(req),
    });
    return apiOk({ updated: true });
  }

  if (kind === "review") {
    const auth = await requireAdmin("cms.manage");
    if (!auth.ok) return auth.response;
    const parsed = ReviewModerationSchema.safeParse(body);
    if (!parsed.success) return apiError("VALIDATION_ERROR", "Invalid review action.", 400);

    const pool = await getDbPool();
    const upd = await pool
      .request()
      .input("Id", sql.BigInt, parsed.data.reviewId)
      .input("Status", sql.VarChar(20), parsed.data.moderationStatus)
      .query("UPDATE dbo.Reviews SET ModerationStatus = @Status WHERE ReviewId = @Id");
    if ((upd.rowsAffected[0] ?? 0) === 0) {
      return apiError("NOT_FOUND", "Review not found.", 404);
    }
    revalidateTag("reviews", { expire: 0 });
    await recordAuditLog({
      actorUserId: auth.session.userId,
      actorRole: auth.session.roles[0],
      action: "REVIEW_MODERATED",
      entityType: "REVIEW",
      entityId: parsed.data.reviewId,
      after: { moderationStatus: parsed.data.moderationStatus },
      ipAddress: getClientIp(req),
    });
    return apiOk({ updated: true });
  }

  if (kind === "coupon") {
    const auth = await requireAdmin("coupons.manage");
    if (!auth.ok) return auth.response;
    const parsed = CouponCreateSchema.safeParse(body);
    if (!parsed.success) return apiError("VALIDATION_ERROR", "Invalid coupon fields.", 400);

    const pool = await getDbPool();
    const expires = new Date(Date.now() + parsed.data.validDays * 86400 * 1000);
    const normalizedCode = parsed.data.code.trim().toUpperCase();
    try {
      await pool
        .request()
        .input("Code", sql.VarChar(40), normalizedCode)
        .input("Type", sql.VarChar(15), parsed.data.discountType)
        .input("Val", sql.Decimal(12, 2), parsed.data.discountValue)
        .input("Min", sql.Decimal(12, 2), parsed.data.minOrderAmount)
        .input("Exp", sql.DateTime2(3), expires).query(`
          INSERT INTO dbo.Coupons (Code, DiscountType, DiscountValue, MinOrderAmount, StartsAtUtc, ExpiresAtUtc, IsActive)
          VALUES (@Code, @Type, @Val, @Min, SYSUTCDATETIME(), @Exp, 1)
        `);
    } catch {
      return apiError("COUPON_EXISTS", "A coupon with this code already exists.", 409);
    }
    await recordAuditLog({
      actorUserId: auth.session.userId,
      actorRole: auth.session.roles[0],
      action: "COUPON_CREATED",
      entityType: "COUPON",
      entityId: normalizedCode,
      after: {
        discountType: parsed.data.discountType,
        discountValue: parsed.data.discountValue,
        minOrderAmount: parsed.data.minOrderAmount,
      },
      ipAddress: getClientIp(req),
    });
    return apiOk({ created: true }, 201);
  }

  return apiError("INVALID_KIND", "Unsupported catalog operation.", 400);
}
