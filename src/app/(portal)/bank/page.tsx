import type { ComponentProps } from "react";
import { redirect } from "next/navigation";
import { getDefaultLandingPath } from "@/lib/domain/permissions";
import { getSessionUser, hasPanelAccess } from "@/lib/server/auth";
import { fetchBankOverviewData } from "@/lib/server/portal-loaders";
import { BankClient } from "./BankClient";

export const dynamic = "force-dynamic";

export default async function BankPage() {
  const { user, disabled } = await getSessionUser();
  if (disabled) redirect("/login?error=account_disabled");
  if (!user) redirect("/login");
  if (!hasPanelAccess(user, "bank")) redirect(getDefaultLandingPath(user));
  let initialData: ComponentProps<typeof BankClient>["initialData"] = null;
  try {
    initialData = (await fetchBankOverviewData(
      user
    )) as unknown as ComponentProps<typeof BankClient>["initialData"];
  } catch {
    initialData = null;
  }
  return <BankClient role={user.role} initialData={initialData} />;
}
