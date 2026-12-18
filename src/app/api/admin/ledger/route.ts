import { NextRequest } from "next/server";
import { requireAdmin } from "@/lib/server/auth";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { queryWithActor } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseServerClient } from "@/lib/server/supabase";

export async function GET(req: NextRequest) {
  try {
    const actor = await requireAdmin();
    const { searchParams } = new URL(req.url);
    const currency = searchParams.get("currency")?.trim() || "";
    const bucket = searchParams.get("bucket")?.trim() || "";
    const sourceType = searchParams.get("sourceType")?.trim() || "";
    const accountId = searchParams.get("accountId")?.trim() || "";
    const page = Math.max(1, Number(searchParams.get("page") || "1"));
    const pageSize = Math.min(100, Math.max(10, Number(searchParams.get("pageSize") || "25")));

    if (isLocalDevDbMode()) {
      const clauses: string[] = [];
      const vals: unknown[] = [];

      if (currency) {
        vals.push(currency);
        clauses.push(`lp.currency_code = $${vals.length}`);
      }
      if (bucket) {
        vals.push(bucket);
        clauses.push(`lp.bucket = $${vals.length}`);
      }
      if (sourceType) {
        vals.push(sourceType);
        clauses.push(`lp.source_type = $${vals.length}`);
      }
      if (accountId) {
        vals.push(accountId);
        clauses.push(`lp.account_id = $${vals.length}::uuid`);
      }

      const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
      const offset = (page - 1) * pageSize;

      const countRes = await queryWithActor<{ count: string }>(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `SELECT COUNT(*)::text AS count FROM public.ledger_postings lp ${where}`,
        vals
      );

      const rowsRes = await queryWithActor<Record<string, unknown>>(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `SELECT lp.id, lp.operation_id, lp.source_type, lp.source_id, lp.currency_code,
                c.decimal_scale, lp.bucket, lp.signed_amount::text, lp.reversed_posting_id,
                lp.created_at, a.name AS account_name, e.name AS entity_name,
                p.email AS created_by_email
         FROM public.ledger_postings lp
         JOIN public.currencies c ON c.code = lp.currency_code
         LEFT JOIN public.accounts a ON a.id = lp.account_id
         LEFT JOIN public.entities e ON e.id = lp.entity_id
         LEFT JOIN public.profiles p ON p.id = lp.created_by
         ${where}
         ORDER BY lp.created_at DESC, lp.id DESC
         LIMIT $${vals.length + 1} OFFSET $${vals.length + 2}`,
        [...vals, pageSize, offset]
      );

      return jsonNoStore({
        rows: rowsRes.rows,
        total_count: Number(countRes.rows[0]?.count ?? "0"),
        page,
        page_size: pageSize,
      });
    }

    const supabase = await createSupabaseServerClient();
    let query = supabase
      .from("ledger_postings")
      .select(
        "id, operation_id, source_type, source_id, currency_code, bucket, signed_amount, reversed_posting_id, created_at, accounts(name), entities(name), currencies(decimal_scale)",
        { count: "exact" }
      )
      .order("created_at", { ascending: false })
      .range((page - 1) * pageSize, page * pageSize - 1);

    if (currency) query = query.eq("currency_code", currency);
    if (bucket) query = query.eq("bucket", bucket);
    if (sourceType) query = query.eq("source_type", sourceType);
    if (accountId) query = query.eq("account_id", accountId);

    const { data, count, error } = await query;
    if (error) throw new Error(error.message);

    return jsonNoStore({
      rows: (data ?? []).map((r) => ({
        id: r.id,
        operation_id: r.operation_id,
        source_type: r.source_type,
        source_id: r.source_id,
        currency_code: r.currency_code,
        decimal_scale: (r.currencies as { decimal_scale?: number } | null)?.decimal_scale ?? 2,
        bucket: r.bucket,
        signed_amount: String(r.signed_amount),
        reversed_posting_id: r.reversed_posting_id,
        created_at: r.created_at,
        account_name: (r.accounts as { name?: string } | null)?.name ?? null,
        entity_name: (r.entities as { name?: string } | null)?.name ?? null,
        created_by_email: null,
      })),
      total_count: count ?? 0,
      page,
      page_size: pageSize,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
