import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAuthenticatedUser } from "@/lib/server/auth";
import { callRpc } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";

const ReconcileSchema = z.object({
  tag: z.enum(["matched", "unmatched"]),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAuthenticatedUser();
    const { id } = await context.params;
    const body = ReconcileSchema.parse(await req.json());

    const result = await callRpc<Record<string, unknown>>(
      actor,
      "update_reconciliation_tag",
      {
        p_transaction_id: id,
        p_tag: body.tag,
        p_actor_id: actor.id,
      },
      ["transactions"]
    );

    return jsonNoStore(result);
  } catch (err) {
    return handleApiError(err);
  }
}
