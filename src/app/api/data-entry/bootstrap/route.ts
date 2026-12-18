import { todayBusinessDate } from "@/lib/domain/time";
import { requireAuthenticatedUser } from "@/lib/server/auth";
import {
  callTableRpc,
  getAppSettings,
  queryAdminEntitiesWithRates,
  queryCurrencies,
  queryOperationalEntities,
} from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import type { AccountView } from "@/lib/types";

export async function GET() {
  try {
    const actor = await requireAuthenticatedUser();
    const [currencies, accounts, settings] = await Promise.all([
      queryCurrencies(actor),
      callTableRpc<AccountView & Record<string, unknown>>(actor, "list_accounts_for_actor", {
        p_actor_id: actor.id,
      }),
      getAppSettings(actor),
    ]);

    const today = todayBusinessDate(settings?.business_timezone || "Asia/Kolkata");
    const entities =
      actor.role === "admin"
        ? await queryAdminEntitiesWithRates(actor)
        : await queryOperationalEntities(actor);

    return jsonNoStore({
      role: actor.role,
      business_today: today,
      timezone: settings?.business_timezone || "Asia/Kolkata",
      currencies: currencies.filter((c) => c.is_active),
      accounts: accounts.filter((a) => a.is_active),
      entities: entities.filter((e) => e.is_active),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
