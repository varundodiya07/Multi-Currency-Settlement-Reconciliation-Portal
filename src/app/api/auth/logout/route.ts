import { LOCAL_SESSION_COOKIE } from "@/lib/server/auth";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseServerClient } from "@/lib/server/supabase";

export async function POST() {
  try {
    if (!isLocalDevDbMode()) {
      const supabase = await createSupabaseServerClient();
      await supabase.auth.signOut();
    }

    const res = jsonNoStore({ ok: true });
    res.cookies.set(LOCAL_SESSION_COOKIE, "", {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 0,
    });
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
