import { NextRequest } from "next/server";
import { z } from "zod";
import { getDbPool, sql } from "@/database/connection/pool";
import { withTransaction } from "@/database/connection/tx";
import { apiError, apiOk, getClientIp, recordAuditLog, requireAdmin } from "@/backend/auth/guards";
import { queueNotification } from "@/backend/integrations/notifications";
import { listDesignRequestsAdmin } from "@/database/repositories/admin.repository";
import { getDesignRequestDetailScoped } from "@/database/repositories/studio.repository";

const DesignActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("COMMENT"),
    designRequestId: z.number().int().positive(),
    body: z.string().min(2).max(2000),
    isInternalNote: z.boolean().default(false),
  }),
  z.object({
    action: z.literal("UPDATE_STATUS"),
    designRequestId: z.number().int().positive(),
    status: z.enum([
      "UNDER_REVIEW",
      "QUESTIONS_ASKED",
      "PROPOSAL_SHARED",
      "QUOTED",
      "REVISION_REQUESTED",
      "APPROVED",
      "REJECTED",
      "CANCELLED",
    ]),
    note: z.string().max(500).nullable().optional(),
    assignedDesignerStaffId: z.number().int().positive().nullable().optional(),
  }),
]);

export async function GET(req: NextRequest) {
  const auth = await requireAdmin("design_requests.read");
  if (!auth.ok) return auth.response;

  const id = req.nextUrl.searchParams.get("id");
  if (id !== null) {
    const parsedId = Number(id);
    if (!Number.isInteger(parsedId) || parsedId <= 0) {
      return apiError("INVALID_ID", "Design request id must be a positive integer.", 400);
    }
    const detail = await getDesignRequestDetailScoped({ designRequestId: parsedId });
    return apiOk(detail);
  }

  const list = await listDesignRequestsAdmin();
  return apiOk(list);
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin("design_requests.respond");
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = DesignActionSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(
      "VALIDATION_ERROR",
      "Invalid design request action.",
      400,
      parsed.error.flatten(),
    );
  }

  const pool = await getDbPool();

  if (parsed.data.action === "COMMENT") {
    const d = parsed.data;
    const drRes = await pool.request().input("Id", sql.BigInt, d.designRequestId).query<{
      DesignRequestId: number;
      RequestCode: string;
      CustomerUserId: number;
    }>(`
        SELECT TOP 1 dr.DesignRequestId, dr.RequestCode, cp.UserId AS CustomerUserId
        FROM dbo.DesignRequests dr
        INNER JOIN dbo.CustomerProfiles cp ON cp.CustomerProfileId = dr.CustomerProfileId
        WHERE dr.DesignRequestId = @Id
      `);
    const dr = drRes.recordset[0];
    if (!dr) {
      return apiError("NOT_FOUND", "Design request not found.", 404);
    }

    const ins = await pool
      .request()
      .input("DrId", sql.BigInt, d.designRequestId)
      .input("Uid", sql.BigInt, auth.session.userId)
      .input("Body", sql.NVarChar(2000), d.body.trim())
      .input("Internal", sql.Bit, d.isInternalNote ? 1 : 0).query<{ DesignCommentId: number }>(`
        INSERT INTO dbo.DesignComments (DesignRequestId, AuthorUserId, Body, IsInternalNote)
        OUTPUT INSERTED.DesignCommentId
        VALUES (@DrId, @Uid, @Body, @Internal)
      `);

    if (!d.isInternalNote) {
      await queueNotification({
        userId: dr.CustomerUserId,
        templateCode: "DESIGN_COMMENT",
        titleEn: `Designer note on ${dr.RequestCode}`,
        titleHi: `${dr.RequestCode} पर डिज़ाइनर संदेश`,
        bodyEn: d.body.trim().slice(0, 500),
        channels: ["IN_APP"],
      });
    }

    await recordAuditLog({
      actorUserId: auth.session.userId,
      actorRole: auth.session.roles[0],
      action: d.isInternalNote ? "DESIGN_INTERNAL_NOTE_ADDED" : "DESIGN_CLIENT_REPLY_SENT",
      entityType: "DESIGN_REQUEST",
      entityId: d.designRequestId,
      after: {
        designCommentId: ins.recordset[0]!.DesignCommentId,
        isInternalNote: d.isInternalNote,
      },
      ipAddress: getClientIp(req),
    });

    return apiOk({ designCommentId: ins.recordset[0]!.DesignCommentId }, 201);
  }

  const d = parsed.data;
  const result = await withTransaction(async (tx) => {
    const curRes = await new sql.Request(tx).input("Id", sql.BigInt, d.designRequestId).query<{
      DesignRequestId: number;
      RequestCode: string;
      Status: string;
      AssignedDesignerStaffId: number | null;
      CustomerUserId: number;
    }>(`
      SELECT TOP 1 dr.DesignRequestId, dr.RequestCode, dr.Status, dr.AssignedDesignerStaffId, cp.UserId AS CustomerUserId
      FROM dbo.DesignRequests dr WITH (UPDLOCK, HOLDLOCK)
      INNER JOIN dbo.CustomerProfiles cp ON cp.CustomerProfileId = dr.CustomerProfileId
      WHERE dr.DesignRequestId = @Id
    `);
    const cur = curRes.recordset[0];
    if (!cur)
      return {
        ok: false as const,
        code: "NOT_FOUND",
        status: 404,
        message: "Design request not found.",
      };

    if (["CONVERTED_TO_ORDER", "CANCELLED", "REJECTED"].includes(cur.Status)) {
      return {
        ok: false as const,
        code: "INVALID_STATE_TRANSITION",
        status: 409,
        message: `Cannot change status once design request is ${cur.Status}.`,
      };
    }

    await new sql.Request(tx)
      .input("Id", sql.BigInt, d.designRequestId)
      .input("Status", sql.VarChar(35), d.status)
      .input(
        "DesignerId",
        sql.BigInt,
        d.assignedDesignerStaffId !== undefined
          ? d.assignedDesignerStaffId
          : (cur.AssignedDesignerStaffId ?? auth.session.staffProfileId),
      ).query(`
        UPDATE dbo.DesignRequests
        SET Status = @Status,
            AssignedDesignerStaffId = @DesignerId,
            UpdatedAtUtc = SYSUTCDATETIME()
        WHERE DesignRequestId = @Id
      `);

    await new sql.Request(tx)
      .input("Id", sql.BigInt, d.designRequestId)
      .input("From", sql.VarChar(35), cur.Status)
      .input("To", sql.VarChar(35), d.status)
      .input("Uid", sql.BigInt, auth.session.userId)
      .input("Note", sql.NVarChar(500), d.note?.trim() || null).query(`
        INSERT INTO dbo.DesignRequestHistory (DesignRequestId, FromStatus, ToStatus, ActorUserId, Note)
        VALUES (@Id, @From, @To, @Uid, @Note)
      `);

    return {
      ok: true as const,
      requestCode: cur.RequestCode,
      fromStatus: cur.Status,
      customerUserId: cur.CustomerUserId,
    };
  }, "SERIALIZABLE");

  if (!result.ok) {
    return apiError(result.code, result.message, result.status);
  }

  await queueNotification({
    userId: result.customerUserId,
    templateCode: "DESIGN_STATUS_UPDATED",
    titleEn: `Design request ${result.requestCode} updated`,
    titleHi: `डिज़ाइन अनुरोध ${result.requestCode} की स्थिति बदली गई`,
    bodyEn: `Status updated from ${result.fromStatus} to ${d.status}.`,
    channels: ["IN_APP"],
  });

  await recordAuditLog({
    actorUserId: auth.session.userId,
    actorRole: auth.session.roles[0],
    action: "DESIGN_REQUEST_STATUS_UPDATED",
    entityType: "DESIGN_REQUEST",
    entityId: d.designRequestId,
    before: { status: result.fromStatus },
    after: { status: d.status },
    ipAddress: getClientIp(req),
  });

  return apiOk({ updated: true, status: d.status });
}
