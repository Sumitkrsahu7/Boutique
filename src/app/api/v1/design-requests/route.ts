import { NextRequest } from "next/server";
import { DesignRequestCreateSchema } from "@/shared/schemas/commerce";
import { apiError, apiOk, requireCustomer } from "@/backend/auth/guards";
import {
  createDesignRequest,
  listCustomerDesignRequests,
} from "@/database/repositories/studio.repository";

export async function GET() {
  const auth = await requireCustomer();
  if (!auth.ok) return auth.response;

  const items = await listCustomerDesignRequests(auth.session.customerProfileId);
  return apiOk(items);
}

export async function POST(req: NextRequest) {
  const auth = await requireCustomer();
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = DesignRequestCreateSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(
      "VALIDATION_ERROR",
      "Invalid design request details.",
      400,
      parsed.error.flatten(),
    );
  }

  try {
    const created = await createDesignRequest({
      customerProfileId: auth.session.customerProfileId,
      actorUserId: auth.session.userId,
      ...parsed.data,
    });

    return apiOk(created, 201);
  } catch (err) {
    if ((err as Error).message === "MEASUREMENT_FORBIDDEN") {
      return apiError("FORBIDDEN", "Selected measurement profile is not accessible.", 403);
    }
    return apiError("DESIGN_REQUEST_FAILED", "Could not create design request.", 400);
  }
}
