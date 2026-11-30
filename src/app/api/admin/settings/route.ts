import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiOk, getClientIp, recordAuditLog, requireAdmin } from "@/backend/auth/guards";
import { getCachedBusinessSettings } from "@/database/repositories/storefront.repository";
import { updateBusinessSettingsAdmin } from "@/database/repositories/admin.repository";

const SettingsSchema = z.object({
  brandNameEn: z.string().min(2).max(150),
  brandNameHi: z.string().min(2).max(150),
  addressEn: z.string().min(5).max(400),
  addressHi: z.string().min(5).max(400),
  phone: z.string().min(6).max(30),
  supportEmail: z.string().email().max(254),
  gstin: z.string().max(20).optional().nullable(),
  defaultAdvancePercent: z.number().min(1).max(100),
  readyMadeAdvancePercent: z.number().min(1).max(100),
  fabricAdvancePercent: z.number().min(1).max(100),
  gstMode: z.enum(["INCLUSIVE", "EXCLUSIVE"]),
  announcementBarEn: z.string().max(300).optional().nullable(),
  announcementBarHi: z.string().max(300).optional().nullable(),
});

export async function GET() {
  const auth = await requireAdmin("settings.manage");
  if (!auth.ok) return auth.response;

  const current = await getCachedBusinessSettings();
  return apiOk(current);
}

export async function PUT(req: NextRequest) {
  const auth = await requireAdmin("settings.manage");
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = SettingsSchema.safeParse(body);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", "Invalid business settings.", 400, parsed.error.flatten());
  }

  const before = await getCachedBusinessSettings();
  await updateBusinessSettingsAdmin(parsed.data);

  await recordAuditLog({
    actorUserId: auth.session.userId,
    actorRole: auth.session.roles[0],
    action: "BUSINESS_SETTINGS_UPDATED",
    entityType: "BUSINESS_SETTINGS",
    entityId: 1,
    before,
    after: parsed.data,
    ipAddress: getClientIp(req),
  });

  return apiOk({ updated: true });
}
