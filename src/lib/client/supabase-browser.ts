"use client";

import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

let browserClient: SupabaseClient | null = null;

export function getSupabaseBrowserClient(
  runtimeMode?: "local" | "supabase"
): SupabaseClient | null {
  if (
    runtimeMode === "local" ||
    process.env.NEXT_PUBLIC_RUNTIME_MODE === "local"
  ) {
    return null;
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (
    !url ||
    !anonKey ||
    url.includes("your-project-ref.supabase.co") ||
    anonKey.startsWith("your-supabase-")
  ) {
    return null;
  }

  if (!browserClient) {
    browserClient = createBrowserClient(url, anonKey);
  }
  return browserClient;
}
