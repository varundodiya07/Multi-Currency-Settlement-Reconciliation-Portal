import type { ComponentProps } from "react";
import { redirect } from "next/navigation";
import { getDefaultLandingPath } from "@/lib/domain/permissions";
import { getSessionUser } from "@/lib/server/auth";
import { fetchAuditTrailData } from "@/lib/server/portal-loaders";
import { AuditLogClient } from "./AuditLogClient";

export const dynamic = "force-dynamic";

export default async function AuditLogPage() {
  const { user, disabled } = await getSessionUser();
  if (disabled) redirect("/login?error=account_disabled");
  if (!user) redirect("/login");
  if (user.role !== "admin") redirect(getDefaultLandingPath(user));
  if (!user.isSuperAdmin && user.permissions?.can_view_audit === false) {
    redirect(getDefaultLandingPath(user));
  }

  let initialData: ComponentProps<typeof AuditLogClient>["initialData"] = null;
  try {
    initialData = (await fetchAuditTrailData(user, {
      page: 1,
      pageSize: 30,
    })) as unknown as ComponentProps<typeof AuditLogClient>["initialData"];
  } catch {
    initialData = null;
  }

  return <AuditLogClient initialData={initialData} />;
}
