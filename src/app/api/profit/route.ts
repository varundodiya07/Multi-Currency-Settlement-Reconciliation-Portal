import { NextRequest } from "next/server";
import { enforcePanelAccess, requireAdmin } from "@/lib/server/auth";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { fetchProfitReportData } from "@/lib/server/portal-loaders";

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

    const payload = await fetchProfitReportData(actor, {
      dateFrom,
      dateTo,
      currency,
      merchantId,
      traderId,
    });
    return jsonNoStore(payload);
  } catch (err) {
    return handleApiError(err);
  }
}
