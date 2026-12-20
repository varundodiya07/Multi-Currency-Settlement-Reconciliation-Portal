import { NextRequest } from "next/server";
import { z } from "zod";
import { normalizeUtr } from "@/lib/domain/utr";
import { requirePanelUser } from "@/lib/server/auth";
import { callRpc, queryCurrencies } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { execServiceQuery } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseAdminClient } from "@/lib/server/supabase";

const CreateDisputeSchema = z.object({
  transactionId: z.string().uuid(),
  disputeType: z.enum(["chargeback", "customer_refund"]),
  amount: z.string().trim().regex(/^\d+(\.\d+)?$/),
  penaltyFee: z.string().trim().regex(/^\d+(\.\d+)?$/).optional().default("0"),
  responseDeadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  notes: z.string().max(500).optional().default(""),
  proofFileId: z.string().uuid().nullable().optional(),
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const actor = await requirePanelUser("chargeback");
    const { searchParams } = new URL(req.url);
    const searchCleared = searchParams.get("searchCleared")?.trim();

    if (searchCleared !== undefined) {
      const q = searchCleared.trim();
      const qNorm = normalizeUtr(q);

      if (isLocalDevDbMode()) {
        const res = await execServiceQuery<Record<string, unknown>>(
          `SELECT t.id, t.utr, t.business_date, t.currency_code, t.gross_amount::text,
                  m.name AS merchant_name, tr.name AS trader_name, a.name AS account_name
           FROM public.transactions t
           JOIN public.entities m ON m.id = t.merchant_id
           JOIN public.entities tr ON tr.id = t.trader_id
           JOIN public.accounts a ON a.id = t.account_id
           WHERE t.status = 'cleared'
             AND NOT EXISTS (
               SELECT 1 FROM public.disputes d
               WHERE d.transaction_id = t.id AND d.financial_applied = true
             )
             AND ($1 = '' OR t.utr ILIKE '%' || $1 || '%' OR t.utr_normalized ILIKE '%' || $2 || '%' OR m.name ILIKE '%' || $1 || '%')
           ORDER BY t.occurred_at DESC
           LIMIT 20`,
          [q, qNorm]
        );
        return jsonNoStore({ clearedTransactions: res.rows });
      }

      const admin = createSupabaseAdminClient();
      let query = admin
        .from("transactions")
        .select(
          "id, utr, business_date, currency_code, gross_amount, merchant:entities!transactions_merchant_id_fkey(name), trader:entities!transactions_trader_id_fkey(name), account:accounts!transactions_account_id_fkey(name)"
        )
        .eq("status", "cleared")
        .order("occurred_at", { ascending: false })
        .limit(25);

      if (q) {
        query = query.ilike("utr", `%${q}%`);
      }

      const { data: txRows, error } = await query;
      if (error) throw new Error(error.message);

      const { data: activeDisputes } = await admin
        .from("disputes")
        .select("transaction_id")
        .eq("financial_applied", true);
      const activeSet = new Set((activeDisputes ?? []).map((d) => d.transaction_id));

      const filtered = (txRows ?? [])
        .filter((t) => !activeSet.has(t.id))
        .map((t) => ({
          id: t.id,
          utr: t.utr,
          business_date: t.business_date,
          currency_code: t.currency_code,
          gross_amount: String(t.gross_amount),
          merchant_name: (t.merchant as { name?: string } | null)?.name ?? "",
          trader_name: (t.trader as { name?: string } | null)?.name ?? "",
          account_name: (t.account as { name?: string } | null)?.name ?? "",
        }));

      return jsonNoStore({ clearedTransactions: filtered });
    }

    const dateFrom = searchParams.get("dateFrom")?.trim() || null;
    const dateTo = searchParams.get("dateTo")?.trim() || null;
    const disputeType = searchParams.get("disputeType")?.trim() || "";
    const status = searchParams.get("status")?.trim() || "";
    const includeArchived =
      actor.role === "admin" && searchParams.get("includeArchived") === "1";

    const [data, currencies] = await Promise.all([
      callRpc<Record<string, unknown>>(actor, "get_disputes_and_ratios", {
        p_date_from: dateFrom,
        p_date_to: dateTo,
        p_dispute_type: disputeType,
        p_status: status,
        p_actor_id: actor.id,
        p_include_archived: includeArchived,
      }),
      queryCurrencies(actor),
    ]);

    return jsonNoStore({
      ...data,
      currencies: currencies.map((c) => ({ code: c.code, decimal_scale: c.decimal_scale })),
      role: actor.role,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requirePanelUser("chargeback");
    const body = CreateDisputeSchema.parse(await req.json());

    const dispute = await callRpc<Record<string, unknown>>(
      actor,
      "create_dispute",
      {
        p_transaction_id: body.transactionId,
        p_dispute_type: body.disputeType,
        p_amount: body.amount,
        p_penalty_fee: body.penaltyFee,
        p_response_deadline: body.responseDeadline ?? null,
        p_notes: body.notes,
        p_proof_file_id: body.proofFileId ?? null,
        p_idempotency_key: body.idempotencyKey ?? null,
        p_actor_id: actor.id,
      },
      ["disputes", "transactions", "accounts"]
    );

    return jsonNoStore({ dispute }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
