import { NextRequest } from "next/server";
import { z } from "zod";
import { assertMainAdminOrSensitiveApproval, requireAdmin } from "@/lib/server/auth";
import { callRpc } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";

const UpdateAccountSchema = z.object({
  name: z.string().trim().min(2).max(100),
  accountIdentifier: z.string().trim().max(120).optional().default(""),
  lowBalanceThreshold: z.string().trim().regex(/^\d+(\.\d+)?$/),
  isActive: z.boolean(),
  notes: z.string().max(400).optional().default(""),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAdmin();
    await assertMainAdminOrSensitiveApproval(actor, req.headers.get("x-main-admin-totp"));
    const { id } = await context.params;
    const body = UpdateAccountSchema.parse(await req.json());

    const cleanIdentifier = body.accountIdentifier.trim();
    const account = await callRpc<Record<string, unknown>>(
      actor,
      "update_account",
      {
        p_account_id: id,
        p_name: body.name,
        p_account_identifier: cleanIdentifier ? cleanIdentifier : null,
        p_low_balance_threshold: body.lowBalanceThreshold,
        p_is_active: body.isActive,
        p_notes: body.notes,
        p_actor_id: actor.id,
      },
      ["accounts"]
    );

    return jsonNoStore({ account });
  } catch (err) {
    return handleApiError(err);
  }
}
