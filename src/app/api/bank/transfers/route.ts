import { NextRequest } from "next/server";
import { z } from "zod";
import { DEFAULT_TIMEZONE, businessDateFromInput } from "@/lib/domain/time";
import {
  assertMainAdminOrSensitiveApproval,
  enforcePanelAccess,
  requireAdmin,
} from "@/lib/server/auth";
import { callRpc, getAppSettings } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";

const TransferSchema = z.object({
  fromAccountId: z.string().uuid(),
  toAccountId: z.string().uuid(),
  amountSent: z.string().trim().regex(/^\d+(\.\d+)?$/),
  conversionFee: z.string().trim().regex(/^\d+(\.\d+)?$/).optional().default("0"),
  exchangeRate: z.string().trim().regex(/^\d+(\.\d+)?$/),
  quoteMode: z.enum(["same_currency", "src_per_dst", "dst_per_src"]).optional(),
  reference: z.string().trim().min(1).max(120),
  transferredAt: z.string().trim().min(8),
  notes: z.string().max(500).optional().default(""),
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const actor = await requireAdmin();
    enforcePanelAccess(actor, "bank");
    await assertMainAdminOrSensitiveApproval(actor, req.headers.get("x-main-admin-totp"));
    const body = TransferSchema.parse(await req.json());
    const settings = await getAppSettings(actor);
    const { occurredAtIso, businessDate } = businessDateFromInput(
      body.transferredAt,
      settings?.business_timezone || DEFAULT_TIMEZONE
    );

    const transfer = await callRpc<Record<string, unknown>>(
      actor,
      "create_transfer",
      {
        p_from_account_id: body.fromAccountId,
        p_to_account_id: body.toAccountId,
        p_amount_sent: body.amountSent,
        p_conversion_fee: body.conversionFee,
        p_exchange_rate: body.exchangeRate,
        p_quote_mode: body.quoteMode ?? null,
        p_reference: body.reference,
        p_transferred_at: occurredAtIso,
        p_business_date: businessDate,
        p_notes: body.notes,
        p_idempotency_key: body.idempotencyKey ?? null,
        p_actor_id: actor.id,
      },
      ["transfers", "accounts"]
    );

    return jsonNoStore({ transfer }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
