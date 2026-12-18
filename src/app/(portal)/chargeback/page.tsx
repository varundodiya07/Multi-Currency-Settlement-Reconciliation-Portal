import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/server/auth";
import { ChargebackClient } from "./ChargebackClient";

export const dynamic = "force-dynamic";

export default async function ChargebackPage() {
  const { user, disabled } = await getSessionUser();
  if (disabled) redirect("/login?error=account_disabled");
  if (!user) redirect("/login");
  return <ChargebackClient role={user.role} />;
}
