import { detectSuspiciousTransactions, type AnomalyTxInput } from "@/lib/domain/anomaly";
import { requireAuthenticatedUser } from "@/lib/server/auth";
import { callRpc } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";

export async function GET() {
  try {
    const actor = await requireAuthenticatedUser();
    const pageRes = await callRpc<{
      rows: Array<{
        id: string;
        utr: string;
        currency_code: string;
        gross_amount: string;
        merchant_id: string;
        merchant_name: string;
        sender_name: string;
        status: string;
        reconciliation_tag: string;
        fx_is_fallback: boolean;
        occurred_at: string;
        local_net_profit?: string;
      }>;
    }>(actor, "get_transactions_page", {
      p_search: "",
      p_date_from: null,
      p_date_to: null,
      p_currency: "",
      p_status: "",
      p_reconciliation_tag: "",
      p_page: 1,
      p_page_size: 200,
      p_actor_id: actor.id,
    });

    const sanitizedInputs: AnomalyTxInput[] = (pageRes.rows ?? []).map((r) => ({
      id: r.id,
      utr: r.utr,
      currency_code: r.currency_code,
      gross_amount: r.gross_amount,
      merchant_id: r.merchant_id,
      merchant_name: r.merchant_name,
      sender_name: r.sender_name,
      status: r.status,
      reconciliation_tag: r.reconciliation_tag,
      fx_is_fallback: r.fx_is_fallback,
      occurred_at: r.occurred_at,
      // Strictly strip profit signals for Staff!
      ...(actor.role === "admin" && r.local_net_profit !== undefined
        ? { local_net_profit: r.local_net_profit }
        : {}),
    }));

    const alerts = detectSuspiciousTransactions(sanitizedInputs);

    return jsonNoStore({
      alerts,
      highRiskCount: alerts.filter((a) => a.severity === "high").length,
      totalScanned: sanitizedInputs.length,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
