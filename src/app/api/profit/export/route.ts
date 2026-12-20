import { NextRequest } from "next/server";
import {
  generateProfitCsv,
  generateProfitXlsx,
  type ProfitExportRow,
} from "@/lib/domain/export";
import { generateProfitPdf } from "@/lib/domain/pdf";
import { enforcePanelAccess, requireAdmin } from "@/lib/server/auth";
import { callRpc, writeSystemAudit } from "@/lib/server/db";
import { handleApiError } from "@/lib/server/http";

export async function GET(req: NextRequest) {
  try {
    const actor = await requireAdmin();
    enforcePanelAccess(actor, "profit");
    const { searchParams } = new URL(req.url);
    const rawFmt = searchParams.get("format");
    const format = rawFmt === "xlsx" ? "xlsx" : rawFmt === "pdf" ? "pdf" : "csv";
    const dateFrom = searchParams.get("dateFrom")?.trim() || null;
    const dateTo = searchParams.get("dateTo")?.trim() || null;
    const currency = searchParams.get("currency")?.trim() || "";
    const merchantId = searchParams.get("merchantId")?.trim() || null;
    const traderId = searchParams.get("traderId")?.trim() || null;

    const report = await callRpc<{
      rows: ProfitExportRow[];
      total_transactions?: number;
      total_usdt_profit?: string;
    }>(actor, "get_profit_report", {
      p_date_from: dateFrom,
      p_date_to: dateTo,
      p_currency: currency,
      p_merchant_id: merchantId,
      p_trader_id: traderId,
      p_actor_id: actor.id,
    });

    const rows = report.rows ?? [];

    await writeSystemAudit(actor, "profit.export", "transactions", format, null, {
      format,
      row_count: rows.length,
      currency: currency || "ALL",
      date_from: dateFrom,
      date_to: dateTo,
    });

    if (format === "pdf") {
      const pdfBuf = generateProfitPdf(rows, {
        totalTransactions: report.total_transactions ?? rows.length,
        totalUsdtProfit: report.total_usdt_profit ?? "0.000000",
      });
      return new Response(new Uint8Array(pdfBuf), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="profit-breakdown-${Date.now()}.pdf"`,
          "Cache-Control": "no-store, private",
        },
      });
    }

    if (format === "xlsx") {
      const buffer = await generateProfitXlsx(rows);
      return new Response(new Uint8Array(buffer), {
        status: 200,
        headers: {
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="profit-breakdown-${Date.now()}.xlsx"`,
          "Cache-Control": "no-store, private",
        },
      });
    }

    const csv = generateProfitCsv(rows);
    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="profit-breakdown-${Date.now()}.csv"`,
        "Cache-Control": "no-store, private",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
