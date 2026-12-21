import { redirect } from "next/navigation";
import { getDefaultLandingPath } from "@/lib/domain/permissions";
import { getSessionUser, hasAnyProfiles } from "@/lib/server/auth";
import { LoginFormClient } from "./LoginFormClient";

export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; activated?: string; mfa_setup?: string }>;
}) {
  const initialized = await hasAnyProfiles();
  if (!initialized) {
    redirect("/setup");
  }

  const { user } = await getSessionUser();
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
