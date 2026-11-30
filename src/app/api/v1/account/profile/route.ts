import { NextRequest } from "next/server";
import { z } from "zod";
import { getDbPool, sql } from "@/database/connection/pool";
import { withTransaction } from "@/database/connection/tx";
import {
  apiError,
  apiOk,
  getClientIp,
  recordAuditLog,
  requireCustomer,
} from "@/backend/auth/guards";
import { revokeAllUserSessions } from "@/backend/auth/session";

const ProfilePatchSchema = z.object({
  fullName: z.string().min(2).max(150).optional(),
  preferredCommunication: z.enum(["WHATSAPP", "SMS", "EMAIL"]).optional(),
  preferredLocale: z.enum(["en", "hi"]).optional(),
  emailEnabled: z.boolean().optional(),
  smsEnabled: z.boolean().optional(),
  whatsAppEnabled: z.boolean().optional(),
});

export async function GET() {
  const auth = await requireCustomer();
  if (!auth.ok) return auth.response;

  const pool = await getDbPool();
  const res = await pool.request().input("UserId", sql.BigInt, auth.session.userId).query(`
      SELECT
        u.UserId, u.Email, u.EmailVerified, u.MobileE164, u.MobileVerified, u.PreferredLocale, u.ConsentAcceptedAtUtc,
        cp.FullName, cp.PreferredCommunication,
        np.EmailEnabled, np.SmsEnabled, np.WhatsAppEnabled, np.MarketingOptIn
      FROM dbo.Users u
      INNER JOIN dbo.CustomerProfiles cp ON cp.UserId = u.UserId
      LEFT JOIN dbo.NotificationPreferences np ON np.UserId = u.UserId
      WHERE u.UserId = @UserId
    `);
  return apiOk(res.recordset[0] ?? null);
}

export async function PATCH(req: NextRequest) {
  const auth = await requireCustomer();
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = ProfilePatchSchema.safeParse(body);
  if (!parsed.success) return apiError("VALIDATION_ERROR", "Invalid profile fields.", 400);

  const pool = await getDbPool();
  const d = parsed.data;
  if (d.fullName || d.preferredCommunication) {
    await pool
      .request()
      .input("Uid", sql.BigInt, auth.session.userId)
      .input("Name", sql.NVarChar(150), d.fullName ?? null)
      .input("Comm", sql.VarChar(20), d.preferredCommunication ?? null).query(`
        UPDATE dbo.CustomerProfiles
        SET FullName = COALESCE(@Name, FullName),
            PreferredCommunication = COALESCE(@Comm, PreferredCommunication),
            UpdatedAtUtc = SYSUTCDATETIME()
        WHERE UserId = @Uid
      `);
  }
  if (d.preferredLocale) {
    await pool
      .request()
      .input("Uid", sql.BigInt, auth.session.userId)
      .input("Locale", sql.VarChar(5), d.preferredLocale)
      .query(
        "UPDATE dbo.Users SET PreferredLocale = @Locale, UpdatedAtUtc = SYSUTCDATETIME() WHERE UserId = @Uid",
      );
  }
  if (
    d.emailEnabled !== undefined ||
    d.smsEnabled !== undefined ||
    d.whatsAppEnabled !== undefined
  ) {
    await pool
      .request()
      .input("Uid", sql.BigInt, auth.session.userId)
      .input("E", sql.Bit, d.emailEnabled === undefined ? null : d.emailEnabled ? 1 : 0)
      .input("S", sql.Bit, d.smsEnabled === undefined ? null : d.smsEnabled ? 1 : 0)
      .input("W", sql.Bit, d.whatsAppEnabled === undefined ? null : d.whatsAppEnabled ? 1 : 0)
      .query(`
        UPDATE dbo.NotificationPreferences
        SET EmailEnabled = COALESCE(@E, EmailEnabled),
            SmsEnabled = COALESCE(@S, SmsEnabled),
            WhatsAppEnabled = COALESCE(@W, WhatsAppEnabled)
        WHERE UserId = @Uid
      `);
  }

  await recordAuditLog({
    actorUserId: auth.session.userId,
    actorRole: "CUSTOMER",
    action: "CUSTOMER_UPDATED_PROFILE",
    entityType: "USER",
    entityId: auth.session.userId,
    after: {
      updatedName: Boolean(d.fullName),
      preferredCommunication: d.preferredCommunication ?? null,
      preferredLocale: d.preferredLocale ?? null,
    },
    ipAddress: getClientIp(req),
  });

  return apiOk({ updated: true });
}

/** DPDP Account Deactivation / Erasure Request (blocks deletion if open financial orders exist). */
export async function DELETE(req: NextRequest) {
  const auth = await requireCustomer();
  if (!auth.ok) return auth.response;

  const deactivated = await withTransaction(async (tx) => {
    const activeOrders = await new sql.Request(tx)
      .input("CustId", sql.BigInt, auth.session.customerProfileId)
      .query<{ Cnt: number }>(
        "SELECT COUNT(*) AS Cnt FROM dbo.Orders WITH (UPDLOCK, HOLDLOCK) WHERE CustomerProfileId = @CustId AND Status NOT IN ('COMPLETED', 'CANCELLED', 'REFUNDED')",
      );

    if ((activeOrders.recordset[0]?.Cnt ?? 0) > 0) {
      return false;
    }

    await new sql.Request(tx)
      .input("Uid", sql.BigInt, auth.session.userId)
      .query(
        "UPDATE dbo.Users SET Status = 'DEACTIVATED', UpdatedAtUtc = SYSUTCDATETIME() WHERE UserId = @Uid",
      );
    return true;
  });

  if (!deactivated) {
    return apiError(
      "ACTIVE_ORDERS_EXIST",
      "Account deletion cannot complete while active or pending orders exist. Contact studio concierge.",
      409,
    );
  }

  await revokeAllUserSessions(auth.session.userId);
  await recordAuditLog({
    actorUserId: auth.session.userId,
    actorRole: "CUSTOMER",
    action: "CUSTOMER_DEACTIVATED_ACCOUNT",
    entityType: "USER",
    entityId: auth.session.userId,
    ipAddress: getClientIp(req),
  });

  return apiOk({ deactivated: true });
}
