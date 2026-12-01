import { apiOk } from "@/backend/auth/guards";
import { getOAuthCapabilities } from "@/backend/auth/oauth";

export async function GET() {
  return apiOk(getOAuthCapabilities());
}
