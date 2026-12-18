import { redirect } from "next/navigation";
import { PortalShell } from "@/components/PortalShell";
import { getSessionUser, hasAnyProfiles } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

export default async function PortalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const initialized = await hasAnyProfiles();
  if (!initialized) {
    redirect("/setup");
  }

  const { user, disabled } = await getSessionUser();
  if (disabled) {
    redirect("/login?error=account_disabled");
  }
  if (!user) {
    redirect("/login");
  }

  return <PortalShell user={user}>{children}</PortalShell>;
}
