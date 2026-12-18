import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/server/auth";
import { callRpc } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";

const PreviewFxSchema = z.object({
  rateDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  currencyCode: z.string().trim().min(3).max(6),
  newRate: z.string().trim().regex(/^\d+(\.\d+)?$/),
});

export async function POST(req: NextRequest) {
  try {
    const actor = await requireAdmin();
    const body = PreviewFxSchema.parse(await req.json());

    const preview = await callRpc<Record<string, unknown>>(actor, "preview_daily_fx_impact", {
      p_rate_date: body.rateDate,
      p_currency_code: body.currencyCode,
      p_new_rate: body.newRate,
      p_actor_id: actor.id,
    });

    return jsonNoStore(preview);
  } catch (err) {
    return handleApiError(err);
  }
}
