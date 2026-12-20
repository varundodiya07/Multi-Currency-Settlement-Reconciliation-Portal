import type { ComponentProps } from "react";
import { redirect } from "next/navigation";
import { getDefaultLandingPath } from "@/lib/domain/permissions";
import { getSessionUser, hasPanelAccess } from "@/lib/server/auth";
import { fetchDashboardData } from "@/lib/server/portal-loaders";
import { DashboardClient } from "./DashboardClient";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const { user, disabled } = await getSessionUser();
  if (disabled) redirect("/login?error=account_disabled");
  if (!user) redirect("/login");
  if (user.role !== "admin" || !hasPanelAccess(user, "dashboard")) {
    redirect(getDefaultLandingPath(user));
  }
  let initialData: ComponentProps<typeof DashboardClient>["initialData"] = null;
  try {
    initialData = (await fetchDashboardData(
      user
    )) as unknown as ComponentProps<typeof DashboardClient>["initialData"];
  } catch {
    initialData = null;
  }
  return <DashboardClient initialData={initialData} />;
}
