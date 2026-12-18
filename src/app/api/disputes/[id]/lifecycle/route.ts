import { NextRequest } from "next/server";
import { z } from "zod";
import { assertMainAdminOrSensitiveApproval, requireAdmin } from "@/lib/server/auth";
import { callRpc } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";

const DisputeLifecycleSchema = z.object({
  action: z.enum(["archive", "recover", "reverse_and_remove"]),
  reason: z.string().trim().max(300).optional().default(""),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAdmin();
    await assertMainAdminOrSensitiveApproval(actor, req.headers.get("x-main-admin-totp"));
    const { id } = await context.params;
    const body = DisputeLifecycleSchema.parse(await req.json());

    const result = await callRpc<Record<string, unknown>>(
      actor,
      "admin_manage_dispute_lifecycle",
      {
        p_dispute_id: id,
        p_action: body.action,
        p_reason: body.reason,
        p_actor_id: actor.id,
      },
      ["disputes", "transactions", "accounts"]
    );

    return jsonNoStore(result);
  } catch (err) {
    return handleApiError(err);
  }
}
