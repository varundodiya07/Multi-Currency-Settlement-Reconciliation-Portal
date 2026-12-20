import { requirePanelUser } from "@/lib/server/auth";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { fetchDataEntryBootstrapData } from "@/lib/server/portal-loaders";

export async function GET() {
  try {
    const actor = await requirePanelUser("data_entry");
    const payload = await fetchDataEntryBootstrapData(actor);
    return jsonNoStore(payload);
  } catch (err) {
    return handleApiError(err);
  }
}
