import { redirect } from "next/navigation";
import { ServerConfigErrorCard } from "@/components/ServerConfigErrorCard";
import { hasAnyProfiles } from "@/lib/server/auth";
import { describeSafeStartupError } from "@/lib/server/runtime-error";
import { SetupFormClient } from "./SetupFormClient";

export const dynamic = "force-dynamic";

export default async function SetupPage() {
  let initialized = false;
  let startupDiag: ReturnType<typeof describeSafeStartupError> | null = null;

  try {
    initialized = await hasAnyProfiles();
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

  if (initialized) {
    redirect("/login");
  }

  const requiresToken = Boolean(process.env.INITIAL_SETUP_TOKEN?.trim());
  return <SetupFormClient requiresToken={requiresToken} />;
}
