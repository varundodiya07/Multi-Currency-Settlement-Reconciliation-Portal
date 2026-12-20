import { NextRequest } from "next/server";
import { enforcePanelAccess, requireAdmin } from "@/lib/server/auth";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { fetchDashboardData } from "@/lib/server/portal-loaders";

export async function GET(req: NextRequest) {
  try {
    const actor = await requireAdmin();
    enforcePanelAccess(actor, "dashboard");
    const { searchParams } = new URL(req.url);
    const dateFrom = searchParams.get("dateFrom")?.trim() || null;
    const dateTo = searchParams.get("dateTo")?.trim() || null;

    const payload = await fetchDashboardData(actor, dateFrom, dateTo);
    return jsonNoStore(payload);
  } catch (err) {
    return handleApiError(err);
  }
}
