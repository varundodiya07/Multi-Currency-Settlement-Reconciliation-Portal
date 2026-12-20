import { NextRequest } from "next/server";
import { todayBusinessDate } from "@/lib/domain/time";
import { requirePanelUser } from "@/lib/server/auth";
import {
  callTableRpc,
  getAppSettings,
  queryAdminEntitiesWithRates,
  queryCurrencies,
  queryDailyFxRates,
  queryDailyFxRevisions,
  queryTransfers,
} from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { queryWithActor } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseServerClient } from "@/lib/server/supabase";
import type { AccountView } from "@/lib/types";

export async function GET(req: NextRequest) {
  try {
    const actor = await requirePanelUser("bank");
    const { searchParams } = new URL(req.url);
    const fxCurrency = searchParams.get("fxCurrency")?.trim() || undefined;
    const fxDateFrom = searchParams.get("fxDateFrom")?.trim() || undefined;
    const fxDateTo = searchParams.get("fxDateTo")?.trim() || undefined;

    const [currencies, accounts, dailyFx, settings] = await Promise.all([
      queryCurrencies(actor),
      callTableRpc<AccountView & Record<string, unknown>>(actor, "list_accounts_for_actor", {
        p_actor_id: actor.id,
      }),
      queryDailyFxRates(actor, {
        currency: fxCurrency,
        dateFrom: fxDateFrom,
        dateTo: fxDateTo,
      }),
      getAppSettings(actor),
    ]);

    const today = todayBusinessDate(settings?.business_timezone || "Asia/Kolkata");

    if (actor.role !== "admin") {
      // Staff strictly sees masked bank balances, currencies, and read-only daily FX status
      return jsonNoStore({
        role: actor.role,
        business_today: today,
        currencies,
        accounts,
        dailyFx,
      });
    }

    const includeArchived = searchParams.get("includeArchived") === "1";

    const [entities, transfers, dailyFxRevisions, reconciliation] = await Promise.all([
      queryAdminEntitiesWithRates(actor),
      queryTransfers(actor, includeArchived),
      queryDailyFxRevisions(actor),
      callTableRpc<Record<string, unknown>>(actor, "reconcile_ledger_balances", {
        p_actor_id: actor.id,
      }),
    ]);

    // Enrich Admin-only accounts with archived_at & recent daily limit change history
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
      archivedMap = new Map((archRows ?? []).map((r) => [String(r.id), (r.archived_at as string | null) ?? null]));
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

    const adminAccounts = accounts.map((a) => ({
      ...a,
      archived_at: archivedMap.get(a.id) ?? null,
    }));

    return jsonNoStore({
      role: actor.role,
      business_today: today,
      currencies,
      accounts: adminAccounts,
      dailyFx,
      entities,
      transfers,
      dailyFxRevisions,
      reconciliation,
      accountLimitHistory,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
