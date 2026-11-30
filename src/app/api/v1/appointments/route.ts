import { NextRequest } from "next/server";
import { AppointmentBookSchema } from "@/shared/schemas/commerce";
import { apiError, apiOk, enforceSharedRateLimit, requireCustomer } from "@/backend/auth/guards";
import { getDbPool, sql } from "@/database/connection/pool";
import { AppDatabaseError } from "@/database/connection/tx";
import { isValidIsoDate } from "@/shared/utils/date-ist";
import {
  bookAppointmentAtomic,
  cancelCustomerAppointment,
  listCustomerAppointments,
  listOpenAppointmentSlots,
} from "@/database/repositories/appointments.repository";

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  if (sp.get("scope") === "slots") {
    const mode =
      sp.get("mode") === "VIDEO" ? "VIDEO" : sp.get("mode") === "IN_STORE" ? "IN_STORE" : undefined;
    const fromDate = sp.get("fromDate") ?? undefined;
    const toDate = sp.get("toDate") ?? undefined;
    if ((fromDate && !isValidIsoDate(fromDate)) || (toDate && !isValidIsoDate(toDate))) {
      return apiError("INVALID_DATE", "Date filter must use YYYY-MM-DD calendar format.", 400);
    }
    const slots = await listOpenAppointmentSlots({
      mode,
      fromDate,
      toDate,
    });
    return apiOk(slots);
  }

  const auth = await requireCustomer();
  if (!auth.ok) return auth.response;

  const list = await listCustomerAppointments(auth.session.customerProfileId);
  return apiOk(list);
}

export async function POST(req: NextRequest) {
  const auth = await requireCustomer();
  if (!auth.ok) return auth.response;

  if (!(await enforceSharedRateLimit(`appt:${auth.session.userId}`, 15, 300))) {
    return apiError("RATE_LIMITED", "Too many booking requests. Please wait a moment.", 429);
  }

  const body = await req.json().catch(() => null);
  const parsed = AppointmentBookSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(
      "VALIDATION_ERROR",
      "Invalid appointment payload.",
      400,
      parsed.error.flatten(),
    );
  }

  if (parsed.data.serviceId) {
    const pool = await getDbPool();
    const svcRes = await pool
      .request()
      .input("ServiceId", sql.BigInt, parsed.data.serviceId)
      .query<{ ServiceId: number }>(
        "SELECT TOP 1 ServiceId FROM dbo.Services WHERE ServiceId = @ServiceId AND IsActive = 1",
      );
    if (!svcRes.recordset[0]) {
      return apiError("INVALID_SERVICE", "Selected studio service is not active.", 400);
    }
  }

  try {
    const booked = await bookAppointmentAtomic({
      customerProfileId: auth.session.customerProfileId,
      availabilitySlotId: parsed.data.availabilitySlotId,
      consultationMode: parsed.data.consultationMode,
      serviceId: parsed.data.serviceId,
      customerNotes: parsed.data.customerNotes,
    });
    return apiOk(booked, 201);
  } catch (err) {
    if (
      err instanceof AppDatabaseError &&
      (err.code === "SLOT_UNAVAILABLE" || err.code === "CONFLICT")
    ) {
      return apiError(
        "SLOT_UNAVAILABLE",
        "This time slot was just reserved. Please select another slot.",
        409,
      );
    }
    return apiError("BOOKING_FAILED", "Could not complete appointment booking.", 400);
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireCustomer();
  if (!auth.ok) return auth.response;

  const id = Number(req.nextUrl.searchParams.get("appointmentId"));
  if (!Number.isInteger(id) || id <= 0) {
    return apiError("INVALID_ID", "Valid appointmentId required.", 400);
  }

  const cancelled = await cancelCustomerAppointment({
    appointmentId: id,
    customerProfileId: auth.session.customerProfileId,
  });
  if (!cancelled) {
    return apiError("NOT_FOUND", "Appointment not found.", 404);
  }
  return apiOk({ cancelled: true });
}
