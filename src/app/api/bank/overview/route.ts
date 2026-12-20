import { NextRequest } from "next/server";
import { requirePanelUser } from "@/lib/server/auth";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { fetchBankOverviewData } from "@/lib/server/portal-loaders";

export async function GET(req: NextRequest) {
  try {
    const actor = await requirePanelUser("bank");
    const { searchParams } = new URL(req.url);
    const fxCurrency = searchParams.get("fxCurrency")?.trim() || undefined;
    const fxDateFrom = searchParams.get("fxDateFrom")?.trim() || undefined;
    const fxDateTo = searchParams.get("fxDateTo")?.trim() || undefined;
    const includeArchived = searchParams.get("includeArchived") === "1";

    const payload = await fetchBankOverviewData(actor, {
      fxCurrency,
      fxDateFrom,
      fxDateTo,
      includeArchived,
    });
    return jsonNoStore(payload);
  } catch (err) {
    return handleApiError(err);
  }
}
