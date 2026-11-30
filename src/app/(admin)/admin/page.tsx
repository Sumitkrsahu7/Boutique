import { redirect } from "next/navigation";
import { requiresPrivilegedMfa } from "@/backend/auth/guards";
import { getAdminSession } from "@/backend/auth/session";
import { AdminPortalClient } from "@/admin/modules/AdminPortalClient";

export const dynamic = "force-dynamic";

export default async function AdminPortalPage() {
  const session = await getAdminSession().catch(() => null);
  if (!session) {
    redirect("/admin/login");
  }

  return (
    <AdminPortalClient
      staff={{
        userId: session.userId,
        fullName: session.fullName,
        employeeCode: session.employeeCode,
        roles: session.roles,
        permissions: Array.from(session.permissions),
        mfaEnabled: session.mfaEnabled,
        mfaVerified: session.mfaVerified,
        mfaRequiredForRole: requiresPrivilegedMfa(session.roles),
      }}
    />
  );
}
