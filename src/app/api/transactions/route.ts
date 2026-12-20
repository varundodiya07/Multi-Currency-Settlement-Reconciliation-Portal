import { NextRequest } from "next/server";
import { z } from "zod";
import { DEFAULT_TIMEZONE, businessDateFromInput } from "@/lib/domain/time";
import { requirePanelUser } from "@/lib/server/auth";
import { callRpc, getAppSettings } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";

const CreateTxSchema = z.object({
  occurredAtInput: z.string().trim().min(8),
  currencyCode: z.string().trim().min(3).max(6),
  accountId: z.string().uuid(),
  merchantId: z.string().uuid(),
  traderId: z.string().uuid(),
  utr: z.string().trim().min(1).max(120),
  senderName: z.string().trim().min(1).max(140),
  receiverName: z.string().trim().min(1).max(140),
  grossAmount: z.string().trim().regex(/^\d+(\.\d+)?$/, "Enter a valid positive amount"),
  status: z.enum(["pending", "cleared", "chargeback"]),
  reconciliationTag: z.enum(["matched", "unmatched"]).default("unmatched"),
  merchantPctOverride: z.string().trim().regex(/^\d+(\.\d+)?$/).nullable().optional(),
  merchantFlatOverride: z.string().trim().regex(/^\d+(\.\d+)?$/).nullable().optional(),
  traderPctOverride: z.string().trim().regex(/^\d+(\.\d+)?$/).nullable().optional(),
  traderFlatOverride: z.string().trim().regex(/^\d+(\.\d+)?$/).nullable().optional(),
  fxRateOverride: z.string().trim().regex(/^\d+(\.\d+)?$/).nullable().optional(),
  fxOverrideReason: z.string().max(300).nullable().optional(),
  receiptFileId: z.string().uuid().nullable().optional(),
  disputeAmount: z.string().trim().regex(/^\d+(\.\d+)?$/).nullable().optional(),
  disputePenalty: z.string().trim().regex(/^\d+(\.\d+)?$/).nullable().optional(),
  disputeDeadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  disputeNotes: z.string().max(500).optional(),
  disputeProofFileId: z.string().uuid().nullable().optional(),
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const actor = await requirePanelUser("data_entry");
    const { searchParams } = new URL(req.url);

    const search = searchParams.get("q") || "";
    const dateFrom = searchParams.get("dateFrom")?.trim() || null;
    const dateTo = searchParams.get("dateTo")?.trim() || null;
    const currency = searchParams.get("currency")?.trim() || "";
    const status = searchParams.get("status")?.trim() || "";
    const reconciliationTag = searchParams.get("reconciliationTag")?.trim() || "";
    const page = Math.max(1, Number(searchParams.get("page") || "1"));
    const pageSize = Math.min(100, Math.max(5, Number(searchParams.get("pageSize") || "20")));
    const includeArchived =
      actor.role === "admin" && searchParams.get("includeArchived") === "1";

    const result = await callRpc<Record<string, unknown>>(actor, "get_transactions_page", {
      p_search: search,
      p_date_from: dateFrom,
      p_date_to: dateTo,
      p_currency: currency,
      p_status: status,
      p_reconciliation_tag: reconciliationTag,
      p_page: page,
      p_page_size: pageSize,
      p_actor_id: actor.id,
      p_include_archived: includeArchived,
    });

    return jsonNoStore({ ...result, role: actor.role });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requirePanelUser("data_entry");
    const body = CreateTxSchema.parse(await req.json());

    if (
      actor.role !== "admin" &&
      (body.merchantPctOverride !== null && body.merchantPctOverride !== undefined ||
        body.merchantFlatOverride !== null && body.merchantFlatOverride !== undefined ||
        body.traderPctOverride !== null && body.traderPctOverride !== undefined ||
        body.traderFlatOverride !== null && body.traderFlatOverride !== undefined ||
        body.fxRateOverride !== null && body.fxRateOverride !== undefined)
    ) {
      return jsonNoStore(
        { error: "Forbidden: Staff cannot apply manual rate or fee overrides" },
        403
      );
    }

    const settings = await getAppSettings(actor);
    const { occurredAtIso, businessDate } = businessDateFromInput(
      body.occurredAtInput,
      settings?.business_timezone || DEFAULT_TIMEZONE
    );

    const tx = await callRpc<Record<string, unknown>>(
      actor,
      "create_transaction",
      {
        p_occurred_at: occurredAtIso,
        p_business_date: businessDate,
        p_currency_code: body.currencyCode,
        p_account_id: body.accountId,
        p_merchant_id: body.merchantId,
        p_trader_id: body.traderId,
        p_utr: body.utr,
        p_sender_name: body.senderName,
        p_receiver_name: body.receiverName,
        p_gross_amount: body.grossAmount,
        p_status: body.status,
        p_reconciliation_tag: body.reconciliationTag,
        p_merchant_pct_override: body.merchantPctOverride ?? null,
        p_merchant_flat_override: body.merchantFlatOverride ?? null,
        p_trader_pct_override: body.traderPctOverride ?? null,
        p_trader_flat_override: body.traderFlatOverride ?? null,
        p_fx_rate_override: body.fxRateOverride ?? null,
        p_fx_override_reason: body.fxOverrideReason ?? null,
        p_receipt_file_id: body.receiptFileId ?? null,
        p_dispute_amount: body.disputeAmount ?? null,
        p_dispute_penalty: body.disputePenalty ?? "0",
        p_dispute_deadline: body.disputeDeadline ?? null,
        p_dispute_notes: body.disputeNotes ?? "",
        p_dispute_proof_file_id: body.disputeProofFileId ?? null,
        p_idempotency_key: body.idempotencyKey ?? null,
        p_actor_id: actor.id,
      },
      ["transactions", "accounts", "disputes"]
    );

    return jsonNoStore({ transaction: tx }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
