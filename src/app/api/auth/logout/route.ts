import {
  LOCAL_SESSION_COOKIE,
  getCurrentSessionTokenId,
  getSessionUser,
  revokeUserSessionByTokenId,
} from "@/lib/server/auth";
import { writeSystemAudit } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseServerClient } from "@/lib/server/supabase";

export async function POST() {
  try {
    const [{ user }, sessionTokenId] = await Promise.all([
      getSessionUser(),
      getCurrentSessionTokenId(),
    ]);

    if (sessionTokenId) {
      await revokeUserSessionByTokenId(sessionTokenId);
    }
    if (user) {
      await writeSystemAudit(user, "auth.logout", "profiles", user.id, null, {
        email: user.email,
      }).catch(() => undefined);
    }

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
