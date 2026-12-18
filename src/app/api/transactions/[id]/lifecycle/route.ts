import { NextRequest } from "next/server";
import { z } from "zod";
import { assertMainAdminOrSensitiveApproval, requireAdmin } from "@/lib/server/auth";
import { callRpc } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";

const TxLifecycleSchema = z.object({
  action: z.enum(["remove", "void_and_remove", "restore"]),
  reason: z.string().trim().max(400).optional().default("Removed by Admin"),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAdmin();
    await assertMainAdminOrSensitiveApproval(actor, req.headers.get("x-main-admin-totp"));
    const { id } = await context.params;
    const body = TxLifecycleSchema.parse(await req.json());

    const result = await callRpc<Record<string, unknown>>(
      actor,
      "admin_manage_transaction_lifecycle",
      {
        p_transaction_id: id,
        p_action: body.action,
        p_reason: body.reason,
        p_actor_id: actor.id,
      },
      ["transactions", "accounts"]
    );

    return jsonNoStore(result);
  } catch (err) {
    return handleApiError(err);
  }
}
