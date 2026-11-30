import { NextRequest } from "next/server";
import { MeasurementUpsertSchema } from "@/shared/schemas/commerce";
import { apiError, apiOk, requireCustomer } from "@/backend/auth/guards";
import {
  createMeasurementProfile,
  listCustomerMeasurements,
} from "@/database/repositories/measurements.repository";

export async function GET() {
  const auth = await requireCustomer();
  if (!auth.ok) return auth.response;

  const list = await listCustomerMeasurements(auth.session.customerProfileId);
  return apiOk(list);
}

export async function POST(req: NextRequest) {
  const auth = await requireCustomer();
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = MeasurementUpsertSchema.safeParse(body);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", "Invalid measurement fields.", 400, parsed.error.flatten());
  }

  const profileId = await createMeasurementProfile({
    customerProfileId: auth.session.customerProfileId,
    changedByUserId: auth.session.userId,
    ...parsed.data,
  });

  return apiOk({ measurementProfileId: profileId }, 201);
}
