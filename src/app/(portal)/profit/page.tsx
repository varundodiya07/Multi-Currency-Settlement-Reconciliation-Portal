import type { ComponentProps } from "react";
import { redirect } from "next/navigation";
import { getDefaultLandingPath } from "@/lib/domain/permissions";
import { getSessionUser, hasPanelAccess } from "@/lib/server/auth";
import { fetchProfitReportData } from "@/lib/server/portal-loaders";
import { ProfitClient } from "./ProfitClient";

export const dynamic = "force-dynamic";

export default async function ProfitPage() {
  const { user, disabled } = await getSessionUser();
  if (disabled) redirect("/login?error=account_disabled");
  if (!user) redirect("/login");
  if (user.role !== "admin" || !hasPanelAccess(user, "profit")) {
    redirect(getDefaultLandingPath(user));
  }
  let initialData: ComponentProps<typeof ProfitClient>["initialData"] = null;
  try {
    initialData = (await fetchProfitReportData(
      user
    )) as unknown as ComponentProps<typeof ProfitClient>["initialData"];
  } catch {
    initialData = null;
  }
  return <ProfitClient initialData={initialData} />;
}
