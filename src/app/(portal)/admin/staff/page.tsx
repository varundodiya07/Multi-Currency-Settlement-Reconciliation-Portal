import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/server/auth";
import { StaffAdminClient } from "./StaffAdminClient";

export const dynamic = "force-dynamic";

export default async function StaffManagementPage() {
  const { user, disabled } = await getSessionUser();
  if (disabled) redirect("/login?error=account_disabled");
  if (!user) redirect("/login");
  if (user.role !== "admin") redirect("/data-entry");
  return (
    <StaffAdminClient
      currentUserId={user.id}
      currentUserIsMainAdmin={user.isMainAdmin}
      currentUserIsSuperAdmin={Boolean(user.isSuperAdmin || user.isMainAdmin)}
      currentUserPermissions={user.permissions}
    />
  );
}
