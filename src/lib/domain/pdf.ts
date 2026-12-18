import type { ProfitExportRow } from "./export";

function escapePdfText(input: string): string {
  return input
    .replace(/[^\x20-\x7e]/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

/**
 * Pure TypeScript PDF 1.4 tabular financial report generator.
 * Preserves UTR text verbatim with zero external native binaries.
 */
export function generateProfitPdf(
  rows: ProfitExportRow[],
  summary: { totalTransactions: number; totalUsdtProfit: string }
): Buffer {
  const PAGE_WIDTH = 792; // US Letter Landscape
  const PAGE_HEIGHT = 612;
  const ROWS_PER_PAGE = 32;
  const chunks: ProfitExportRow[][] = [];
  for (let i = 0; i < Math.max(1, rows.length); i += ROWS_PER_PAGE) {
    chunks.push(rows.slice(i, i + ROWS_PER_PAGE));
  }

  const objects: string[] = [];
  const pageObjectIds: number[] = [];

  // Object 1: Catalog, Object 2: Pages placeholder, Object 3: Font Courier, Object 4: Font Helvetica-Bold
  objects.push(""); // #1 Catalog
  objects.push(""); // #2 Pages
  objects.push("3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\nendobj");
  objects.push("4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj");

  for (let p = 0; p < chunks.length; p++) {
    const pageRows = chunks[p] ?? [];
    const lines: string[] = [];

    lines.push("BT");
    lines.push("/F2 13 Tf 36 575 Td");
    lines.push(`(Multi-Currency Settlement Portal - Admin Profit Report \\(Page ${p + 1}/${chunks.length}\\)) Tj`);
    lines.push("0 -16 Td /F1 9 Tf");
    lines.push(
      `(${escapePdfText(
        `Eligible Cleared Rows: ${summary.totalTransactions} | Combined Net Profit: ${summary.totalUsdtProfit} USDT | Generated: ${new Date().toISOString().slice(0, 19)}Z`
      )}) Tj`
    );
    lines.push("0 -18 Td /F2 8.5 Tf");
    lines.push(
      `(Date       UTR            Ccy   Merchant         Gross          Spread%  LocalProfit     FX         USDTProfit) Tj`
    );
    lines.push("0 -11 Td /F1 8 Tf");
    lines.push(`(----------------------------------------------------------------------------------------------------------------) Tj`);

    if (pageRows.length === 0) {
      lines.push("0 -14 Td (No eligible cleared transactions matched active filters.) Tj");
    } else {
      for (const r of pageRows) {
        const lineStr = [
          r.business_date.slice(0, 10).padEnd(10),
          r.utr.slice(0, 14).padEnd(14),
          r.currency_code.slice(0, 5).padEnd(5),
          r.merchant_name.slice(0, 16).padEnd(16),
          r.gross_amount.slice(0, 14).padStart(14),
          `${r.effective_spread_pct}%`.slice(0, 7).padStart(7),
          r.local_net_profit.slice(0, 14).padStart(14),
          r.applied_fx_rate.slice(0, 10).padStart(10),
          r.usdt_net_profit.slice(0, 13).padStart(13),
        ].join(" ");
        lines.push(`0 -13 Td (${escapePdfText(lineStr)}) Tj`);
      }
    }
    lines.push("ET");

    const streamBody = lines.join("\n");
    const contentId = objects.length + 1;
    objects.push(
      `${contentId} 0 obj\n<< /Length ${Buffer.byteLength(streamBody, "latin1")} >>\nstream\n${streamBody}\nendstream\nendobj`
    );

    const pageId = objects.length + 1;
    pageObjectIds.push(pageId);
    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>\nendobj`
    );
  }

  objects[0] = "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj";
  objects[1] = `2 0 obj\n<< /Type /Pages /Kids [${pageObjectIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageObjectIds.length} >>\nendobj`;

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += `${obj}\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i] ?? 0).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdf, "latin1");
}
