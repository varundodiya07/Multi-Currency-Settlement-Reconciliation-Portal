import { NextRequest } from "next/server";
import { z } from "zod";
import { assertMainAdminOrSensitiveApproval, requireAdmin } from "@/lib/server/auth";
import { callRpc } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";

const VoidSchema = z.object({
  reason: z.string().trim().min(3, "Void reason must be at least 3 characters").max(400),
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAdmin();
    await assertMainAdminOrSensitiveApproval(actor, req.headers.get("x-main-admin-totp"));
    const { id } = await context.params;
    const body = VoidSchema.parse(await req.json());

    const result = await callRpc<Record<string, unknown>>(
      actor,
      "void_transaction",
      {
        p_transaction_id: id,
        p_reason: body.reason,
        p_idempotency_key: body.idempotencyKey ?? null,
        p_actor_id: actor.id,
      },
      ["transactions", "accounts"]
    );

    return jsonNoStore(result);
  } catch (err) {
    return handleApiError(err);
  }
}
