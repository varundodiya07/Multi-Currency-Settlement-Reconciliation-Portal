import { formatMoney } from "./decimal";

export interface WhatsAppSummaryInput {
  partyName: string;
  role: "merchant" | "trader";
  periodLabel: string;
  currencyCode: string;
  decimalScale: number;
  grossVolume: string;
  commissionDeducted: string;
  chargebacksAndPenalties: string;
  paidOut: string;
  netPendingPayable: string;
}

/**
 * Formats a clean settlement summary for WhatsApp clipboard copy.
 * Strictly excludes internal margins, trader costs (for merchants), FX overrides, and private KYC/bank info.
 */
export function formatWhatsAppSettlementSummary(input: WhatsAppSummaryInput): string {
  const {
    partyName,
    role,
    periodLabel,
    currencyCode,
    decimalScale,
    grossVolume,
    commissionDeducted,
    chargebacksAndPenalties,
    paidOut,
    netPendingPayable,
  } = input;

  const lines = [
    `*Settlement Summary — ${partyName}*`,
    `Account Type: ${role === "merchant" ? "Merchant" : "Trader / PSP"}`,
    `Period: ${periodLabel}`,
    `Currency: ${currencyCode}`,
    `Gross Volume: ${formatMoney(grossVolume, decimalScale, currencyCode)}`,
    role === "merchant"
      ? `Commission Deducted: ${formatMoney(commissionDeducted, decimalScale, currencyCode)}`
      : `Service Accrued: ${formatMoney(commissionDeducted, decimalScale, currencyCode)}`,
  ];

  if (role === "merchant") {
    lines.push(
      `Chargebacks & Penalties: ${formatMoney(chargebacksAndPenalties, decimalScale, currencyCode)}`
    );
  }

  lines.push(
    `Paid Out: ${formatMoney(paidOut, decimalScale, currencyCode)}`,
    `*Net Pending Payable: ${formatMoney(netPendingPayable, decimalScale, currencyCode)}*`
  );

  return lines.join("\n");
}
