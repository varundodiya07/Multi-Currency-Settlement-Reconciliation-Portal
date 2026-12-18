import { NextRequest } from "next/server";
import { z } from "zod";
import { assertMainAdminOrSensitiveApproval, requireAdmin, requireAuthenticatedUser } from "@/lib/server/auth";
import { callRpc, callTableRpc } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";

const UpsertFxSchema = z.object({
  rateDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  currencyCode: z.string().trim().min(3).max(6),
  rateToUsdt: z.string().trim().regex(/^\d+(\.\d+)?$/),
  reason: z.string().max(300).optional().default(""),
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const actor = await requireAuthenticatedUser();
    const { searchParams } = new URL(req.url);
    const date = searchParams.get("date")?.trim();
    const currency = searchParams.get("currency")?.trim();

    if (!date || !currency) {
      return jsonNoStore({ error: "date and currency are required" }, 400);
    }

    const rows = await callTableRpc<{
      has_rate: boolean;
      rate_to_usdt: string | null;
      source_date: string | null;
      is_fallback: boolean;
    }>(actor, "resolve_fx_rate", {
      p_business_date: date,
      p_currency_code: currency,
    });

    const row = rows[0];
    return jsonNoStore({
      has_rate: Boolean(row?.has_rate),
      rate_to_usdt: row?.rate_to_usdt !== null && row?.rate_to_usdt !== undefined ? String(row.rate_to_usdt) : null,
      source_date: row?.source_date ?? null,
      is_fallback: Boolean(row?.is_fallback),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireAdmin();
    await assertMainAdminOrSensitiveApproval(actor, req.headers.get("x-main-admin-totp"));
    const body = UpsertFxSchema.parse(await req.json());

    const result = await callRpc<Record<string, unknown>>(
      actor,
      "upsert_daily_fx_rate",
      {
        p_rate_date: body.rateDate,
        p_currency_code: body.currencyCode,
        p_rate_to_usdt: body.rateToUsdt,
        p_reason: body.reason,
        p_idempotency_key: body.idempotencyKey ?? null,
        p_actor_id: actor.id,
      },
      ["daily_fx", "transactions"]
    );

    return jsonNoStore(result, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
