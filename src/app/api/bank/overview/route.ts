import { NextRequest } from "next/server";
import { todayBusinessDate } from "@/lib/domain/time";
import { requireAuthenticatedUser } from "@/lib/server/auth";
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
    const actor = await requireAuthenticatedUser();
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

    // Enrich Admin-only accounts with archived_at so Admin can view & recover archived accounts
    let archivedMap = new Map<string, string | null>();
    if (isLocalDevDbMode()) {
      const archRes = await queryWithActor<{ id: string; archived_at: string | null }>(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `SELECT id, archived_at FROM public.accounts`
      );
      archivedMap = new Map(archRes.rows.map((r) => [r.id, r.archived_at]));
    } else {
      const supabase = await createSupabaseServerClient();
      const { data: archRows } = await supabase.from("accounts").select("id, archived_at");
      archivedMap = new Map((archRows ?? []).map((r) => [String(r.id), (r.archived_at as string | null) ?? null]));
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
    });
  } catch (err) {
    return handleApiError(err);
  }
}
