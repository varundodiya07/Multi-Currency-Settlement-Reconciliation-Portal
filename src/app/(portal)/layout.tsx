import { redirect } from "next/navigation";
import { PortalShell } from "@/components/PortalShell";
import { ServerConfigErrorCard } from "@/components/ServerConfigErrorCard";
import { DEFAULT_TIMEZONE } from "@/lib/domain/time";
import { getSessionUser, hasAnyProfiles } from "@/lib/server/auth";
import { getAppSettings } from "@/lib/server/db";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { describeSafeStartupError } from "@/lib/server/runtime-error";

export const dynamic = "force-dynamic";

export default async function PortalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  let initialized = false;
  let user: Awaited<ReturnType<typeof getSessionUser>>["user"] = null;
  let disabled = false;
  let startupDiag: ReturnType<typeof describeSafeStartupError> | null = null;

  try {
    const [initRes, sessionRes] = await Promise.all([
      hasAnyProfiles(),
      getSessionUser(),
    ]);
    initialized = initRes;
    user = sessionRes.user;
    disabled = sessionRes.disabled;
  } catch (err) {
    startupDiag = describeSafeStartupError(err);
  }

  if (startupDiag) {
    return (
      <ServerConfigErrorCard
        title={startupDiag.title}
        summary={startupDiag.summary}
        hints={startupDiag.hints}
      />
    );
  }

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
