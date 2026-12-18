import { NextRequest } from "next/server";
import { z } from "zod";
import { assertMainAdminOrSensitiveApproval, requireAdmin } from "@/lib/server/auth";
import { callRpc } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";

const ResolveDisputeSchema = z.object({
  status: z.enum(["open", "deducted_from_merchant", "won_reversed", "closed"]),
  note: z.string().max(400).optional().default(""),
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAdmin();
    await assertMainAdminOrSensitiveApproval(actor, req.headers.get("x-main-admin-totp"));
    const { id } = await context.params;
    const body = ResolveDisputeSchema.parse(await req.json());

    const dispute = await callRpc<Record<string, unknown>>(
      actor,
      "resolve_dispute",
      {
        p_dispute_id: id,
        p_new_status: body.status,
        p_note: body.note,
        p_idempotency_key: body.idempotencyKey ?? null,
        p_actor_id: actor.id,
      },
      ["disputes", "transactions", "accounts"]
    );

    return jsonNoStore({ dispute });
  } catch (err) {
    return handleApiError(err);
  }
}
