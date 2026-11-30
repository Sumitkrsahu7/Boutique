import { NextRequest } from "next/server";
import { revalidateTag } from "next/cache";
import { z } from "zod";
import { getDbPool, sql } from "@/database/connection/pool";
import { apiError, apiOk, getClientIp, recordAuditLog, requireAdmin } from "@/backend/auth/guards";

const UpsertContentPageSchema = z.object({
  pageKey: z
    .string()
    .regex(/^[a-z0-9-]+$/)
    .min(2)
    .max(80),
  titleEn: z.string().min(2).max(200),
  titleHi: z.string().min(2).max(200),
  bodyJsonEn: z.string().min(2),
  bodyJsonHi: z.string().min(2),
  seoTitleEn: z.string().max(160).nullable().optional(),
  seoTitleHi: z.string().max(160).nullable().optional(),
  seoDescriptionEn: z.string().max(320).nullable().optional(),
  seoDescriptionHi: z.string().max(320).nullable().optional(),
  isPublished: z.boolean().default(true),
});

export async function GET() {
  const auth = await requireAdmin("cms.manage");
  if (!auth.ok) return auth.response;

  const pool = await getDbPool();
  const res = await pool.request().query(`
    SELECT
      ContentPageId, PageKey, TitleEn, TitleHi, BodyJsonEn, BodyJsonHi,
      SeoTitleEn, SeoTitleHi, SeoDescriptionEn, SeoDescriptionHi,
      IsPublished, UpdatedAtUtc
    FROM dbo.ContentPages
    ORDER BY PageKey ASC
  `);

  return apiOk(res.recordset);
}

export async function PUT(req: NextRequest) {
  const auth = await requireAdmin("cms.manage");
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = UpsertContentPageSchema.safeParse(body);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", "Invalid CMS page payload.", 400, parsed.error.flatten());
  }

  const d = parsed.data;
  try {
    JSON.parse(d.bodyJsonEn);
    JSON.parse(d.bodyJsonHi);
  } catch {
    return apiError(
      "INVALID_JSON",
      "Both English and Hindi body fields must contain valid JSON.",
      400,
    );
  }

  const pool = await getDbPool();
  const res = await pool
    .request()
    .input("Key", sql.VarChar(80), d.pageKey)
    .input("TitleEn", sql.NVarChar(200), d.titleEn)
    .input("TitleHi", sql.NVarChar(200), d.titleHi)
    .input("JsonEn", sql.NVarChar(sql.MAX), d.bodyJsonEn)
    .input("JsonHi", sql.NVarChar(sql.MAX), d.bodyJsonHi)
    .input("SeoTitleEn", sql.NVarChar(160), d.seoTitleEn ?? null)
    .input("SeoTitleHi", sql.NVarChar(160), d.seoTitleHi ?? null)
    .input("SeoDescEn", sql.NVarChar(320), d.seoDescriptionEn ?? null)
    .input("SeoDescHi", sql.NVarChar(320), d.seoDescriptionHi ?? null)
    .input("Published", sql.Bit, d.isPublished ? 1 : 0)
    .input("StaffId", sql.BigInt, auth.session.staffProfileId).query<{ ActionType: string }>(`
      MERGE dbo.ContentPages AS target
      USING (SELECT @Key AS PageKey) AS src
      ON target.PageKey = src.PageKey
      WHEN MATCHED THEN
        UPDATE SET
          TitleEn = @TitleEn,
          TitleHi = @TitleHi,
          BodyJsonEn = @JsonEn,
          BodyJsonHi = @JsonHi,
          SeoTitleEn = @SeoTitleEn,
          SeoTitleHi = @SeoTitleHi,
          SeoDescriptionEn = @SeoDescEn,
          SeoDescriptionHi = @SeoDescHi,
          IsPublished = @Published,
          UpdatedByStaffId = @StaffId,
          UpdatedAtUtc = SYSUTCDATETIME()
      WHEN NOT MATCHED THEN
        INSERT (
          PageKey, TitleEn, TitleHi, BodyJsonEn, BodyJsonHi,
          SeoTitleEn, SeoTitleHi, SeoDescriptionEn, SeoDescriptionHi,
          IsPublished, UpdatedByStaffId
        )
        VALUES (
          @Key, @TitleEn, @TitleHi, @JsonEn, @JsonHi,
          @SeoTitleEn, @SeoTitleHi, @SeoDescEn, @SeoDescHi,
          @Published, @StaffId
        )
      OUTPUT $action AS ActionType;
    `);

  revalidateTag("content-pages", { expire: 0 });
  await recordAuditLog({
    actorUserId: auth.session.userId,
    actorRole: auth.session.roles[0],
    action: "CMS_PAGE_SAVED",
    entityType: "CONTENT_PAGE",
    entityId: d.pageKey,
    after: { isPublished: d.isPublished, mergeAction: res.recordset[0]?.ActionType ?? "UPDATED" },
    ipAddress: getClientIp(req),
  });

  return apiOk({ saved: true, pageKey: d.pageKey });
}
