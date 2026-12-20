import type { ComponentProps } from "react";
import { redirect } from "next/navigation";
import { getDefaultLandingPath } from "@/lib/domain/permissions";
import { getSessionUser } from "@/lib/server/auth";
import { fetchStaffGovernanceData } from "@/lib/server/portal-loaders";
import { StaffAdminClient } from "./StaffAdminClient";

export const dynamic = "force-dynamic";

export default async function StaffManagementPage() {
  const { user, disabled } = await getSessionUser();
  if (disabled) redirect("/login?error=account_disabled");
  if (!user) redirect("/login");
  if (user.role !== "admin") redirect(getDefaultLandingPath(user));

  let initialData: ComponentProps<typeof StaffAdminClient>["initialData"] = null;
  try {
    initialData = (await fetchStaffGovernanceData(
      user
    )) as unknown as ComponentProps<typeof StaffAdminClient>["initialData"];
  } catch {
    initialData = null;
  }

  return (
    <StaffAdminClient
      currentUserId={user.id}
      currentUserIsMainAdmin={user.isMainAdmin}
      currentUserIsSuperAdmin={Boolean(user.isSuperAdmin || user.isMainAdmin)}
      currentUserPermissions={user.permissions}
      initialData={initialData}
    />
  );
}
