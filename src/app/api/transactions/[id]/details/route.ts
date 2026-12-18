import { NextRequest } from "next/server";
import { requireAdmin } from "@/lib/server/auth";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { queryWithActor } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseAdminClient, createSupabaseServerClient } from "@/lib/server/supabase";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAdmin();
    const { id } = await context.params;

    if (isLocalDevDbMode()) {
      const txRes = await queryWithActor<Record<string, unknown>>(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `SELECT t.id, t.occurred_at, t.business_date::text, t.currency_code, t.utr, t.utr_normalized,
                t.sender_name, t.receiver_name, t.gross_amount::text,
                t.merchant_pct::text, t.merchant_flat_fee::text, t.merchant_fee::text,
                t.trader_pct::text, t.trader_flat_fee::text, t.trader_cost::text,
                t.local_net_profit::text, t.net_merchant_settlement::text,
                t.rolling_reserve_pct::text, t.indicative_reserve_amount::text,
                t.applied_fx_rate::text, t.fx_source_date::text, t.fx_is_fallback,
                t.fx_is_manual_override, t.fx_override_reason,
                t.usdt_gross::text, t.usdt_net_profit::text, t.effective_spread_pct::text,
                t.status, t.originally_cleared_at, t.reconciliation_tag,
                t.receipt_file_id, t.void_reason, t.voided_at, t.created_at, t.updated_at,
                a.name AS account_name, m.name AS merchant_name, tr.name AS trader_name,
                cp.email AS created_by_email, vp.email AS voided_by_email
         FROM public.transactions t
         JOIN public.accounts a ON a.id = t.account_id
         JOIN public.entities m ON m.id = t.merchant_id
         JOIN public.entities tr ON tr.id = t.trader_id
         LEFT JOIN public.profiles cp ON cp.id = t.created_by
         LEFT JOIN public.profiles vp ON vp.id = t.voided_by
         WHERE t.id = $1::uuid
         LIMIT 1`,
        [id]
      );
      const tx = txRes.rows[0];
      if (!tx) return jsonNoStore({ error: "Transaction not found" }, 404);

      const [fxHistRes, dispRes, auditRes] = await Promise.all([
        queryWithActor<Record<string, unknown>>(
          { pgRole: "authenticated", userId: actor.id, email: actor.email },
          `SELECT h.id, h.previous_fx_rate::text, h.new_fx_rate::text,
                  h.previous_is_manual_override, h.previous_override_reason,
                  h.previous_usdt_profit::text, h.new_usdt_profit::text,
                  h.trigger_source, h.changed_at, p.email AS changed_by_email
           FROM public.transaction_fx_history h
           LEFT JOIN public.profiles p ON p.id = h.changed_by
           WHERE h.transaction_id = $1::uuid
           ORDER BY h.changed_at DESC`,
          [id]
        ),
        queryWithActor<Record<string, unknown>>(
          { pgRole: "authenticated", userId: actor.id, email: actor.email },
          `SELECT id, dispute_type, amount::text, penalty_fee::text, total_deduction::text,
                  proof_file_id, response_deadline::text, notes, status, financial_applied,
                  reversed_at, created_at
           FROM public.disputes
           WHERE transaction_id = $1::uuid
           ORDER BY created_at DESC`,
          [id]
        ),
        queryWithActor<Record<string, unknown>>(
          { pgRole: "authenticated", userId: actor.id, email: actor.email },
          `SELECT id, actor_email, actor_role, action, old_value, new_value, created_at
           FROM public.audit_events
           WHERE record_id = $1
           ORDER BY created_at DESC
           LIMIT 30`,
          [id]
        ),
      ]);

      const disputeIds = dispRes.rows.map((d) => String(d.id));
      const allSourceIds = [id, ...disputeIds];

      const postingsRes = await queryWithActor<Record<string, unknown>>(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `SELECT lp.id, lp.operation_id, lp.source_type, lp.source_id, lp.currency_code,
                lp.bucket, lp.signed_amount::text, lp.reversed_posting_id, lp.created_at,
                a.name AS account_name, e.name AS entity_name
         FROM public.ledger_postings lp
         LEFT JOIN public.accounts a ON a.id = lp.account_id
         LEFT JOIN public.entities e ON e.id = lp.entity_id
         WHERE lp.source_id = ANY($1::uuid[])
         ORDER BY lp.created_at ASC, lp.id ASC`,
        [allSourceIds]
      );

      return jsonNoStore({
        transaction: tx,
        fxHistory: fxHistRes.rows,
        ledgerPostings: postingsRes.rows,
        disputes: dispRes.rows,
        auditEvents: auditRes.rows,
      });
    }

    const supabase = await createSupabaseServerClient();
    const admin = createSupabaseAdminClient();

    const { data: tx, error: txErr } = await supabase
      .from("transactions")
      .select(
        "*, account:accounts!transactions_account_id_fkey(name), merchant:entities!transactions_merchant_id_fkey(name), trader:entities!transactions_trader_id_fkey(name)"
      )
      .eq("id", id)
      .single();

    if (txErr || !tx) {
      return jsonNoStore({ error: "Transaction not found" }, 404);
    }

    const [fxHistRes, dispRes, auditRes] = await Promise.all([
      supabase
        .from("transaction_fx_history")
        .select("*")
        .eq("transaction_id", id)
        .order("changed_at", { ascending: false }),
      supabase
        .from("disputes")
        .select("*")
        .eq("transaction_id", id)
        .order("created_at", { ascending: false }),
      supabase
        .from("audit_events")
        .select("id, actor_email, actor_role, action, old_value, new_value, created_at")
        .eq("record_id", id)
        .order("created_at", { ascending: false })
        .limit(30),
    ]);

    const disputeIds = (dispRes.data ?? []).map((d) => String(d.id));
    const allSourceIds = [id, ...disputeIds];

    const [postingsRes, profilesRes] = await Promise.all([
      supabase
        .from("ledger_postings")
        .select("*, accounts(name), entities(name)")
        .in("source_id", allSourceIds)
        .order("created_at", { ascending: true }),
      admin.from("profiles").select("id, email"),
    ]);

    const emailMap = new Map(
      (profilesRes.data ?? []).map((p) => [String(p.id), String(p.email)])
    );

    return jsonNoStore({
      transaction: {
        ...tx,
        gross_amount: String(tx.gross_amount),
        merchant_pct: String(tx.merchant_pct),
        merchant_flat_fee: String(tx.merchant_flat_fee),
        merchant_fee: String(tx.merchant_fee),
        trader_pct: String(tx.trader_pct),
        trader_flat_fee: String(tx.trader_flat_fee),
        trader_cost: String(tx.trader_cost),
        local_net_profit: String(tx.local_net_profit),
        net_merchant_settlement: String(tx.net_merchant_settlement),
        rolling_reserve_pct: String(tx.rolling_reserve_pct),
        indicative_reserve_amount: String(tx.indicative_reserve_amount),
        applied_fx_rate: String(tx.applied_fx_rate),
        usdt_gross: String(tx.usdt_gross),
        usdt_net_profit: String(tx.usdt_net_profit),
        effective_spread_pct: String(tx.effective_spread_pct),
        account_name: (tx.account as { name?: string } | null)?.name ?? "",
        merchant_name: (tx.merchant as { name?: string } | null)?.name ?? "",
        trader_name: (tx.trader as { name?: string } | null)?.name ?? "",
        created_by_email: tx.created_by ? emailMap.get(String(tx.created_by)) ?? null : null,
        voided_by_email: tx.voided_by ? emailMap.get(String(tx.voided_by)) ?? null : null,
      },
      fxHistory: (fxHistRes.data ?? []).map((h) => ({
        ...h,
        previous_fx_rate: h.previous_fx_rate !== null ? String(h.previous_fx_rate) : null,
        new_fx_rate: String(h.new_fx_rate),
        previous_usdt_profit: h.previous_usdt_profit !== null ? String(h.previous_usdt_profit) : null,
        new_usdt_profit: String(h.new_usdt_profit),
        changed_by_email: h.changed_by ? emailMap.get(String(h.changed_by)) ?? null : null,
      })),
      ledgerPostings: (postingsRes.data ?? []).map((lp) => ({
        ...lp,
        signed_amount: String(lp.signed_amount),
        account_name: (lp.accounts as { name?: string } | null)?.name ?? null,
        entity_name: (lp.entities as { name?: string } | null)?.name ?? null,
      })),
      disputes: (dispRes.data ?? []).map((d) => ({
        ...d,
        amount: String(d.amount),
        penalty_fee: String(d.penalty_fee),
        total_deduction: String(d.total_deduction),
      })),
      auditEvents: auditRes.data ?? [],
    });
  } catch (err) {
    return handleApiError(err);
  }
}
