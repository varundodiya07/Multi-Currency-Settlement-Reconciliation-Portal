import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAuthenticatedUser } from "@/lib/server/auth";
import { callRpc } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";

const PreviewSchema = z.object({
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  currencyCode: z.string().trim().min(3).max(6),
  merchantId: z.string().uuid(),
  traderId: z.string().uuid(),
  grossAmount: z.string().trim().regex(/^\d+(\.\d+)?$/).optional().default("0"),
  merchantPctOverride: z.string().trim().regex(/^\d+(\.\d+)?$/).nullable().optional(),
  merchantFlatOverride: z.string().trim().regex(/^\d+(\.\d+)?$/).nullable().optional(),
  traderPctOverride: z.string().trim().regex(/^\d+(\.\d+)?$/).nullable().optional(),
  traderFlatOverride: z.string().trim().regex(/^\d+(\.\d+)?$/).nullable().optional(),
  fxRateOverride: z.string().trim().regex(/^\d+(\.\d+)?$/).nullable().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const actor = await requireAuthenticatedUser();
    const body = PreviewSchema.parse(await req.json());

    if (
      actor.role !== "admin" &&
      (body.merchantPctOverride !== null && body.merchantPctOverride !== undefined ||
        body.merchantFlatOverride !== null && body.merchantFlatOverride !== undefined ||
        body.traderPctOverride !== null && body.traderPctOverride !== undefined ||
        body.traderFlatOverride !== null && body.traderFlatOverride !== undefined ||
        body.fxRateOverride !== null && body.fxRateOverride !== undefined)
    ) {
      return jsonNoStore(
        { error: "Forbidden: Staff cannot override fee rates or FX rates" },
        403
      );
    }

    const preview = await callRpc<Record<string, unknown>>(actor, "preview_transaction_calc", {
      p_business_date: body.businessDate,
      p_currency_code: body.currencyCode,
      p_merchant_id: body.merchantId,
      p_trader_id: body.traderId,
      p_gross_amount: body.grossAmount,
      p_merchant_pct_override: body.merchantPctOverride ?? null,
      p_merchant_flat_override: body.merchantFlatOverride ?? null,
      p_trader_pct_override: body.traderPctOverride ?? null,
      p_trader_flat_override: body.traderFlatOverride ?? null,
      p_fx_rate_override: body.fxRateOverride ?? null,
      p_actor_id: actor.id,
    });

    return jsonNoStore(preview);
  } catch (err) {
    return handleApiError(err);
  }
}
