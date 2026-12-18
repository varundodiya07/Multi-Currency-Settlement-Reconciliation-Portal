import { getSessionUser, LOCAL_SESSION_COOKIE } from "@/lib/server/auth";
import { handleApiError, jsonNoStore } from "@/lib/server/http";

export async function GET() {
  try {
    const { user, disabled } = await getSessionUser();
    if (disabled) {
      const res = jsonNoStore({ error: "Account disabled" }, 403);
      res.cookies.set(LOCAL_SESSION_COOKIE, "", { path: "/", maxAge: 0 });
      return res;
    }
    if (!user) {
      return jsonNoStore({ error: "Unauthorized" }, 401);
    }
    return jsonNoStore({ user });
  } catch (err) {
    return handleApiError(err);
  }
}
