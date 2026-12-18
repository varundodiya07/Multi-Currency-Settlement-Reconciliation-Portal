import Decimal from "decimal.js";
import { normalizeUtr } from "./utr";

export interface AnomalyTxInput {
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
}

export interface AnomalyAlert {
  txId: string;
  utr: string;
  currency_code: string;
  gross_amount: string;
  merchant_name: string;
  riskScore: number;
  severity: "medium" | "high";
  reasons: string[];
}

/**
 * Deterministic statistical & rule-based suspicious transaction analyzer.
 * Safe for Staff when margin fields are omitted (scores volume/velocity/tags only).
 */
export function detectSuspiciousTransactions(rows: AnomalyTxInput[]): AnomalyAlert[] {
  const byMerchantCcy = new Map<string, number[]>();
  const recentBucket = new Map<string, AnomalyTxInput[]>();

  for (const r of rows) {
    if (r.status === "voided") continue;
    const key = `${r.merchant_id}:${r.currency_code}`;
    const amt = Number(r.gross_amount);
    if (Number.isFinite(amt) && amt > 0) {
      const list = byMerchantCcy.get(key) ?? [];
      list.push(amt);
      byMerchantCcy.set(key, list);
    }

    const dupKey = `${r.merchant_id}:${r.currency_code}:${new Decimal(r.gross_amount || "0").toFixed(2)}:${r.sender_name.trim().toLowerCase()}`;
    const grp = recentBucket.get(dupKey) ?? [];
    grp.push(r);
    recentBucket.set(dupKey, grp);
  }

  const alerts: AnomalyAlert[] = [];

  for (const r of rows) {
    if (r.status === "voided") continue;
    const reasons: string[] = [];
    let score = 0;

    // 1. Z-Score Statistical Outlier within Merchant+Currency cohort
    const key = `${r.merchant_id}:${r.currency_code}`;
    const vals = byMerchantCcy.get(key) ?? [];
    if (vals.length >= 4) {
      const mean = vals.reduce((s, x) => s + x, 0) / vals.length;
      const variance = vals.reduce((s, x) => s + (x - mean) ** 2, 0) / vals.length;
      const std = Math.sqrt(variance);
      const amt = Number(r.gross_amount);
      if (std > 0 && (amt - mean) / std >= 2.0) {
        score += 45;
        reasons.push(`Amount outlier (${((amt - mean) / std).toFixed(1)}σ above merchant avg)`);
      }
    }

    // 2. Rapid duplicate velocity (same merchant, currency, exact amount & sender on nearby time)
    const dupKey = `${r.merchant_id}:${r.currency_code}:${new Decimal(r.gross_amount || "0").toFixed(2)}:${r.sender_name.trim().toLowerCase()}`;
    const sameGroup = recentBucket.get(dupKey) ?? [];
    if (sameGroup.length >= 2) {
      const tMs = new Date(r.occurred_at).getTime();
      const near = sameGroup.some(
        (other) => other.id !== r.id && Math.abs(new Date(other.occurred_at).getTime() - tMs) <= 30 * 60_000
      );
      if (near) {
        score += 40;
        reasons.push("Possible duplicate burst (same sender, merchant & amount within 30m)");
      }
    }

    // 3. Negative margin flag (Admin rows only)
    if (r.local_net_profit !== undefined && Number(r.local_net_profit) < 0) {
      score += 35;
      reasons.push("Negative local net margin");
    }

    // 4. Stale unmatched fallback
    if (r.status === "cleared" && r.reconciliation_tag === "unmatched" && r.fx_is_fallback) {
      score += 25;
      reasons.push("Cleared & unmatched while relying on fallback FX rate");
    }

    if (score >= 35 && reasons.length > 0) {
      alerts.push({
        txId: r.id,
        utr: r.utr,
        currency_code: r.currency_code,
        gross_amount: r.gross_amount,
        merchant_name: r.merchant_name,
        riskScore: Math.min(100, score),
        severity: score >= 65 ? "high" : "medium",
        reasons,
      });
    }
  }

  return alerts.sort((a, b) => b.riskScore - a.riskScore).slice(0, 20);
}

export interface StatementLine {
  utr: string;
  amount: string;
  currency?: string;
}

export interface SmartReconcileSuggestion {
  statementUtr: string;
  statementAmount: string;
  txId: string;
  txUtr: string;
  txAmount: string;
  currency: string;
  confidence: number;
  reason: string;
}

export function matchBankStatementLines(
  lines: StatementLine[],
  ledger: Array<{
    id: string;
    utr: string;
    utr_normalized?: string;
    currency_code: string;
    gross_amount: string;
    status: string;
    reconciliation_tag: string;
  }>
) {
  const exactMatchedIds: string[] = [];
  const exactMatches: Array<{ txId: string; utr: string; amount: string; currency: string }> = [];
  const mismatches: Array<{
    statementUtr: string;
    statementAmount: string;
    txId: string;
    txUtr: string;
    ledgerAmount: string;
    currency: string;
  }> = [];
  const unrecordedInPortal: StatementLine[] = [];
  const smartSuggestions: SmartReconcileSuggestion[] = [];

  const activeRows = ledger.filter((r) => r.status !== "voided");

  for (const line of lines) {
    const lineNorm = normalizeUtr(line.utr);
    if (!lineNorm) continue;
    let lineAmt: Decimal;
    try {
      lineAmt = new Decimal(line.amount);
    } catch {
      continue;
    }

    const byUtr = activeRows.find(
      (r) =>
        (r.utr_normalized || normalizeUtr(r.utr)) === lineNorm &&
        (!line.currency || r.currency_code === line.currency.toUpperCase())
    );

    if (byUtr) {
      const txAmt = new Decimal(byUtr.gross_amount);
      if (txAmt.equals(lineAmt)) {
        exactMatches.push({
          txId: byUtr.id,
          utr: byUtr.utr,
          amount: byUtr.gross_amount,
          currency: byUtr.currency_code,
        });
        if (byUtr.reconciliation_tag !== "matched") {
          exactMatchedIds.push(byUtr.id);
        }
      } else {
        mismatches.push({
          statementUtr: line.utr,
          statementAmount: lineAmt.toString(),
          txId: byUtr.id,
          txUtr: byUtr.utr,
          ledgerAmount: byUtr.gross_amount,
          currency: byUtr.currency_code,
        });
      }
      continue;
    }

    // Smart fuzzy matching: stripped leading zeros / suffix substring + identical amount
    const strippedLine = lineNorm.replace(/^0+/, "");
    const fuzzy = activeRows.find((r) => {
      if (line.currency && r.currency_code !== line.currency.toUpperCase()) return false;
      const rNorm = (r.utr_normalized || normalizeUtr(r.utr)).replace(/^0+/, "");
      const sameAmt = new Decimal(r.gross_amount).equals(lineAmt);
      return sameAmt && strippedLine.length >= 3 && (rNorm === strippedLine || rNorm.endsWith(strippedLine) || strippedLine.endsWith(rNorm));
    });

    if (fuzzy) {
      smartSuggestions.push({
        statementUtr: line.utr,
        statementAmount: lineAmt.toString(),
        txId: fuzzy.id,
        txUtr: fuzzy.utr,
        txAmount: fuzzy.gross_amount,
        currency: fuzzy.currency_code,
        confidence: 92,
        reason: "Exact amount match + leading-zero / suffix UTR similarity",
      });
    } else {
      unrecordedInPortal.push(line);
    }
  }

  return {
    exactMatchedIds,
    exactMatches,
    mismatches,
    unrecordedInPortal,
    smartSuggestions,
  };
}
