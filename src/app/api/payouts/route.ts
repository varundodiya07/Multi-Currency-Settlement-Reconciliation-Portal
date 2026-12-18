import { NextRequest } from "next/server";
import { z } from "zod";
import { DEFAULT_TIMEZONE, businessDateFromInput } from "@/lib/domain/time";
import { assertMainAdminOrSensitiveApproval, requireAdmin } from "@/lib/server/auth";
import { callRpc, getAppSettings } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { queryWithActor } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseServerClient } from "@/lib/server/supabase";

const PayoutSchema = z.object({
  recipientRole: z.enum(["merchant", "trader"]),
  entityId: z.string().uuid(),
  currencyCode: z.string().trim().min(3).max(6),
  accountId: z.string().uuid(),
  amount: z.string().trim().regex(/^\d+(\.\d+)?$/, "Enter a valid positive amount"),
  reference: z.string().trim().min(1).max(120),
  paidAt: z.string().trim().min(8),
  notes: z.string().max(500).optional().default(""),
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const actor = await requireAdmin();
    const { searchParams } = new URL(req.url);
    const search = searchParams.get("q")?.trim() || "";
    const currency = searchParams.get("currency")?.trim() || "";
    const recipientRole = searchParams.get("recipientRole")?.trim() || "";
    const dateFrom = searchParams.get("dateFrom")?.trim() || null;
    const dateTo = searchParams.get("dateTo")?.trim() || null;
    const page = Math.max(1, Number(searchParams.get("page") || "1"));
    const pageSize = Math.min(100, Math.max(5, Number(searchParams.get("pageSize") || "20")));
    const includeArchived = searchParams.get("includeArchived") === "1";

    if (isLocalDevDbMode()) {
      const clauses: string[] = [];
      const vals: unknown[] = [];

      if (!includeArchived) {
        clauses.push(`p.archived_at IS NULL`);
      }

      if (search) {
        vals.push(search);
        clauses.push(`(p.reference ILIKE '%' || $${vals.length} || '%' OR e.name ILIKE '%' || $${vals.length} || '%' OR a.name ILIKE '%' || $${vals.length} || '%')`);
      }
      if (currency) {
        vals.push(currency);
        clauses.push(`p.currency_code = $${vals.length}`);
      }
      if (recipientRole) {
        vals.push(recipientRole);
        clauses.push(`p.recipient_role = $${vals.length}`);
      }
      if (dateFrom) {
        vals.push(dateFrom);
        clauses.push(`p.business_date >= $${vals.length}::date`);
      }
      if (dateTo) {
        vals.push(dateTo);
        clauses.push(`p.business_date <= $${vals.length}::date`);
      }

      const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
      const offset = (page - 1) * pageSize;

      const countRes = await queryWithActor<{ count: string }>(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `SELECT COUNT(*)::text AS count
         FROM public.payouts p
         JOIN public.entities e ON e.id = p.entity_id
         JOIN public.accounts a ON a.id = p.account_id
         ${where}`,
        vals
      );

      const rowsRes = await queryWithActor<Record<string, unknown>>(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `SELECT p.id, p.recipient_role, p.entity_id, e.name AS entity_name,
                p.currency_code, c.decimal_scale, p.account_id, a.name AS account_name,
                p.amount::text, p.reference, p.paid_at, p.business_date::text, p.notes,
                p.is_reversed, p.reversed_at, p.reversal_reason, p.archived_at, p.created_at
         FROM public.payouts p
         JOIN public.entities e ON e.id = p.entity_id
         JOIN public.accounts a ON a.id = p.account_id
         JOIN public.currencies c ON c.code = p.currency_code
         ${where}
         ORDER BY p.paid_at DESC, p.created_at DESC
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
      .from("payouts")
      .select(
        "id, recipient_role, entity_id, currency_code, account_id, amount, reference, paid_at, business_date, notes, is_reversed, reversed_at, reversal_reason, archived_at, created_at, entities(name), accounts(name), currencies(decimal_scale)",
        { count: "exact" }
      )
      .order("paid_at", { ascending: false })
      .range((page - 1) * pageSize, page * pageSize - 1);

    if (!includeArchived) query = query.is("archived_at", null);

    if (currency) query = query.eq("currency_code", currency);
    if (recipientRole) query = query.eq("recipient_role", recipientRole);
    if (dateFrom) query = query.gte("business_date", dateFrom);
    if (dateTo) query = query.lte("business_date", dateTo);
    if (search) query = query.ilike("reference", `%${search}%`);

    const { data, count, error } = await query;
    if (error) throw new Error(error.message);

    return jsonNoStore({
      rows: (data ?? []).map((r) => ({
        id: r.id,
        recipient_role: r.recipient_role,
        entity_id: r.entity_id,
        entity_name: (r.entities as { name?: string } | null)?.name ?? "",
        currency_code: r.currency_code,
        decimal_scale: (r.currencies as { decimal_scale?: number } | null)?.decimal_scale ?? 2,
        account_id: r.account_id,
        account_name: (r.accounts as { name?: string } | null)?.name ?? "",
        amount: String(r.amount),
        reference: r.reference,
        paid_at: r.paid_at,
        business_date: r.business_date,
        notes: r.notes,
        is_reversed: Boolean((r as Record<string, unknown>).is_reversed),
        reversed_at: ((r as Record<string, unknown>).reversed_at as string | null) ?? null,
        reversal_reason: String((r as Record<string, unknown>).reversal_reason ?? ""),
        archived_at: ((r as Record<string, unknown>).archived_at as string | null) ?? null,
        created_at: r.created_at,
      })),
      total_count: count ?? 0,
      page,
      page_size: pageSize,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireAdmin();
    await assertMainAdminOrSensitiveApproval(actor, req.headers.get("x-main-admin-totp"));
    const body = PayoutSchema.parse(await req.json());
    const settings = await getAppSettings(actor);
    const { occurredAtIso, businessDate } = businessDateFromInput(
      body.paidAt,
      settings?.business_timezone || DEFAULT_TIMEZONE
    );

    const result = await callRpc<Record<string, unknown>>(
      actor,
      "record_payout",
      {
        p_recipient_role: body.recipientRole,
        p_entity_id: body.entityId,
        p_currency_code: body.currencyCode,
        p_account_id: body.accountId,
        p_amount: body.amount,
        p_reference: body.reference,
        p_paid_at: occurredAtIso,
        p_business_date: businessDate,
        p_notes: body.notes,
        p_idempotency_key: body.idempotencyKey ?? null,
        p_actor_id: actor.id,
      },
      ["payouts", "accounts"]
    );

    return jsonNoStore(result, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
