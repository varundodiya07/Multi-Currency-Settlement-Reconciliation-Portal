import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/server/auth";
import { BankClient } from "./BankClient";

export const dynamic = "force-dynamic";

export default async function BankPage() {
  const { user, disabled } = await getSessionUser();
  if (disabled) redirect("/login?error=account_disabled");
  if (!user) redirect("/login");
  return <BankClient role={user.role} />;
}
