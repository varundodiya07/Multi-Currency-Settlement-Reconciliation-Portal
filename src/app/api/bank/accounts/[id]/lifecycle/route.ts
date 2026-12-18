import { NextRequest } from "next/server";
import { z } from "zod";
import { assertMainAdminOrSensitiveApproval, requireAdmin } from "@/lib/server/auth";
import { callRpc } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";

const LifecycleSchema = z.object({
  action: z.enum(["archive", "recover", "delete"]),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAdmin();
    await assertMainAdminOrSensitiveApproval(actor, req.headers.get("x-main-admin-totp"));
    const { id } = await context.params;
    const body = LifecycleSchema.parse(await req.json());

    const res = await callRpc<Record<string, unknown>>(
      actor,
      "admin_manage_account",
      {
        p_account_id: id,
        p_action: body.action,
        p_actor_id: actor.id,
      },
      ["accounts"]
    );

    return jsonNoStore(res);
  } catch (err) {
    return handleApiError(err);
  }
}
