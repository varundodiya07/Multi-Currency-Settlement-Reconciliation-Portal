import { redirect } from "next/navigation";
import { ServerConfigErrorCard } from "@/components/ServerConfigErrorCard";
import { getDefaultLandingPath } from "@/lib/domain/permissions";
import { getSessionUser, hasAnyProfiles } from "@/lib/server/auth";
import { describeSafeStartupError } from "@/lib/server/runtime-error";
import { LoginFormClient } from "./LoginFormClient";

export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; activated?: string; mfa_setup?: string }>;
}) {
  let initialized = false;
  let user: Awaited<ReturnType<typeof getSessionUser>>["user"] = null;
  let startupDiag: ReturnType<typeof describeSafeStartupError> | null = null;

  try {
    initialized = await hasAnyProfiles();
    if (initialized) {
      const session = await getSessionUser();
      user = session.user;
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

  if (user) {
    redirect(getDefaultLandingPath(user));
  }

  const params = await searchParams;
  return (
    <LoginFormClient
      initialError={params.error}
      activated={params.activated === "1"}
      mfaSetup={params.mfa_setup === "1"}
    />
  );
}
