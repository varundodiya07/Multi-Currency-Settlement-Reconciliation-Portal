import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/server/auth";
import { ProfitClient } from "./ProfitClient";

export const dynamic = "force-dynamic";

export default async function ProfitPage() {
  const { user, disabled } = await getSessionUser();
  if (disabled) redirect("/login?error=account_disabled");
  if (!user) redirect("/login");
  if (user.role !== "admin") redirect("/data-entry");
  return <ProfitClient />;
}
