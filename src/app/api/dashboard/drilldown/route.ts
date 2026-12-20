import { NextRequest } from "next/server";
import { enforcePanelAccess, requireAdmin } from "@/lib/server/auth";
import { callRpc } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";

export async function GET(req: NextRequest) {
  try {
    const actor = await requireAdmin();
    enforcePanelAccess(actor, "dashboard");
    const { searchParams } = new URL(req.url);
    const entityId = searchParams.get("entityId")?.trim();
    const dateFrom = searchParams.get("dateFrom")?.trim() || null;
    const dateTo = searchParams.get("dateTo")?.trim() || null;

    if (!entityId) {
      return jsonNoStore({ error: "entityId is required" }, 400);
    }

    const result = await callRpc<Record<string, unknown>>(actor, "get_entity_drilldown", {
      p_entity_id: entityId,
      p_date_from: dateFrom,
      p_date_to: dateTo,
      p_actor_id: actor.id,
    });

    return jsonNoStore(result);
  } catch (err) {
    return handleApiError(err);
  }
}
