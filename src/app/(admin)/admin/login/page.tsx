import { redirect } from "next/navigation";
import { getAdminSession } from "@/backend/auth/session";
import { AdminLoginClient } from "@/admin/components/AdminLoginClient";

export const dynamic = "force-dynamic";

export default async function AdminLoginPage() {
  const session = await getAdminSession().catch(() => null);
  if (session) {
    redirect("/admin");
  }

  return <AdminLoginClient />;
}
