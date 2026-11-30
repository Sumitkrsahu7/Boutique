import { NextRequest } from "next/server";
import { z } from "zod";
import { getDbPool, sql } from "@/database/connection/pool";
import { withTransaction } from "@/database/connection/tx";
import { apiError, apiOk, getClientIp, recordAuditLog, requireAdmin } from "@/backend/auth/guards";
import { listAppointmentsAdmin } from "@/database/repositories/admin.repository";
import { isValidIsoDate } from "@/shared/utils/date-ist";
import { isSafeHttpUrl } from "@/shared/utils/urls";

const UpdateAppointmentSchema = z.object({
  appointmentId: z.number().int().positive(),
  status: z.enum(["PENDING", "CONFIRMED", "RESCHEDULED", "COMPLETED", "CANCELLED", "NO_SHOW"]),
  meetingJoinUrl: z
    .union([
      z.literal(""),
      z.string().max(500).refine(isSafeHttpUrl, "Meeting link must use http:// or https://"),
    ])
    .optional()
    .nullable(),
  staffNotes: z.string().max(1000).optional().nullable(),
});

const CreateSlotSchema = z
  .object({
    slotDate: z.string().refine(isValidIsoDate, "Invalid calendar date (YYYY-MM-DD)."),
    startTime: z.string().regex(/^\d{2}:\d{2}$/),
    endTime: z.string().regex(/^\d{2}:\d{2}$/),
    consultationMode: z.enum(["IN_STORE", "VIDEO"]),
    maxCapacity: z.number().int().min(1).max(20).default(1),
  })
  .superRefine((d, ctx) => {
    if (d.endTime <= d.startTime) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["endTime"],
        message: "End time must be after start time.",
      });
    }
  });

export async function GET() {
  const auth = await requireAdmin("appointments.read");
  if (!auth.ok) return auth.response;

  const list = await listAppointmentsAdmin();
  return apiOk(list);
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdmin("appointments.manage");
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = UpdateAppointmentSchema.safeParse(body);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", "Invalid appointment update.", 400, parsed.error.flatten());
  }

  const d = parsed.data;
  const hasMeetingField = d.meetingJoinUrl !== undefined;
  const normalizedMeetingUrl =
    typeof d.meetingJoinUrl === "string" && d.meetingJoinUrl.trim().length > 0
      ? d.meetingJoinUrl.trim()
      : null;

  const outcome = await withTransaction(async (tx) => {
    const curRes = await new sql.Request(tx).input("Id", sql.BigInt, d.appointmentId).query<{
      AppointmentId: number;
      AvailabilitySlotId: number;
      Status: string;
    }>(`
      SELECT TOP 1 AppointmentId, AvailabilitySlotId, Status
      FROM dbo.Appointments WITH (UPDLOCK, HOLDLOCK)
      WHERE AppointmentId = @Id
    `);
    const cur = curRes.recordset[0];
    if (!cur) {
      return {
        ok: false as const,
        code: "NOT_FOUND",
        status: 404,
        message: "Appointment not found.",
      };
    }

    const activeStatuses = new Set(["PENDING", "CONFIRMED", "RESCHEDULED"]);
    const wasActive = activeStatuses.has(cur.Status);
    const willBeActive = activeStatuses.has(d.status);

    if (wasActive && !willBeActive && (d.status === "CANCELLED" || d.status === "NO_SHOW")) {
      // Release slot capacity atomically when cancelling via admin (AUD-015)
      if (d.status === "CANCELLED") {
        await new sql.Request(tx)
          .input("AppointmentId", sql.BigInt, d.appointmentId)
          .input("StaffNotes", sql.NVarChar(1000), d.staffNotes ?? null)
          .execute("dbo.sp_CancelAppointmentSlot");
      } else {
        await new sql.Request(tx)
          .input("SlotId", sql.BigInt, cur.AvailabilitySlotId)
          .query(
            "UPDATE dbo.AvailabilitySlots SET BookedCount = CASE WHEN BookedCount > 0 THEN BookedCount - 1 ELSE 0 END WHERE AvailabilitySlotId = @SlotId",
          );
      }
    } else if (!wasActive && willBeActive) {
      const slotRes = await new sql.Request(tx)
        .input("SlotId", sql.BigInt, cur.AvailabilitySlotId)
        .query<{ BookedCount: number; MaxCapacity: number; IsBlocked: boolean }>(
          "SELECT BookedCount, MaxCapacity, IsBlocked FROM dbo.AvailabilitySlots WITH (UPDLOCK, HOLDLOCK) WHERE AvailabilitySlotId = @SlotId",
        );
      const slot = slotRes.recordset[0];
      if (!slot || slot.IsBlocked || slot.BookedCount >= slot.MaxCapacity) {
        return {
          ok: false as const,
          code: "SLOT_UNAVAILABLE",
          status: 409,
          message: "Cannot reactivate appointment because the slot is full or blocked.",
        };
      }
      await new sql.Request(tx)
        .input("SlotId", sql.BigInt, cur.AvailabilitySlotId)
        .query(
          "UPDATE dbo.AvailabilitySlots SET BookedCount = BookedCount + 1 WHERE AvailabilitySlotId = @SlotId",
        );
    }

    await new sql.Request(tx)
      .input("Id", sql.BigInt, d.appointmentId)
      .input("Status", sql.VarChar(25), d.status)
      .input("ClearMeeting", sql.Bit, hasMeetingField ? 1 : 0)
      .input("MeetingUrl", sql.NVarChar(500), normalizedMeetingUrl)
      .input("Notes", sql.NVarChar(1000), d.staffNotes ?? null).query(`
        UPDATE dbo.Appointments
        SET Status = @Status,
            MeetingJoinUrl = CASE WHEN @ClearMeeting = 1 THEN @MeetingUrl ELSE MeetingJoinUrl END,
            StaffNotes = COALESCE(@Notes, StaffNotes),
            UpdatedAtUtc = SYSUTCDATETIME()
        WHERE AppointmentId = @Id
      `);

    return { ok: true as const, beforeStatus: cur.Status };
  }, "SERIALIZABLE");

  if (!outcome.ok) {
    return apiError(outcome.code, outcome.message, outcome.status);
  }

  await recordAuditLog({
    actorUserId: auth.session.userId,
    actorRole: auth.session.roles[0],
    action: "APPOINTMENT_UPDATED",
    entityType: "APPOINTMENT",
    entityId: d.appointmentId,
    before: { status: outcome.beforeStatus },
    after: { status: d.status, hasMeetingUrl: Boolean(normalizedMeetingUrl) },
    ipAddress: getClientIp(req),
  });

  return apiOk({ updated: true });
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin("appointments.manage");
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = CreateSlotSchema.safeParse(body);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", "Invalid slot payload.", 400, parsed.error.flatten());
  }

  const pool = await getDbPool();
  try {
    const res = await pool
      .request()
      .input("Date", sql.Date, parsed.data.slotDate)
      .input("Start", sql.VarChar(8), `${parsed.data.startTime}:00`)
      .input("End", sql.VarChar(8), `${parsed.data.endTime}:00`)
      .input("Mode", sql.VarChar(15), parsed.data.consultationMode)
      .input("Cap", sql.Int, parsed.data.maxCapacity).query<{ AvailabilitySlotId: number }>(`
        INSERT INTO dbo.AvailabilitySlots (SlotDate, StartTime, EndTime, ConsultationMode, MaxCapacity)
        OUTPUT INSERTED.AvailabilitySlotId
        VALUES (@Date, CAST(@Start AS TIME(0)), CAST(@End AS TIME(0)), @Mode, @Cap)
      `);

    const slotId = res.recordset[0]!.AvailabilitySlotId;
    await recordAuditLog({
      actorUserId: auth.session.userId,
      actorRole: auth.session.roles[0],
      action: "APPOINTMENT_SLOT_CREATED",
      entityType: "AVAILABILITY_SLOT",
      entityId: slotId,
      after: parsed.data,
      ipAddress: getClientIp(req),
    });

    return apiOk({ availabilitySlotId: slotId }, 201);
  } catch {
    return apiError(
      "SLOT_CONFLICT",
      "An appointment slot already exists for this date, time, and mode.",
      409,
    );
  }
}
