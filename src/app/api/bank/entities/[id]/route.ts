import { NextRequest } from "next/server";
import { z } from "zod";
import { assertMainAdminOrSensitiveApproval, requireAdmin } from "@/lib/server/auth";
import { callRpc } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";

const UpdateEntitySchema = z.object({
  name: z.string().trim().min(2).max(120),
  role: z.enum(["merchant", "trader"]),
  currencyCode: z.string().trim().min(3).max(6),
  commissionPct: z.string().trim().regex(/^\d+(\.\d+)?$/),
  flatFee: z.string().trim().regex(/^\d+(\.\d+)?$/),
  rollingReservePct: z.string().trim().regex(/^\d+(\.\d+)?$/),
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
    const body = UpdateEntitySchema.parse(await req.json());

    const entity = await callRpc<Record<string, unknown>>(
      actor,
      "upsert_entity_with_rates",
      {
        p_entity_id: id,
        p_name: body.name,
        p_role: body.role,
        p_currency_code: body.currencyCode,
        p_commission_pct: body.commissionPct,
        p_flat_fee: body.flatFee,
        p_rolling_reserve_pct: body.rollingReservePct,
        p_is_active: body.isActive,
        p_notes: body.notes,
        p_actor_id: actor.id,
      },
      ["entities"]
    );

    return jsonNoStore({ entity });
  } catch (err) {
    return handleApiError(err);
  }
}
