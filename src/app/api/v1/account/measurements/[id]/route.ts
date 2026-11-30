import { NextRequest } from "next/server";
import { MeasurementUpsertSchema } from "@/shared/schemas/commerce";
import { apiError, apiOk, requireCustomer } from "@/backend/auth/guards";
import {
  confirmMeasurementByCustomer,
  getMeasurementDetailScoped,
  updateMeasurementProfile,
} from "@/database/repositories/measurements.repository";

export async function GET(_req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireCustomer();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const profileId = Number(id);
  if (!Number.isInteger(profileId) || profileId <= 0) {
    return apiError("INVALID_ID", "Invalid measurement profile ID.", 400);
  }

  const detail = await getMeasurementDetailScoped({
    measurementProfileId: profileId,
    customerProfileId: auth.session.customerProfileId,
  });
  if (!detail) return apiError("NOT_FOUND", "Measurement profile not found.", 404);

  return apiOk(detail);
}

export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireCustomer();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const profileId = Number(id);
  if (!Number.isInteger(profileId) || profileId <= 0) {
    return apiError("INVALID_ID", "Invalid measurement profile ID.", 400);
  }

  const body = await req.json().catch(() => null);
  const parsed = MeasurementUpsertSchema.safeParse(body);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", "Invalid measurement fields.", 400, parsed.error.flatten());
  }

  const updated = await updateMeasurementProfile({
    measurementProfileId: profileId,
    customerProfileId: auth.session.customerProfileId,
    changedByUserId: auth.session.userId,
    ...parsed.data,
  });

  if (!updated) return apiError("NOT_FOUND", "Measurement profile not found.", 404);
  return apiOk(updated);
}

export async function POST(_req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireCustomer();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const profileId = Number(id);
  if (!Number.isInteger(profileId) || profileId <= 0) {
    return apiError("INVALID_ID", "Invalid measurement profile ID.", 400);
  }

  const res = await confirmMeasurementByCustomer({
    measurementProfileId: profileId,
    customerProfileId: auth.session.customerProfileId,
    userId: auth.session.userId,
  });

  if (!res) return apiError("NOT_FOUND", "Measurement profile not found.", 404);
  return apiOk(res);
}
