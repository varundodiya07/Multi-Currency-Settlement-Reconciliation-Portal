import type { ComponentProps } from "react";
import { redirect } from "next/navigation";
import { getDefaultLandingPath } from "@/lib/domain/permissions";
import { getSessionUser, hasPanelAccess } from "@/lib/server/auth";
import { fetchDisputesPageData } from "@/lib/server/portal-loaders";
import { ChargebackClient } from "./ChargebackClient";

export const dynamic = "force-dynamic";

export default async function ChargebackPage() {
  const { user, disabled } = await getSessionUser();
  if (disabled) redirect("/login?error=account_disabled");
  if (!user) redirect("/login");
  if (!hasPanelAccess(user, "chargeback")) redirect(getDefaultLandingPath(user));
  let initialData: ComponentProps<typeof ChargebackClient>["initialData"] = null;
  try {
    initialData = (await fetchDisputesPageData(
      user
    )) as unknown as ComponentProps<typeof ChargebackClient>["initialData"];
  } catch {
    initialData = null;
  }
  return <ChargebackClient role={user.role} initialData={initialData} />;
}
