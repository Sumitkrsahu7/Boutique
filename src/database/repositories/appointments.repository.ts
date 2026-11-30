import crypto from "node:crypto";
import { getDbPool, sql } from "@/database/connection/pool";
import { withTransaction } from "@/database/connection/tx";

export async function listOpenAppointmentSlots(params: {
  mode?: "IN_STORE" | "VIDEO";
  fromDate?: string;
  toDate?: string;
}) {
  const pool = await getDbPool();
  const res = await pool
    .request()
    .input("Mode", sql.VarChar(15), params.mode ?? null)
    .input("FromDate", sql.Date, params.fromDate ?? null)
    .input("ToDate", sql.Date, params.toDate ?? null).query<{
    AvailabilitySlotId: number;
    SlotDate: Date;
    StartTime: string;
    EndTime: string;
    ConsultationMode: "IN_STORE" | "VIDEO";
    RemainingCapacity: number;
    StaffName: string | null;
  }>(`
      SELECT
        s.AvailabilitySlotId,
        s.SlotDate,
        CONVERT(VARCHAR(5), s.StartTime, 108) AS StartTime,
        CONVERT(VARCHAR(5), s.EndTime, 108) AS EndTime,
        s.ConsultationMode,
        (s.MaxCapacity - s.BookedCount) AS RemainingCapacity,
        sp.FullName AS StaffName
      FROM dbo.AvailabilitySlots s
      LEFT JOIN dbo.StaffProfiles sp ON sp.StaffProfileId = s.StaffProfileId
      WHERE s.IsBlocked = 0
        AND s.BookedCount < s.MaxCapacity
        AND (
          s.SlotDate > CAST(SWITCHOFFSET(TODATETIMEOFFSET(SYSUTCDATETIME(), '+00:00'), '+05:30') AS DATE)
          OR (
            s.SlotDate = CAST(SWITCHOFFSET(TODATETIMEOFFSET(SYSUTCDATETIME(), '+00:00'), '+05:30') AS DATE)
            AND s.StartTime > CAST(SWITCHOFFSET(TODATETIMEOFFSET(SYSUTCDATETIME(), '+00:00'), '+05:30') AS TIME(0))
          )
        )
        AND (@FromDate IS NULL OR s.SlotDate >= @FromDate)
        AND (@ToDate IS NULL OR s.SlotDate <= @ToDate)
        AND (@Mode IS NULL OR s.ConsultationMode = @Mode)
        AND NOT EXISTS (SELECT 1 FROM dbo.Holidays h WHERE h.HolidayDate = s.SlotDate AND h.IsFullDayClosed = 1)
      ORDER BY s.SlotDate ASC, s.StartTime ASC
    `);

  return res.recordset.map((r) => ({
    availabilitySlotId: r.AvailabilitySlotId,
    slotDate: r.SlotDate.toISOString().slice(0, 10),
    startTime: r.StartTime,
    endTime: r.EndTime,
    consultationMode: r.ConsultationMode,
    remainingCapacity: r.RemainingCapacity,
    staffName: r.StaffName,
  }));
}

export async function bookAppointmentAtomic(params: {
  customerProfileId: number;
  availabilitySlotId: number;
  consultationMode: "IN_STORE" | "VIDEO";
  serviceId?: number | null;
  customerNotes?: string | null;
}) {
  const code = `APT-${new Date().getUTCFullYear()}-${crypto.randomInt(100000, 999999)}`;

  return withTransaction(async (tx) => {
    const res = await new sql.Request(tx)
      .input("AppointmentCode", sql.VarChar(30), code)
      .input("CustomerProfileId", sql.BigInt, params.customerProfileId)
      .input("AvailabilitySlotId", sql.BigInt, params.availabilitySlotId)
      .input("ServiceId", sql.Int, params.serviceId ?? null)
      .input("ConsultationMode", sql.VarChar(15), params.consultationMode)
      .input("CustomerNotes", sql.NVarChar(1000), params.customerNotes ?? null)
      .execute("dbo.sp_BookAppointmentSlot");

    return res.recordset[0] as {
      AppointmentId: number;
      AppointmentCode: string;
      AppointmentDate: Date;
      StartTime: Date;
      EndTime: Date;
    };
  }, "SERIALIZABLE");
}

export async function listCustomerAppointments(customerProfileId: number) {
  const pool = await getDbPool();
  const res = await pool.request().input("CustomerProfileId", sql.BigInt, customerProfileId).query(`
      SELECT
        a.AppointmentId, a.AppointmentCode, a.ConsultationMode,
        CONVERT(VARCHAR(10), a.AppointmentDate, 23) AS AppointmentDate,
        CONVERT(VARCHAR(5), a.StartTime, 108) AS StartTime,
        CONVERT(VARCHAR(5), a.EndTime, 108) AS EndTime,
        a.Status, a.VideoProvider, a.MeetingJoinUrl, a.CustomerNotes,
        sp.FullName AS AssignedStaffName,
        svc.NameEn AS ServiceNameEn, svc.NameHi AS ServiceNameHi
      FROM dbo.Appointments a
      LEFT JOIN dbo.StaffProfiles sp ON sp.StaffProfileId = a.AssignedStaffId
      LEFT JOIN dbo.Services svc ON svc.ServiceId = a.ServiceId
      WHERE a.CustomerProfileId = @CustomerProfileId
      ORDER BY a.AppointmentDate DESC, a.StartTime DESC
    `);

  return res.recordset;
}

export async function cancelCustomerAppointment(params: {
  appointmentId: number;
  customerProfileId: number;
}) {
  return withTransaction(async (tx) => {
    const check = await new sql.Request(tx)
      .input("AppointmentId", sql.BigInt, params.appointmentId)
      .input("CustomerProfileId", sql.BigInt, params.customerProfileId)
      .query<{ AppointmentId: number }>(
        "SELECT AppointmentId FROM dbo.Appointments WHERE AppointmentId = @AppointmentId AND CustomerProfileId = @CustomerProfileId",
      );
    if (!check.recordset[0]) return false;

    await new sql.Request(tx)
      .input("AppointmentId", sql.BigInt, params.appointmentId)
      .input("StaffNotes", sql.NVarChar(1000), "Cancelled by customer")
      .execute("dbo.sp_CancelAppointmentSlot");

    return true;
  }, "SERIALIZABLE");
}
