import { NextRequest } from "next/server";
import { assertMainAdminOrSensitiveApproval, requireAdmin } from "@/lib/server/auth";
import { callRpc } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAdmin();
    await assertMainAdminOrSensitiveApproval(actor, req.headers.get("x-main-admin-totp"));
    const { id } = await context.params;

    const result = await callRpc<Record<string, unknown>>(
      actor,
      "admin_delete_daily_fx",
      {
        p_fx_id: id,
        p_actor_id: actor.id,
      },
      ["daily_fx", "transactions"]
    );

    return jsonNoStore(result);
  } catch (err) {
    return handleApiError(err);
  }
}
