import { cache } from "react";
import type { SessionUser } from "@/lib/types";
import { isLocalDevDbMode } from "./runtime";
import { execServiceQuery, queryWithActor } from "./local-pg";
import { createSupabaseAdminClient, createSupabaseServerClient } from "./supabase";
import { broadcastLocalRealtimeSignal } from "./realtime-bus";

/**
 * Broadcast sanitized realtime invalidation topics across BOTH Local SSE and
 * Supabase Cloud Postgres Changes without failing the primary transaction if
 * realtime delivery encounters a transient error.
 */
export async function emitRealtimeSignal(
  topics: string[],
  recordId: string,
  eventType: string
): Promise<void> {
  const uniqueTopics = Array.from(new Set(topics.map((t) => t.trim()).filter(Boolean)));
  if (uniqueTopics.length === 0) return;

  if (isLocalDevDbMode()) {
    for (const topic of uniqueTopics) {
      broadcastLocalRealtimeSignal(topic, recordId, eventType);
    }
    return;
  }

  try {
    const admin = createSupabaseAdminClient();
    await admin.from("realtime_signals").insert(
      uniqueTopics.map((topic) => ({
        topic,
        record_id: recordId,
        event_type: eventType,
      }))
    );
  } catch {
    // Realtime emission is best-effort after commit
  }
}

/**
 * Call a PostgreSQL function using either the authenticated Supabase SSR client
 * (preserving auth.uid() & RLS) or local PGlite with SET LOCAL ROLE authenticated.
 */
export async function callRpc<T>(
  user: SessionUser,
  fnName: string,
  params: Record<string, unknown>,
  signalTopics: string[] = []
): Promise<T> {
  if (isLocalDevDbMode()) {
    const keys = Object.keys(params);
    const placeholders = keys.map((k, idx) => `${k} => $${idx + 1}`).join(", ");
    const sql = `SELECT public.${fnName}(${placeholders}) AS result`;
    const values = keys.map((k) => params[k]);

    const res = await queryWithActor<{ result: T }>(
      {
        pgRole: "authenticated",
        userId: user.id,
        email: user.email,
      },
      sql,
      values
    );

    for (const topic of signalTopics) {
      broadcastLocalRealtimeSignal(topic, "rpc", fnName);
    }

    return res.rows[0]?.result as T;
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc(fnName, params);
  if (error) {
    const err = new Error(error.message) as Error & { code?: string };
    err.code = error.code;
    throw err;
  }
  return data as T;
}

export async function callTableRpc<T extends Record<string, unknown>>(
  user: SessionUser,
  fnName: string,
  params: Record<string, unknown> = {}
): Promise<T[]> {
  if (isLocalDevDbMode()) {
    const keys = Object.keys(params);
    const placeholders = keys.map((k, idx) => `${k} => $${idx + 1}`).join(", ");
    const sql = `SELECT * FROM public.${fnName}(${placeholders})`;
    const values = keys.map((k) => params[k]);
    const res = await queryWithActor<T>(
      { pgRole: "authenticated", userId: user.id, email: user.email },
      sql,
      values
    );
    return res.rows;
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc(fnName, params);
  if (error) {
    const err = new Error(error.message) as Error & { code?: string };
    err.code = error.code;
    throw err;
  }
  return (data ?? []) as T[];
}

const queryCurrenciesCached = cache(async (userId: string, email: string) => {
  if (isLocalDevDbMode()) {
    const res = await queryWithActor<{
      code: string;
      name: string;
      symbol: string;
      decimal_scale: number;
      is_active: boolean;
      is_settlement_base: boolean;
      sort_order: number;
    }>(
      { pgRole: "authenticated", userId, email },
      `SELECT code, name, symbol, decimal_scale, is_active, is_settlement_base, sort_order
       FROM public.currencies ORDER BY sort_order, code`
    );
    return res.rows;
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("currencies")
    .select("code, name, symbol, decimal_scale, is_active, is_settlement_base, sort_order")
    .order("sort_order", { ascending: true });
  if (error) throw new Error(error.message);
  return data ?? [];
});

export async function queryCurrencies(user: SessionUser) {
  return queryCurrenciesCached(user.id, user.email);
}

export async function queryOperationalEntities(user: SessionUser) {
  if (isLocalDevDbMode()) {
    const res = await queryWithActor<{
      id: string;
      name: string;
      role: "merchant" | "trader";
      currency_code: string;
      is_active: boolean;
    }>(
      { pgRole: "authenticated", userId: user.id, email: user.email },
      `SELECT id, name, role, currency_code, is_active
       FROM public.entities
       WHERE archived_at IS NULL
       ORDER BY role, currency_code, name`
    );
    return res.rows;
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("entities")
    .select("id, name, role, currency_code, is_active")
    .is("archived_at", null)
    .order("name", { ascending: true });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function queryAdminEntitiesWithRates(user: SessionUser) {
  if (user.role !== "admin") {
    throw new Error("Forbidden: Admin access required");
  }
  if (isLocalDevDbMode()) {
    const res = await queryWithActor<{
      id: string;
      name: string;
      role: "merchant" | "trader";
      currency_code: string;
      is_active: boolean;
      archived_at: string | null;
      notes: string;
      commission_pct: string;
      flat_fee: string;
      rolling_reserve_pct: string;
    }>(
      { pgRole: "authenticated", userId: user.id, email: user.email },
      `SELECT e.id, e.name, e.role, e.currency_code, e.is_active, e.archived_at, e.notes,
              rs.commission_pct::text, rs.flat_fee::text, rs.rolling_reserve_pct::text
       FROM public.entities e
       JOIN public.rate_schedules rs ON rs.entity_id = e.id
       ORDER BY (e.archived_at IS NOT NULL), e.role, e.currency_code, e.name`
    );
    return res.rows;
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("entities")
    .select("id, name, role, currency_code, is_active, archived_at, notes, rate_schedules(commission_pct, flat_fee, rolling_reserve_pct)")
    .order("name", { ascending: true });
  if (error) throw new Error(error.message);

  return (data ?? []).map((row) => {
    const sched = Array.isArray(row.rate_schedules)
      ? row.rate_schedules[0]
      : (row.rate_schedules as { commission_pct: string; flat_fee: string; rolling_reserve_pct: string } | null);
    return {
      id: row.id,
      name: row.name,
      role: row.role as "merchant" | "trader",
      currency_code: row.currency_code,
      is_active: row.is_active,
      archived_at: (row.archived_at as string | null) ?? null,
      notes: row.notes,
      commission_pct: String(sched?.commission_pct ?? "0"),
      flat_fee: String(sched?.flat_fee ?? "0"),
      rolling_reserve_pct: String(sched?.rolling_reserve_pct ?? "0"),
    };
  });
}

export async function queryDailyFxRates(
  user: SessionUser,
  filters: { dateFrom?: string; dateTo?: string; currency?: string }
) {
  if (isLocalDevDbMode()) {
    const clauses: string[] = [];
    const values: unknown[] = [];
    if (filters.currency) {
      values.push(filters.currency);
      clauses.push(`currency_code = $${values.length}`);
    }
    if (filters.dateFrom) {
      values.push(filters.dateFrom);
      clauses.push(`rate_date >= $${values.length}::date`);
    }
    if (filters.dateTo) {
      values.push(filters.dateTo);
      clauses.push(`rate_date <= $${values.length}::date`);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const res = await queryWithActor<{
      id: string;
      rate_date: string;
      currency_code: string;
      rate_to_usdt: string;
      notes: string;
      updated_at: string;
    }>(
      { pgRole: "authenticated", userId: user.id, email: user.email },
      `SELECT id, rate_date::text, currency_code, rate_to_usdt::text, notes, updated_at
       FROM public.daily_fx_rates ${where}
       ORDER BY rate_date DESC, currency_code ASC
       LIMIT 200`,
      values
    );
    return res.rows;
  }

  const supabase = await createSupabaseServerClient();
  let query = supabase
    .from("daily_fx_rates")
    .select("id, rate_date, currency_code, rate_to_usdt, notes, updated_at")
    .order("rate_date", { ascending: false })
    .order("currency_code", { ascending: true })
    .limit(200);

  if (filters.currency) query = query.eq("currency_code", filters.currency);
  if (filters.dateFrom) query = query.gte("rate_date", filters.dateFrom);
  if (filters.dateTo) query = query.lte("rate_date", filters.dateTo);

  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({
    ...r,
    rate_to_usdt: String(r.rate_to_usdt),
  }));
}

export async function queryDailyFxRevisions(user: SessionUser) {
  if (user.role !== "admin") throw new Error("Forbidden");
  if (isLocalDevDbMode()) {
    const res = await queryWithActor<{
      id: string;
      rate_date: string;
      currency_code: string;
      previous_rate: string | null;
      new_rate: string;
      affected_tx_count: number;
      superseded_override_count: number;
      reason: string;
      changed_at: string;
      changed_by_email: string | null;
    }>(
      { pgRole: "authenticated", userId: user.id, email: user.email },
      `SELECT r.id, r.rate_date::text, r.currency_code, r.previous_rate::text, r.new_rate::text,
              r.affected_tx_count, r.superseded_override_count, r.reason, r.changed_at,
              p.email AS changed_by_email
       FROM public.daily_fx_revisions r
       LEFT JOIN public.profiles p ON p.id = r.changed_by
       ORDER BY r.changed_at DESC
       LIMIT 100`
    );
    return res.rows;
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("daily_fx_revisions")
    .select("id, rate_date, currency_code, previous_rate, new_rate, affected_tx_count, superseded_override_count, reason, changed_at, profiles(email)")
    .order("changed_at", { ascending: false })
    .limit(100);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({
    id: r.id,
    rate_date: r.rate_date,
    currency_code: r.currency_code,
    previous_rate: r.previous_rate !== null ? String(r.previous_rate) : null,
    new_rate: String(r.new_rate),
    affected_tx_count: r.affected_tx_count,
    superseded_override_count: r.superseded_override_count,
    reason: r.reason,
    changed_at: r.changed_at,
    changed_by_email: (r.profiles as { email?: string } | null)?.email ?? null,
  }));
}

export async function queryTransfers(user: SessionUser, includeArchived = false) {
  if (user.role !== "admin") throw new Error("Forbidden");
  if (isLocalDevDbMode()) {
    const res = await queryWithActor<{
      id: string;
      from_account_id: string;
      from_account_name: string;
      to_account_id: string;
      to_account_name: string;
      from_currency: string;
      to_currency: string;
      amount_sent: string;
      conversion_fee: string;
      exchange_rate: string;
      rate_unit_label: string;
      amount_received: string;
      reference: string;
      transferred_at: string;
      notes: string;
      is_reversed: boolean;
      reversal_reason: string;
      archived_at: string | null;
    }>(
      { pgRole: "authenticated", userId: user.id, email: user.email },
      `SELECT t.id, t.from_account_id, fa.name AS from_account_name,
              t.to_account_id, ta.name AS to_account_name,
              t.from_currency, t.to_currency, t.amount_sent::text, t.conversion_fee::text,
              t.exchange_rate::text, t.rate_unit_label, t.amount_received::text,
              t.reference, t.transferred_at, t.notes,
              t.is_reversed, t.reversal_reason, t.archived_at
       FROM public.transfers t
       JOIN public.accounts fa ON fa.id = t.from_account_id
       JOIN public.accounts ta ON ta.id = t.to_account_id
       WHERE ($1::boolean OR t.archived_at IS NULL)
       ORDER BY t.transferred_at DESC
       LIMIT 100`,
      [includeArchived]
    );
    return res.rows;
  }

  const supabase = await createSupabaseServerClient();
  let query = supabase
    .from("transfers")
    .select(
      "id, from_account_id, to_account_id, from_currency, to_currency, amount_sent, conversion_fee, exchange_rate, rate_unit_label, amount_received, reference, transferred_at, notes, is_reversed, reversal_reason, archived_at, from_acc:accounts!transfers_from_account_id_fkey(name), to_acc:accounts!transfers_to_account_id_fkey(name)"
    )
    .order("transferred_at", { ascending: false })
    .limit(100);
  if (!includeArchived) query = query.is("archived_at", null);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({
    id: r.id,
    from_account_id: r.from_account_id,
    from_account_name: (r.from_acc as { name?: string } | null)?.name ?? "",
    to_account_id: r.to_account_id,
    to_account_name: (r.to_acc as { name?: string } | null)?.name ?? "",
    from_currency: r.from_currency,
    to_currency: r.to_currency,
    amount_sent: String(r.amount_sent),
    conversion_fee: String(r.conversion_fee),
    exchange_rate: String(r.exchange_rate),
    rate_unit_label: r.rate_unit_label,
    amount_received: String(r.amount_received),
    reference: r.reference,
    transferred_at: r.transferred_at,
    notes: r.notes,
    is_reversed: Boolean((r as Record<string, unknown>).is_reversed),
    reversal_reason: String((r as Record<string, unknown>).reversal_reason ?? ""),
    archived_at: ((r as Record<string, unknown>).archived_at as string | null) ?? null,
  }));
}

export async function writeSystemAudit(
  actor: SessionUser,
  action: string,
  recordType: string,
  recordId: string,
  oldValue: Record<string, unknown> | null,
  newValue: Record<string, unknown> | null
): Promise<void> {
  if (isLocalDevDbMode()) {
    await execServiceQuery(
      `INSERT INTO public.audit_events (actor_id, actor_email, actor_role, action, record_type, record_id, old_value, new_value)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb)`,
      [
        actor.id,
        actor.email,
        actor.role,
        action,
        recordType,
        recordId,
        oldValue ? JSON.stringify(oldValue) : null,
        newValue ? JSON.stringify(newValue) : null,
      ]
    );
    return;
  }

  const admin = createSupabaseAdminClient();
  await admin.from("audit_events").insert({
    actor_id: actor.id,
    actor_email: actor.email,
    actor_role: actor.role,
    action,
    record_type: recordType,
    record_id: recordId,
    old_value: oldValue,
    new_value: newValue,
  });
}

const getAppSettingsCached = cache(async (userId: string, email: string) => {
  if (isLocalDevDbMode()) {
    const res = await queryWithActor<{
      business_timezone: string;
      rounding_mode: string;
      utr_uniqueness_scope: string;
      default_signed_url_ttl_seconds: number;
    }>(
      { pgRole: "authenticated", userId, email },
      `SELECT business_timezone, rounding_mode, utr_uniqueness_scope, default_signed_url_ttl_seconds
       FROM public.app_settings WHERE id = 1`
    );
    return res.rows[0];
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("app_settings")
    .select("business_timezone, rounding_mode, utr_uniqueness_scope, default_signed_url_ttl_seconds")
    .eq("id", 1)
    .single();
  if (error) throw new Error(error.message);
  return data;
});

export async function getAppSettings(user: SessionUser) {
  return getAppSettingsCached(user.id, user.email);
}
