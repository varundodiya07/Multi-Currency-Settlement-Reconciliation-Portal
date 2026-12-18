import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/server/auth";
import { AuditLogClient } from "./AuditLogClient";

export const dynamic = "force-dynamic";

export default async function AuditLogPage() {
  const { user, disabled } = await getSessionUser();
  if (disabled) redirect("/login?error=account_disabled");
  if (!user) redirect("/login");
  if (user.role !== "admin") redirect("/data-entry");
  return <AuditLogClient />;
}
