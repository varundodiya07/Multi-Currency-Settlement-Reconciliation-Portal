import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { z } from "zod";
import { DEFAULT_TIMEZONE, businessDateFromInput } from "@/lib/domain/time";
import { requireAdmin } from "@/lib/server/auth";
import { callRpc, getAppSettings, writeSystemAudit } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { queryWithActor } from "@/lib/server/local-pg";
import { broadcastLocalRealtimeSignal } from "@/lib/server/realtime-bus";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseServerClient } from "@/lib/server/supabase";

const ItemSchema = z.object({
  recipientRole: z.enum(["merchant", "trader"]),
  entityId: z.string().uuid(),
  currencyCode: z.string().trim().min(3).max(6),
  accountId: z.string().uuid(),
  amount: z.string().trim().regex(/^\d+(\.\d+)?$/),
  reference: z.string().trim().min(1).max(120),
  paidAt: z.string().trim().min(8),
  notes: z.string().max(500).optional().default(""),
});

const CreateSettlementBatchSchema = z.object({
  items: z.array(ItemSchema).min(1).max(50),
  autoApprove: z.boolean().optional().default(false),
});

export async function GET(req: NextRequest) {
  try {
    const actor = await requireAdmin();
    const { searchParams } = new URL(req.url);
    const includeArchived = searchParams.get("includeArchived") === "1";

    if (isLocalDevDbMode()) {
      const res = await queryWithActor<Record<string, unknown>>(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `SELECT r.id, r.recipient_role, r.entity_id, e.name AS entity_name,
                r.currency_code, c.decimal_scale, r.account_id, a.name AS account_name,
                r.amount::text, r.reference, r.paid_at, r.business_date::text, r.notes,
                r.batch_id, r.status, r.rejection_reason, r.payout_id, r.created_at,
                rp.email AS requested_by_email, ap.email AS approved_by_email
         FROM public.payout_requests r
         JOIN public.entities e ON e.id = r.entity_id
         JOIN public.accounts a ON a.id = r.account_id
         JOIN public.currencies c ON c.code = r.currency_code
         LEFT JOIN public.profiles rp ON rp.id = r.requested_by
         LEFT JOIN public.profiles ap ON ap.id = r.approved_by
         WHERE ($1::boolean OR r.status <> 'archived')
         ORDER BY (r.status = 'pending_approval') DESC, r.created_at DESC
         LIMIT 100`,
        [includeArchived]
      );
      return jsonNoStore({ requests: res.rows });
    }

    const supabase = await createSupabaseServerClient();
    let q = supabase
      .from("payout_requests")
      .select(
        "id, recipient_role, entity_id, currency_code, account_id, amount, reference, paid_at, business_date, notes, batch_id, status, rejection_reason, payout_id, created_at, entities(name), accounts(name), currencies(decimal_scale)"
      )
      .order("created_at", { ascending: false })
      .limit(100);
    if (!includeArchived) q = q.neq("status", "archived");

    const { data, error } = await q;
    if (error) throw new Error(error.message);

    return jsonNoStore({
      requests: (data ?? []).map((r) => ({
        ...r,
        amount: String(r.amount),
        entity_name: (r.entities as { name?: string } | null)?.name ?? "",
        account_name: (r.accounts as { name?: string } | null)?.name ?? "",
        decimal_scale: (r.currencies as { decimal_scale?: number } | null)?.decimal_scale ?? 2,
        requested_by_email: null,
        approved_by_email: null,
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireAdmin();
    const body = CreateSettlementBatchSchema.parse(await req.json());
    const settings = await getAppSettings(actor);
    const tz = settings?.business_timezone || DEFAULT_TIMEZONE;
    const batchId = body.items.length > 1 ? crypto.randomUUID() : null;

    const results: Array<{ id: string; reference: string; status: string; error?: string }> = [];

    for (const item of body.items) {
      const { occurredAtIso, businessDate } = businessDateFromInput(item.paidAt, tz);
      let reqId = "";

      if (isLocalDevDbMode()) {
        const ins = await queryWithActor<{ id: string }>(
          { pgRole: "authenticated", userId: actor.id, email: actor.email },
          `INSERT INTO public.payout_requests (
             recipient_role, entity_id, currency_code, account_id, amount, reference,
             paid_at, business_date, notes, batch_id, requested_by, status
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'pending_approval')
           RETURNING id`,
          [
            item.recipientRole,
            item.entityId,
            item.currencyCode,
            item.accountId,
            item.amount,
            item.reference,
            occurredAtIso,
            businessDate,
            item.notes,
            batchId,
            actor.id,
          ]
        );
        reqId = ins.rows[0]?.id ?? "";
      } else {
        const supabase = await createSupabaseServerClient();
        const { data, error } = await supabase
          .from("payout_requests")
          .insert({
            recipient_role: item.recipientRole,
            entity_id: item.entityId,
            currency_code: item.currencyCode,
            account_id: item.accountId,
            amount: item.amount,
            reference: item.reference,
            paid_at: occurredAtIso,
            business_date: businessDate,
            notes: item.notes,
            batch_id: batchId,
            requested_by: actor.id,
            status: "pending_approval",
          })
          .select("id")
          .single();
        if (error || !data) throw new Error(error?.message || "Failed to queue settlement");
        reqId = data.id;
      }

      await writeSystemAudit(actor, "payout_request.create", "payout_requests", reqId, null, {
        reference: item.reference,
        amount: item.amount,
        currency_code: item.currencyCode,
        batch_id: batchId,
      });

      if (body.autoApprove) {
        try {
          await callRpc(
            actor,
            "approve_payout_request",
            { p_request_id: reqId, p_idempotency_key: `batch:${reqId}`, p_actor_id: actor.id },
            ["payouts", "accounts"]
          );
          results.push({ id: reqId, reference: item.reference, status: "approved" });
        } catch (err) {
          results.push({
            id: reqId,
            reference: item.reference,
            status: "pending_approval",
            error: err instanceof Error ? err.message : "Approval failed",
          });
        }
      } else {
        results.push({ id: reqId, reference: item.reference, status: "pending_approval" });
      }
    }

    if (isLocalDevDbMode()) {
      broadcastLocalRealtimeSignal("payouts", "batch", "payout_request");
    }

    return jsonNoStore({ batchId, results }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
