import { redirect } from "next/navigation";
import { hasAnyProfiles } from "@/lib/server/auth";
import { SetupFormClient } from "./SetupFormClient";

export const dynamic = "force-dynamic";

export default async function SetupPage() {
  const initialized = await hasAnyProfiles();
  if (initialized) {
    redirect("/login");
  }

  const requiresToken = Boolean(process.env.INITIAL_SETUP_TOKEN?.trim());
  return <SetupFormClient requiresToken={requiresToken} />;
}
