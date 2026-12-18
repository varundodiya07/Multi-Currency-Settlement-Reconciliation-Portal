import { NextRequest } from "next/server";
import { normalizeUtr } from "@/lib/domain/utr";
import { requireAuthenticatedUser } from "@/lib/server/auth";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { execServiceQuery } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseAdminClient } from "@/lib/server/supabase";

export async function GET(req: NextRequest) {
  try {
    await requireAuthenticatedUser();
    const { searchParams } = new URL(req.url);
    const rawUtr = searchParams.get("utr") || "";
    const normalized = normalizeUtr(rawUtr);

    if (!normalized) {
      return jsonNoStore({ exists: false, normalizedUtr: "" });
    }

    if (isLocalDevDbMode()) {
      const res = await execServiceQuery<{
        id: string;
        utr: string;
        status: string;
        currency_code: string;
        gross_amount: string;
      }>(
        `SELECT id, utr, status, currency_code, gross_amount::text
         FROM public.transactions
         WHERE utr_normalized = $1 AND status <> 'voided'
         LIMIT 1`,
        [normalized]
      );
      const row = res.rows[0];
      return jsonNoStore({
        exists: Boolean(row),
        normalizedUtr: normalized,
        existingId: row?.id ?? null,
        existingUtr: row?.utr ?? null,
        existingStatus: row?.status ?? null,
        currencyCode: row?.currency_code ?? null,
        grossAmount: row?.gross_amount ?? null,
      });
    }

    const admin = createSupabaseAdminClient();
    const { data, error } = await admin
      .from("transactions")
      .select("id, utr, status, currency_code, gross_amount")
      .eq("utr_normalized", normalized)
      .neq("status", "voided")
      .limit(1);
    if (error) throw new Error(error.message);

    const row = data?.[0];
    return jsonNoStore({
      exists: Boolean(row),
      normalizedUtr: normalized,
      existingId: row?.id ?? null,
      existingUtr: row?.utr ?? null,
      existingStatus: row?.status ?? null,
      currencyCode: row?.currency_code ?? null,
      grossAmount: row?.gross_amount ? String(row.gross_amount) : null,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
