import { redirect } from "next/navigation";
import { getSessionUser, hasAnyProfiles } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

export default async function HomePage() {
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

  redirect(user.role === "admin" ? "/dashboard" : "/data-entry");
}
