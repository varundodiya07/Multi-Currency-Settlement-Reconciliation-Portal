import { getSessionUser } from "@/lib/server/auth";
import { handleApiError, jsonNoStore } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { user, disabled } = await getSessionUser();
    if (disabled) {
      return jsonNoStore(
        { error: "Your account has been disabled by an administrator.", disabled: true },
        403
      );
    }
    if (!user) {
      return jsonNoStore({ error: "Unauthorized" }, 401);
    }
    return jsonNoStore({ user });
  } catch (err) {
    return handleApiError(err);
  }
}
