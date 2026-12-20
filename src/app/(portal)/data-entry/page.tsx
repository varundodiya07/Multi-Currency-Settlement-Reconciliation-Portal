import type { ComponentProps } from "react";
import { redirect } from "next/navigation";
import { getDefaultLandingPath } from "@/lib/domain/permissions";
import { getSessionUser, hasPanelAccess } from "@/lib/server/auth";
import {
  fetchDataEntryBootstrapData,
  fetchTransactionsPageData,
} from "@/lib/server/portal-loaders";
import { DataEntryClient } from "./DataEntryClient";

export const dynamic = "force-dynamic";

export default async function DataEntryPage() {
  const { user, disabled } = await getSessionUser();
  if (disabled) redirect("/login?error=account_disabled");
  if (!user) redirect("/login");
  if (!hasPanelAccess(user, "data_entry")) redirect(getDefaultLandingPath(user));
  let initialBoot: ComponentProps<typeof DataEntryClient>["initialBoot"] = null;
  let initialLedger: ComponentProps<typeof DataEntryClient>["initialLedger"] = null;
  try {
    const [bootRes, ledgerRes] = await Promise.all([
      fetchDataEntryBootstrapData(user),
      fetchTransactionsPageData(user, { page: 1, pageSize: 15 }),
    ]);
    initialBoot = bootRes as unknown as ComponentProps<typeof DataEntryClient>["initialBoot"];
    initialLedger = ledgerRes as unknown as ComponentProps<typeof DataEntryClient>["initialLedger"];
  } catch {
    initialBoot = null;
    initialLedger = null;
  }
  return (
    <DataEntryClient
      role={user.role}
      initialBoot={initialBoot}
      initialLedger={initialLedger}
    />
  );
}
