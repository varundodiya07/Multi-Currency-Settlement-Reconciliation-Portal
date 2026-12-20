import { redirect } from "next/navigation";
import { getDefaultLandingPath } from "@/lib/domain/permissions";
import { getSessionUser, hasPanelAccess } from "@/lib/server/auth";
import { DataEntryClient } from "./DataEntryClient";

export const dynamic = "force-dynamic";

export default async function DataEntryPage() {
  const { user, disabled } = await getSessionUser();
  if (disabled) redirect("/login?error=account_disabled");
  if (!user) redirect("/login");
  if (!hasPanelAccess(user, "data_entry")) redirect(getDefaultLandingPath(user));
  return <DataEntryClient role={user.role} />;
}
