import { todayBusinessDate } from "@/lib/domain/time";
import {
  callRpc,
  callTableRpc,
  getAppSettings,
  queryAdminEntitiesWithRates,
  queryCurrencies,
  queryDailyFxRates,
  queryDailyFxRevisions,
  queryOperationalEntities,
  queryTransfers,
} from "@/lib/server/db";
import { queryWithActor } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseServerClient } from "@/lib/server/supabase";
import type { AccountView, SessionUser } from "@/lib/types";

export async function fetchDashboardData(
  actor: SessionUser,
  dateFrom: string | null = null,
  dateTo: string | null = null
) {
  const [summary, accounts, settings] = await Promise.all([
    callRpc<Record<string, unknown>>(actor, "get_dashboard_summary", {
      p_date_from: dateFrom,
      p_date_to: dateTo,
      p_actor_id: actor.id,
    }),
    callTableRpc<AccountView & Record<string, unknown>>(actor, "list_accounts_for_actor", {
      p_actor_id: actor.id,
    }),
    getAppSettings(actor),
  ]);

  return {
    ...summary,
    business_timezone: settings?.business_timezone || "Asia/Kolkata",
    accounts: accounts.filter((a) => a.is_active),
  };
}

export async function fetchBankOverviewData(
  actor: SessionUser,
  opts: {
    fxCurrency?: string;
    fxDateFrom?: string;
    fxDateTo?: string;
    includeArchived?: boolean;
  } = {}
) {
  const [currencies, accounts, dailyFx, settings] = await Promise.all([
    queryCurrencies(actor),
    callTableRpc<AccountView & Record<string, unknown>>(actor, "list_accounts_for_actor", {
      p_actor_id: actor.id,
    }),
    queryDailyFxRates(actor, {
      currency: opts.fxCurrency,
      dateFrom: opts.fxDateFrom,
      dateTo: opts.fxDateTo,
    }),
    getAppSettings(actor),
  ]);

  const today = todayBusinessDate(settings?.business_timezone || "Asia/Kolkata");

  if (actor.role !== "admin") {
    return {
      role: actor.role,
      business_today: today,
      currencies,
      accounts,
      dailyFx,
    };
  }

  const includeArchived = Boolean(opts.includeArchived);

  const [entities, transfers, dailyFxRevisions, reconciliation, extraMeta] = await Promise.all([
    queryAdminEntitiesWithRates(actor),
    queryTransfers(actor, includeArchived),
    queryDailyFxRevisions(actor),
    callTableRpc<Record<string, unknown>>(actor, "reconcile_ledger_balances", {
      p_actor_id: actor.id,
    }),
    (async () => {
      let archivedMap = new Map<string, string | null>();
      let accountLimitHistory: Array<{
        id: string;
        account_id: string;
        limit_date: string;
        previous_limit: string;
        new_limit: string;
        reason: string;
        created_at: string;
      }> = [];
      if (isLocalDevDbMode()) {
        const [archRes, histRes] = await Promise.all([
          queryWithActor<{ id: string; archived_at: string | null }>(
            { pgRole: "authenticated", userId: actor.id, email: actor.email },
            `SELECT id, archived_at FROM public.accounts`
          ),
          queryWithActor<{
            id: string;
            account_id: string;
            limit_date: string;
            previous_limit: string;
            new_limit: string;
            reason: string;
            created_at: string;
          }>(
            { pgRole: "authenticated", userId: actor.id, email: actor.email },
            `SELECT id, account_id, limit_date::text AS limit_date, previous_limit::text AS previous_limit,
                    new_limit::text AS new_limit, reason, created_at::text AS created_at
             FROM public.account_daily_limit_history
             ORDER BY limit_date DESC, created_at DESC
             LIMIT 80`
          ),
        ]);
        archivedMap = new Map(archRes.rows.map((r) => [r.id, r.archived_at]));
        accountLimitHistory = histRes.rows;
      } else {
        const supabase = await createSupabaseServerClient();
        const [{ data: archRows }, { data: histRows }] = await Promise.all([
          supabase.from("accounts").select("id, archived_at"),
          supabase
            .from("account_daily_limit_history")
            .select("id, account_id, limit_date, previous_limit, new_limit, reason, created_at")
            .order("limit_date", { ascending: false })
            .order("created_at", { ascending: false })
            .limit(80),
        ]);
        archivedMap = new Map(
          (archRows ?? []).map((r) => [String(r.id), (r.archived_at as string | null) ?? null])
        );
        accountLimitHistory = (histRows ?? []).map((h) => ({
          id: String(h.id),
          account_id: String(h.account_id),
          limit_date: String(h.limit_date),
          previous_limit: String(h.previous_limit),
          new_limit: String(h.new_limit),
          reason: String(h.reason ?? ""),
          created_at: String(h.created_at),
        }));
      }
      return { archivedMap, accountLimitHistory };
    })(),
  ]);

  const adminAccounts = accounts.map((a) => ({
    ...a,
    archived_at: extraMeta.archivedMap.get(a.id) ?? null,
  }));

  return {
    role: actor.role,
    business_today: today,
    currencies,
    accounts: adminAccounts,
    dailyFx,
    entities,
    transfers,
    dailyFxRevisions,
    reconciliation,
    accountLimitHistory: extraMeta.accountLimitHistory,
  };
}

export async function fetchDataEntryBootstrapData(actor: SessionUser) {
  const [currencies, accounts, settings, entities] = await Promise.all([
    queryCurrencies(actor),
    callTableRpc<AccountView & Record<string, unknown>>(actor, "list_accounts_for_actor", {
      p_actor_id: actor.id,
    }),
    getAppSettings(actor),
    actor.role === "admin"
      ? queryAdminEntitiesWithRates(actor)
      : queryOperationalEntities(actor),
  ]);

  const today = todayBusinessDate(settings?.business_timezone || "Asia/Kolkata");

  return {
    role: actor.role,
    business_today: today,
    timezone: settings?.business_timezone || "Asia/Kolkata",
    currencies: currencies.filter((c) => c.is_active),
    accounts: accounts.filter((a) => a.is_active),
    entities: entities.filter((e) => e.is_active),
  };
}

export async function fetchTransactionsPageData(
  actor: SessionUser,
  opts: {
    search?: string;
    dateFrom?: string | null;
    dateTo?: string | null;
    currency?: string;
    status?: string;
    reconciliationTag?: string;
    page?: number;
    pageSize?: number;
    includeArchived?: boolean;
  } = {}
) {
  const result = await callRpc<Record<string, unknown>>(actor, "get_transactions_page", {
    p_search: opts.search ?? "",
    p_date_from: opts.dateFrom ?? null,
    p_date_to: opts.dateTo ?? null,
    p_currency: opts.currency ?? "",
    p_status: opts.status ?? "",
    p_reconciliation_tag: opts.reconciliationTag ?? "",
    p_page: opts.page ?? 1,
    p_page_size: opts.pageSize ?? 15,
    p_actor_id: actor.id,
    p_include_archived: actor.role === "admin" && Boolean(opts.includeArchived),
  });
  return { ...result, role: actor.role };
}

export async function fetchProfitReportData(
  actor: SessionUser,
  opts: {
    dateFrom?: string | null;
    dateTo?: string | null;
    currency?: string;
    merchantId?: string | null;
    traderId?: string | null;
  } = {}
) {
  const [report, currencies, entities] = await Promise.all([
    callRpc<Record<string, unknown>>(actor, "get_profit_report", {
      p_date_from: opts.dateFrom ?? null,
      p_date_to: opts.dateTo ?? null,
      p_currency: opts.currency ?? "",
      p_merchant_id: opts.merchantId ?? null,
      p_trader_id: opts.traderId ?? null,
      p_actor_id: actor.id,
    }),
    queryCurrencies(actor),
    queryAdminEntitiesWithRates(actor),
  ]);

  return {
    ...report,
    currencies: currencies.filter((c) => c.is_active),
    entities,
  };
}

export async function fetchDisputesPageData(
  actor: SessionUser,
  opts: {
    dateFrom?: string | null;
    dateTo?: string | null;
    disputeType?: string;
    status?: string;
    includeArchived?: boolean;
  } = {}
) {
  const [data, currencies] = await Promise.all([
    callRpc<Record<string, unknown>>(actor, "get_disputes_and_ratios", {
      p_date_from: opts.dateFrom ?? null,
      p_date_to: opts.dateTo ?? null,
      p_dispute_type: opts.disputeType ?? "",
      p_status: opts.status ?? "",
      p_actor_id: actor.id,
      p_include_archived: actor.role === "admin" && Boolean(opts.includeArchived),
    }),
    queryCurrencies(actor),
  ]);

  return {
    ...data,
    currencies: currencies.map((c) => ({ code: c.code, decimal_scale: c.decimal_scale })),
    role: actor.role,
  };
}
