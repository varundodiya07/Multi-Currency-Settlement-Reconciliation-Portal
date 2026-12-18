import { redirect } from "next/navigation";
import { getSessionUser, hasAnyProfiles } from "@/lib/server/auth";
import { LoginFormClient } from "./LoginFormClient";

export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const initialized = await hasAnyProfiles();
  if (!initialized) {
    redirect("/setup");
  }

  const { user } = await getSessionUser();
  if (user) {
    redirect(user.role === "admin" ? "/dashboard" : "/data-entry");
  }

  const params = await searchParams;
  return <LoginFormClient initialError={params.error} />;
}
