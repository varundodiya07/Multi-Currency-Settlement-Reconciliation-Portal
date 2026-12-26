import { NextResponse } from "next/server";
import { execServiceQuery } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { describeSafeStartupError } from "@/lib/server/runtime-error";
import { createSupabaseAdminClient } from "@/lib/server/supabase";

export const dynamic = "force-dynamic";

export async function GET() {
  const mode = isLocalDevDbMode() ? "local" : "supabase";
  try {
    if (isLocalDevDbMode()) {
      await execServiceQuery("SELECT 1 AS ok");
    } else {
      const admin = createSupabaseAdminClient();
      const { error } = await admin.from("app_settings").select("id").limit(1);
      if (error) {
        return NextResponse.json(
          { ok: false, mode, error: "Backend check failed" },
          { status: 503, headers: { "Cache-Control": "no-store" } }
        );
      }
    }
    return NextResponse.json(
      { ok: true, mode, ts: new Date().toISOString() },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    const diag = describeSafeStartupError(err);
    return NextResponse.json(
      { ok: false, mode, error: diag.summary },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}
