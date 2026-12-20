import { redirect } from "next/navigation";
import { getDefaultLandingPath } from "@/lib/domain/permissions";
import { getSessionUser, hasPanelAccess } from "@/lib/server/auth";
import { BankClient } from "./BankClient";

export const dynamic = "force-dynamic";

export default async function BankPage() {
  const { user, disabled } = await getSessionUser();
  if (disabled) redirect("/login?error=account_disabled");
  if (!user) redirect("/login");
  if (!hasPanelAccess(user, "bank")) redirect(getDefaultLandingPath(user));
  return <BankClient role={user.role} />;
}
