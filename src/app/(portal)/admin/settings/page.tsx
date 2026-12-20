import type { ComponentProps } from "react";
import { redirect } from "next/navigation";
import { getDefaultLandingPath } from "@/lib/domain/permissions";
import { getSessionUser } from "@/lib/server/auth";
import { fetchAdminSettingsData } from "@/lib/server/portal-loaders";
import { SettingsClient } from "./SettingsClient";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const { user, disabled } = await getSessionUser();
  if (disabled) redirect("/login?error=account_disabled");
  if (!user) redirect("/login");
  if (user.role !== "admin") redirect(getDefaultLandingPath(user));

  let initialData: ComponentProps<typeof SettingsClient>["initialData"] = null;
  try {
    initialData = (await fetchAdminSettingsData(
      user
    )) as unknown as ComponentProps<typeof SettingsClient>["initialData"];
  } catch {
    initialData = null;
  }

  return <SettingsClient isMainAdmin={user.isMainAdmin} initialData={initialData} />;
}
