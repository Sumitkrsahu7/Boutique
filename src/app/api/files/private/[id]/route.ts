import { NextRequest, NextResponse } from "next/server";
import { getDbPool, sql } from "@/database/connection/pool";
import { getAdminSession, getCustomerSession } from "@/backend/auth/session";
import { getClientIp, isAdminMfaSatisfied, recordAuditLog } from "@/backend/auth/guards";
import { readPrivateAttachment } from "@/backend/integrations/storage";

function privateJsonError(code: string, status: number) {
  return NextResponse.json(
    { ok: false, error: { code } },
    {
      status,
      headers: {
        "Cache-Control": "private, no-store, max-age=0",
        "X-Content-Type-Options": "nosniff",
        "X-Robots-Tag": "noindex, nofollow",
      },
    },
  );
}

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const attachmentId = Number(id);
  if (!Number.isInteger(attachmentId) || attachmentId <= 0) {
    return privateJsonError("INVALID_ID", 400);
  }

  const customer = await getCustomerSession();
  const admin = await getAdminSession();
  if (!customer && !admin) {
    return privateJsonError("UNAUTHORIZED", 401);
  }

  try {
    const pool = await getDbPool();
    const res = await pool.request().input("AttId", sql.BigInt, attachmentId).query<{
      DesignAttachmentId: number;
      StorageKey: string;
      OriginalFileNameSanitized: string;
      MimeType: string;
      CustomerProfileId: number;
      ScanStatus: string;
    }>(`
      SELECT TOP 1
        da.DesignAttachmentId, da.StorageKey, da.OriginalFileNameSanitized, da.MimeType,
        dr.CustomerProfileId, da.ScanStatus
      FROM dbo.DesignAttachments da
      INNER JOIN dbo.DesignRequests dr ON dr.DesignRequestId = da.DesignRequestId
      WHERE da.DesignAttachmentId = @AttId
    `);

    const row = res.recordset[0];
    if (!row) {
      return privateJsonError("NOT_FOUND", 404);
    }

    if (row.ScanStatus !== "CLEAN") {
      return privateJsonError("FILE_NOT_CLEARED", 403);
    }

    const isOwner = Boolean(customer && customer.customerProfileId === row.CustomerProfileId);
    const isAuthorizedStaff = Boolean(
      admin && isAdminMfaSatisfied(admin) && admin.permissions.has("design_requests.read"),
    );
    if (!isOwner && !isAuthorizedStaff) {
      return privateJsonError("FORBIDDEN", 403);
    }

    const fileBuf = await readPrivateAttachment(row.StorageKey);

    if (isAuthorizedStaff && admin) {
      await recordAuditLog({
        actorUserId: admin.userId,
        actorRole: admin.roles[0] ?? "STAFF",
        action: "PRIVATE_ATTACHMENT_VIEWED",
        entityType: "DESIGN_ATTACHMENT",
        entityId: row.DesignAttachmentId,
        ipAddress: getClientIp(req),
      });
    }

    const disposition = row.MimeType === "application/pdf" ? "attachment" : "inline";
    const safeFileName = row.OriginalFileNameSanitized.replace(/["\r\n]/g, "_");

    return new NextResponse(new Uint8Array(fileBuf), {
      status: 200,
      headers: {
        "Content-Type": row.MimeType,
        "Content-Disposition": `${disposition}; filename="${safeFileName}"`,
        "Cache-Control": "private, no-store, max-age=0",
        "X-Content-Type-Options": "nosniff",
        "X-Robots-Tag": "noindex, nofollow",
        "Content-Security-Policy": "sandbox",
      },
    });
  } catch {
    return privateJsonError("FILE_UNAVAILABLE", 404);
  }
}
