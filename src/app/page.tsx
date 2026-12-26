import { redirect } from "next/navigation";
import { ServerConfigErrorCard } from "@/components/ServerConfigErrorCard";
import { getDefaultLandingPath } from "@/lib/domain/permissions";
import { getSessionUser, hasAnyProfiles } from "@/lib/server/auth";
import { describeSafeStartupError } from "@/lib/server/runtime-error";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  let initialized = false;
  let user: Awaited<ReturnType<typeof getSessionUser>>["user"] = null;
  let disabled = false;
  let startupDiag: ReturnType<typeof describeSafeStartupError> | null = null;

  try {
    initialized = await hasAnyProfiles();
    if (initialized) {
      const session = await getSessionUser();
      user = session.user;
      disabled = session.disabled;
    }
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

  redirect(getDefaultLandingPath(user));
}
