import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/server/auth";
import { DataEntryClient } from "./DataEntryClient";

export const dynamic = "force-dynamic";

export default async function DataEntryPage() {
  const { user, disabled } = await getSessionUser();
  if (disabled) redirect("/login?error=account_disabled");
  if (!user) redirect("/login");
  return <DataEntryClient role={user.role} />;
}
