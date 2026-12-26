/**
 * Maps internal SSR/Supabase/Vercel initialization errors into a safe,
 * secret-free diagnostic message for portal recovery screens.
 */
export function describeSafeStartupError(err: unknown): {
  title: string;
  summary: string;
  hints: string[];
} {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  const lower = raw.toLowerCase();

  if (
    lower.includes("supabase_service_role_key") ||
    lower.includes("next_public_supabase_url") ||
    lower.includes("next_public_supabase_anon_key")
  ) {
    return {
      title: "Deployment Environment Configuration Required",
      summary: raw,
      hints: [
        "Open Vercel Project -> Settings -> Environment Variables and verify NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, and KYC_ENCRYPTION_KEY are enabled for Production and Preview.",
        "Ensure LOCAL_DEV_DB is unset or 0 on Vercel, then trigger a Redeploy so Next.js picks up updated variables.",
      ],
    };
  }

  if (
    lower.includes("erofs") ||
    lower.includes("read-only file system") ||
    lower.includes("pglite")
  ) {
    return {
      title: "Invalid Local Database Mode on Cloud Serverless",
      summary:
        "LOCAL_DEV_DB=1 cannot run on read-only Vercel Serverless storage without Supabase credentials.",
      hints: [
        "Set LOCAL_DEV_DB=0 (or delete LOCAL_DEV_DB) in Vercel Environment Variables.",
        "Add NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY, then redeploy.",
      ],
    };
  }

  if (lower.includes("relation") && lower.includes("does not exist")) {
    return {
      title: "Supabase Database Schema Incomplete",
      summary:
        "One or more required PostgreSQL tables have not been created on the linked Supabase project.",
      hints: [
        "Run migrations 0001 through 0016 sequentially inside the Supabase Dashboard SQL Editor.",
        "Verify /api/health returns HTTP 200 after executing migrations.",
      ],
    };
  }

  return {
    title: "Portal Backend Connection Interrupted",
    summary:
      "The portal could not complete its startup check with the database or authentication service.",
    hints: [
      "Verify your Supabase project is active (not paused) and Environment Variables match your Supabase API settings.",
      "Check /api/health or retry once the deployment connection settles.",
    ],
  };
}
