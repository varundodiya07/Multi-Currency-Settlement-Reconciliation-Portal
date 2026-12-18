import ExcelJS from "exceljs";

const FORMULA_PREFIX_REGEX = /^[\t\r ]*[=+\-@]/;

/**
 * Neutralize spreadsheet formula injection (CSV/Excel DDE & formula evaluation).
 * Leading =, +, -, @, tab, or CR are prefixed with a single quote so spreadsheet
 * apps treat them strictly as inert literal text.
 */
export function sanitizeSpreadsheetCell(value: string): string {
  if (FORMULA_PREFIX_REGEX.test(value)) {
    return `'${value}`;
  }
  return value;
}

export interface ProfitExportRow {
  business_date: string;
  utr: string;
  currency_code: string;
  merchant_name: string;
  trader_name: string;
  gross_amount: string;
  merchant_pct: string;
  merchant_flat_fee: string;
  trader_pct: string;
  trader_flat_fee: string;
  effective_spread_pct: string;
  local_net_profit: string;
  applied_fx_rate: string;
  usdt_net_profit: string;
}

const HEADERS = [
  "Date",
  "UTR / Reference",
  "Currency",
  "Merchant",
  "Trader",
  "Gross Amount",
  "Merchant %",
  "Merchant Flat Fee",
  "Trader %",
  "Trader Flat Fee",
  "Effective Spread %",
  "Local Net Profit",
  "Applied FX Rate",
  "Net Profit (USDT)",
] as const;

function escapeCsvField(raw: string, neutralizeFormula = true): string {
  const safe = neutralizeFormula ? sanitizeSpreadsheetCell(raw) : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function generateProfitCsv(rows: ProfitExportRow[]): string {
  const lines: string[] = [];
  lines.push(HEADERS.map((h) => escapeCsvField(h, false)).join(","));

  for (const r of rows) {
    const cells = [
      escapeCsvField(r.business_date, false),
      // Prefix with tab/quote? Wait: for CSV, keeping UTR verbatim as text unless dangerous formula prefix
      escapeCsvField(r.utr, true),
      escapeCsvField(r.currency_code, true),
      escapeCsvField(r.merchant_name, true),
      escapeCsvField(r.trader_name, true),
      escapeCsvField(r.gross_amount, false),
      escapeCsvField(r.merchant_pct, false),
      escapeCsvField(r.merchant_flat_fee, false),
      escapeCsvField(r.trader_pct, false),
      escapeCsvField(r.trader_flat_fee, false),
      escapeCsvField(r.effective_spread_pct, false),
      escapeCsvField(r.local_net_profit, false),
      escapeCsvField(r.applied_fx_rate, false),
      escapeCsvField(r.usdt_net_profit, false),
    ];
    lines.push(cells.join(","));
  }

  // UTF-8 BOM for clean Windows Excel opening
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

export async function generateProfitXlsx(rows: ProfitExportRow[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Multi-Currency Settlement Portal";
  workbook.created = new Date();

  const sheet = workbook.addWorksheet("Profit Breakdown", {
    views: [{ state: "frozen", ySplit: 1 }],
  });

  sheet.columns = [
    { header: HEADERS[0], key: "business_date", width: 14 },
    { header: HEADERS[1], key: "utr", width: 22, style: { numFmt: "@" } },
    { header: HEADERS[2], key: "currency_code", width: 10 },
    { header: HEADERS[3], key: "merchant_name", width: 24 },
    { header: HEADERS[4], key: "trader_name", width: 24 },
    { header: HEADERS[5], key: "gross_amount", width: 16 },
    { header: HEADERS[6], key: "merchant_pct", width: 12 },
    { header: HEADERS[7], key: "merchant_flat_fee", width: 16 },
    { header: HEADERS[8], key: "trader_pct", width: 12 },
    { header: HEADERS[9], key: "trader_flat_fee", width: 16 },
    { header: HEADERS[10], key: "effective_spread_pct", width: 18 },
    { header: HEADERS[11], key: "local_net_profit", width: 16 },
    { header: HEADERS[12], key: "applied_fx_rate", width: 16 },
    { header: HEADERS[13], key: "usdt_net_profit", width: 18 },
  ];

  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: "FFFFFFFF" } };
  headerRow.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF0F172A" },
  };

  for (const r of rows) {
    const added = sheet.addRow({
      business_date: r.business_date,
      utr: sanitizeSpreadsheetCell(r.utr),
      currency_code: sanitizeSpreadsheetCell(r.currency_code),
      merchant_name: sanitizeSpreadsheetCell(r.merchant_name),
      trader_name: sanitizeSpreadsheetCell(r.trader_name),
      gross_amount: Number(r.gross_amount),
      merchant_pct: Number(r.merchant_pct),
      merchant_flat_fee: Number(r.merchant_flat_fee),
      trader_pct: Number(r.trader_pct),
      trader_flat_fee: Number(r.trader_flat_fee),
      effective_spread_pct: Number(r.effective_spread_pct),
      local_net_profit: Number(r.local_net_profit),
      applied_fx_rate: Number(r.applied_fx_rate),
      usdt_net_profit: Number(r.usdt_net_profit),
    });

    // Enforce explicit string text format on UTR cell so leading zeros ("000125") never strip
    const utrCell = added.getCell("utr");
    utrCell.value = sanitizeSpreadsheetCell(r.utr);
    utrCell.numFmt = "@";

    const numericCols = [
      "gross_amount",
      "merchant_flat_fee",
      "trader_flat_fee",
      "local_net_profit",
    ] as const;
    for (const col of numericCols) {
      added.getCell(col).numFmt = r.currency_code === "USDT" ? "#,##0.000000" : "#,##0.00";
    }
    added.getCell("usdt_net_profit").numFmt = "#,##0.000000";
    added.getCell("applied_fx_rate").numFmt = "0.0000";
  }

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
