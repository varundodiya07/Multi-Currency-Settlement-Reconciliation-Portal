import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/server/auth";
import { SettingsClient } from "./SettingsClient";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const { user, disabled } = await getSessionUser();
  if (disabled) redirect("/login?error=account_disabled");
  if (!user) redirect("/login");
  if (user.role !== "admin") redirect("/data-entry");
  return <SettingsClient isMainAdmin={user.isMainAdmin} />;
}
