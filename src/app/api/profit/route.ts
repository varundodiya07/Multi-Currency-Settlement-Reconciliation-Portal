import { NextRequest } from "next/server";
import { enforcePanelAccess, requireAdmin } from "@/lib/server/auth";
import { callRpc, queryAdminEntitiesWithRates, queryCurrencies } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";

export async function GET(req: NextRequest) {
  try {
    const actor = await requireAdmin();
    enforcePanelAccess(actor, "profit");
    const { searchParams } = new URL(req.url);
    const dateFrom = searchParams.get("dateFrom")?.trim() || null;
    const dateTo = searchParams.get("dateTo")?.trim() || null;
    const currency = searchParams.get("currency")?.trim() || "";
    const merchantId = searchParams.get("merchantId")?.trim() || null;
    const traderId = searchParams.get("traderId")?.trim() || null;

    const [report, currencies, entities] = await Promise.all([
      callRpc<Record<string, unknown>>(actor, "get_profit_report", {
        p_date_from: dateFrom,
        p_date_to: dateTo,
        p_currency: currency,
        p_merchant_id: merchantId,
        p_trader_id: traderId,
        p_actor_id: actor.id,
      }),
      queryCurrencies(actor),
      queryAdminEntitiesWithRates(actor),
    ]);

    return jsonNoStore({
      ...report,
      currencies: currencies.filter((c) => c.is_active),
      entities,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
