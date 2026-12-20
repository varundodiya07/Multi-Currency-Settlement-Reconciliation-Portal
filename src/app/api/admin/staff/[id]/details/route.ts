import { NextRequest } from "next/server";
import { requireAdmin } from "@/lib/server/auth";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { getUserDetailsAndHierarchy } from "@/lib/server/invitations";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAdmin();
    const { id } = await context.params;

    const includeFullAudit = Boolean(
      actor.isMainAdmin || actor.isSuperAdmin || actor.permissions?.can_view_audit !== false
    );
    const details = await getUserDetailsAndHierarchy({
      targetUserId: id,
      includeFullAudit,
    });
    if (!details) {
      return jsonNoStore({ error: "User not found" }, 404);
    }
    return jsonNoStore(details);
  } catch (err) {
    return handleApiError(err);
  }
}
