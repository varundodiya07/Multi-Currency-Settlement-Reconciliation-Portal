import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/server/auth";
import { DashboardClient } from "./DashboardClient";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const { user, disabled } = await getSessionUser();
  if (disabled) redirect("/login?error=account_disabled");
  if (!user) redirect("/login");
  if (user.role !== "admin") redirect("/data-entry");
  return <DashboardClient />;
}
