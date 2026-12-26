import { redirect } from "next/navigation";
import { PortalShell } from "@/components/PortalShell";
import { DEFAULT_TIMEZONE } from "@/lib/domain/time";
import { getSessionUser, hasAnyProfiles } from "@/lib/server/auth";
import { getAppSettings } from "@/lib/server/db";
import { isLocalDevDbMode } from "@/lib/server/runtime";

export const dynamic = "force-dynamic";

export default async function PortalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [initialized, { user, disabled }] = await Promise.all([
    hasAnyProfiles(),
    getSessionUser(),
  ]);
  if (!initialized) {
    redirect("/setup");
  }
  if (disabled) {
    redirect("/login?error=account_disabled");
  }
  if (!user) {
    redirect("/login");
  }

  let businessTimezone = DEFAULT_TIMEZONE;
  try {
    const settings = await getAppSettings(user);
    if (settings?.business_timezone) {
      businessTimezone = settings.business_timezone;
    }
  } catch {
    businessTimezone = DEFAULT_TIMEZONE;
  }

  return (
    <PortalShell
      user={user}
      businessTimezone={businessTimezone}
      runtimeMode={isLocalDevDbMode() ? "local" : "supabase"}
    >
      {children}
    </PortalShell>
  );
}
