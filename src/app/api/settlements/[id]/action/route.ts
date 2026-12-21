import { NextRequest } from "next/server";
import { z } from "zod";
import { assertMainAdminOrSensitiveApproval, requireAdmin } from "@/lib/server/auth";
import { callRpc, emitRealtimeSignal, writeSystemAudit } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { queryWithActor } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseServerClient } from "@/lib/server/supabase";

const ActionSchema = z.object({
  action: z.enum(["approve", "reject", "cancel", "archive", "recover", "delete"]),
  reason: z.string().max(400).optional().default(""),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAdmin();
    await assertMainAdminOrSensitiveApproval(actor, req.headers.get("x-main-admin-totp"));
    const { id } = await context.params;
    const body = ActionSchema.parse(await req.json());

    if (body.action === "approve") {
      const res = await callRpc<Record<string, unknown>>(
        actor,
        "approve_payout_request",
        {
          p_request_id: id,
          p_idempotency_key: `req-approve:${id}`,
          p_actor_id: actor.id,
        },
        ["payouts", "accounts"]
      );
      await emitRealtimeSignal(["settlements", "payouts", "accounts", "audit"], id, "approve");
      return jsonNoStore(res);
    }

    if (body.action === "delete") {
      if (isLocalDevDbMode()) {
        const res = await queryWithActor<{ id: string; status: string }>(
          { pgRole: "authenticated", userId: actor.id, email: actor.email },
          `DELETE FROM public.payout_requests WHERE id = $1 AND status <> 'approved' RETURNING id, status`,
          [id]
        );
        if (res.rows.length === 0) {
          return jsonNoStore({ error: "Cannot delete an approved settlement payout or missing request" }, 400);
        }
      } else {
        const supabase = await createSupabaseServerClient();
        const { data: existing } = await supabase
          .from("payout_requests")
          .select("status")
          .eq("id", id)
          .single();
        if (!existing || existing.status === "approved") {
          return jsonNoStore({ error: "Cannot delete an approved settlement payout or missing request" }, 400);
        }
        const { error } = await supabase.from("payout_requests").delete().eq("id", id);
        if (error) throw new Error(error.message);
      }

      await writeSystemAudit(actor, "payout_request.delete", "payout_requests", id, null, null);
      await emitRealtimeSignal(["settlements", "payouts", "audit"], id, "delete");
      return jsonNoStore({ ok: true, action: "delete" });
    }

    const nextStatus =
      body.action === "reject"
        ? "rejected"
        : body.action === "cancel"
        ? "cancelled"
        : body.action === "archive"
        ? "archived"
        : "pending_approval";

    if (isLocalDevDbMode()) {
      const res = await queryWithActor<{ id: string }>(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `UPDATE public.payout_requests
         SET status = $1,
             rejection_reason = CASE WHEN $2 <> '' THEN $2 ELSE rejection_reason END,
             updated_at = now()
         WHERE id = $3 AND status <> 'approved'
         RETURNING id`,
        [nextStatus, body.reason.trim(), id]
      );
      if (res.rows.length === 0) {
        return jsonNoStore({ error: "Request not found or already approved" }, 400);
      }
    } else {
      const supabase = await createSupabaseServerClient();
      const updates: Record<string, unknown> = {
        status: nextStatus,
        updated_at: new Date().toISOString(),
      };
      if (body.reason.trim()) updates.rejection_reason = body.reason.trim();
      const { data, error } = await supabase
        .from("payout_requests")
        .update(updates)
        .eq("id", id)
        .neq("status", "approved")
        .select("id")
        .single();
      if (error || !data) {
        return jsonNoStore({ error: error?.message || "Request not found or already approved" }, 400);
      }
    }

    await writeSystemAudit(actor, `payout_request.${body.action}`, "payout_requests", id, null, {
      status: nextStatus,
      reason: body.reason.trim(),
    });
    await emitRealtimeSignal(["settlements", "payouts", "audit"], id, body.action);

    return jsonNoStore({ ok: true, status: nextStatus });
  } catch (err) {
    return handleApiError(err);
  }
}
