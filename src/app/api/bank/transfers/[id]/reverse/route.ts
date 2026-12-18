import { NextRequest } from "next/server";
import { z } from "zod";
import { assertMainAdminOrSensitiveApproval, requireAdmin } from "@/lib/server/auth";
import { callRpc, writeSystemAudit } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { queryWithActor } from "@/lib/server/local-pg";
import { broadcastLocalRealtimeSignal } from "@/lib/server/realtime-bus";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseServerClient } from "@/lib/server/supabase";

const TransferActionSchema = z.object({
  action: z.enum(["reverse", "archive", "recover"]).default("reverse"),
  reason: z.string().trim().max(300).optional().default("Transfer reversed & removed by Admin"),
  archive: z.boolean().optional().default(true),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAdmin();
    await assertMainAdminOrSensitiveApproval(actor, req.headers.get("x-main-admin-totp"));
    const { id } = await context.params;
    const body = TransferActionSchema.parse(await req.json().catch(() => ({})));

    if (body.action === "reverse") {
      const result = await callRpc<Record<string, unknown>>(
        actor,
        "admin_reverse_transfer",
        {
          p_transfer_id: id,
          p_reason: body.reason,
          p_archive: body.archive,
          p_actor_id: actor.id,
        },
        ["transfers", "accounts"]
      );
      return jsonNoStore(result);
    }

    const archivedVal = body.action === "archive" ? new Date().toISOString() : null;
    if (isLocalDevDbMode()) {
      const res = await queryWithActor<{ id: string; is_reversed: boolean }>(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `SELECT id, is_reversed FROM public.transfers WHERE id = $1`,
        [id]
      );
      const row = res.rows[0];
      if (!row) return jsonNoStore({ error: "Transfer not found" }, 404);
      if (body.action === "archive" && !row.is_reversed) {
        return jsonNoStore({ error: "Active transfer must be reversed first before hiding." }, 400);
      }
      await queryWithActor(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `UPDATE public.transfers SET archived_at = $1, archived_by = $2 WHERE id = $3`,
        [archivedVal, archivedVal ? actor.id : null, id]
      );
      broadcastLocalRealtimeSignal("transfers", id, body.action);
    } else {
      const supabase = await createSupabaseServerClient();
      const { data: row } = await supabase
        .from("transfers")
        .select("id, is_reversed")
        .eq("id", id)
        .single();
      if (!row) return jsonNoStore({ error: "Transfer not found" }, 404);
      if (body.action === "archive" && !row.is_reversed) {
        return jsonNoStore({ error: "Active transfer must be reversed first before hiding." }, 400);
      }
      await supabase
        .from("transfers")
        .update({ archived_at: archivedVal, archived_by: archivedVal ? actor.id : null })
        .eq("id", id);
    }

    await writeSystemAudit(actor, `transfer.${body.action}`, "transfers", id, null, { archived: body.action === "archive" });
    return jsonNoStore({ id, action: body.action });
  } catch (err) {
    return handleApiError(err);
  }
}
