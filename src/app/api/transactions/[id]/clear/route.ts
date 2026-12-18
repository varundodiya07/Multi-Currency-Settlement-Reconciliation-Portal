import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAuthenticatedUser } from "@/lib/server/auth";
import { callRpc } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";

const ClearSchema = z
  .object({
    idempotencyKey: z.string().trim().min(8).max(128).optional(),
  })
  .optional();

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAuthenticatedUser();
    const { id } = await context.params;
    let body: { idempotencyKey?: string } | undefined;
    try {
      const raw = await req.json();
      body = ClearSchema.parse(raw);
    } catch {
      body = undefined;
    }

    const result = await callRpc<Record<string, unknown>>(
      actor,
      "clear_pending_transaction",
      {
        p_transaction_id: id,
        p_idempotency_key: body?.idempotencyKey ?? null,
        p_actor_id: actor.id,
      },
      ["transactions", "accounts"]
    );

    return jsonNoStore(result);
  } catch (err) {
    return handleApiError(err);
  }
}
