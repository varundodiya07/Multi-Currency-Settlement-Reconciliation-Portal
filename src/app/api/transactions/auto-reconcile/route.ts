import { NextRequest } from "next/server";
import { z } from "zod";
import { matchBankStatementLines, type StatementLine } from "@/lib/domain/anomaly";
import { requireAuthenticatedUser } from "@/lib/server/auth";
import { callRpc, emitRealtimeSignal, writeSystemAudit } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { execServiceQuery } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseAdminClient } from "@/lib/server/supabase";

const AutoReconcileSchema = z.object({
  statementText: z.string().max(100_000).optional(),
  lines: z
    .array(
      z.object({
        utr: z.string().trim().min(1),
        amount: z.string().trim().min(1),
        currency: z.string().trim().optional(),
      })
    )
    .optional(),
  applyMatches: z.boolean().optional().default(false),
});

function parseStatementLines(raw: string): StatementLine[] {
  const out: StatementLine[] = [];
  for (const row of raw.split(/\r?\n/)) {
    const trimmed = row.trim();
    if (!trimmed || /^utr[,;\t ]/i.test(trimmed)) continue;
    const parts = trimmed.split(/[\t,;]+/).map((p) => p.trim());
    if (parts.length >= 2 && parts[0] && parts[1]) {
      const cleanedAmt = parts[1].replace(/,/g, "");
      if (/^-?\d+(\.\d+)?$/.test(cleanedAmt)) {
        out.push({
          utr: parts[0],
          amount: cleanedAmt,
          currency: parts[2] || undefined,
        });
      }
    }
  }
  return out;
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireAuthenticatedUser();
    const body = AutoReconcileSchema.parse(await req.json());

    const lines =
      body.lines && body.lines.length > 0
        ? body.lines
        : parseStatementLines(body.statementText || "");

    const pageRes = await callRpc<{
      rows: Array<{
        id: string;
        utr: string;
        currency_code: string;
        gross_amount: string;
        status: string;
        reconciliation_tag: string;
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

    const matchResult = matchBankStatementLines(lines, pageRes.rows ?? []);

    let appliedCount = 0;
    if (body.applyMatches && matchResult.exactMatchedIds.length > 0) {
      for (const txId of matchResult.exactMatchedIds) {
        await callRpc(
          actor,
          "update_reconciliation_tag",
          {
            p_tx_id: txId,
            p_tag: "matched",
            p_actor_id: actor.id,
          },
          ["transactions"]
        );
        appliedCount += 1;
      }
    }

    const summary = {
      inputLines: lines.length,
      exactMatched: matchResult.exactMatches.length,
      appliedCount,
      mismatchCount: matchResult.mismatches.length,
      unrecordedCount: matchResult.unrecordedInPortal.length,
      suggestionCount: matchResult.smartSuggestions.length,
    };

    if (lines.length > 0) {
      if (isLocalDevDbMode()) {
        await execServiceQuery(
          `INSERT INTO public.reconciliation_runs (matched_count, mismatch_count, unrecorded_count, summary_json, created_by)
           VALUES ($1, $2, $3, $4::jsonb, $5)`,
          [
            matchResult.exactMatches.length,
            matchResult.mismatches.length,
            matchResult.unrecordedInPortal.length,
            JSON.stringify(summary),
            actor.id,
          ]
        );
      } else {
        const admin = createSupabaseAdminClient();
        await admin.from("reconciliation_runs").insert({
          matched_count: matchResult.exactMatches.length,
          mismatch_count: matchResult.mismatches.length,
          unrecorded_count: matchResult.unrecordedInPortal.length,
          summary_json: summary,
          created_by: actor.id,
        });
      }

      await writeSystemAudit(
        actor,
        "reconciliation.auto_run",
        "reconciliation_runs",
        "batch",
        null,
        summary
      );
      await emitRealtimeSignal(["transactions", "audit"], "batch", "auto_reconcile");
    } else if (appliedCount > 0) {
      await emitRealtimeSignal(["transactions"], "batch", "auto_reconcile");
    }

    return jsonNoStore({
      ...summary,
      exactMatches: matchResult.exactMatches,
      mismatches: matchResult.mismatches,
      unrecordedInPortal: matchResult.unrecordedInPortal,
      smartSuggestions: matchResult.smartSuggestions,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
