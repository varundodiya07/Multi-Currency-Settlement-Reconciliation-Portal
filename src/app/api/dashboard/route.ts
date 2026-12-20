import { NextRequest } from "next/server";
import { enforcePanelAccess, requireAdmin } from "@/lib/server/auth";
import { callRpc, callTableRpc, getAppSettings } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import type { AccountView } from "@/lib/types";

export async function GET(req: NextRequest) {
  try {
    const actor = await requireAdmin();
    enforcePanelAccess(actor, "dashboard");
    const { searchParams } = new URL(req.url);
    const dateFrom = searchParams.get("dateFrom")?.trim() || null;
    const dateTo = searchParams.get("dateTo")?.trim() || null;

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

    return jsonNoStore({
      ...summary,
      business_timezone: settings?.business_timezone || "Asia/Kolkata",
      accounts: accounts.filter((a) => a.is_active),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
