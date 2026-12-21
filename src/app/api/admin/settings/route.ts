import { NextRequest } from "next/server";
import { z } from "zod";
import { isValidIanaTimeZone } from "@/lib/domain/time";
import { assertMainAdminOrSensitiveApproval, requireAdmin } from "@/lib/server/auth";
import { emitRealtimeSignal, getAppSettings, queryCurrencies, writeSystemAudit } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { execServiceQuery, queryWithActor } from "@/lib/server/local-pg";
import { fetchAdminSettingsData } from "@/lib/server/portal-loaders";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseAdminClient, createSupabaseServerClient } from "@/lib/server/supabase";

const UpdateSettingsSchema = z.object({
  businessTimezone: z
    .string()
    .trim()
    .min(3)
    .max(64)
    .refine(isValidIanaTimeZone, "Invalid IANA timezone identifier (e.g. Asia/Kolkata)")
    .optional(),
  signedUrlTtlSeconds: z.number().int().min(15).max(300).optional(),
  newCurrency: z
    .object({
      code: z.string().trim().toUpperCase().regex(/^[A-Z]{3,6}$/),
      name: z.string().trim().min(2).max(60),
      symbol: z.string().trim().min(1).max(10),
      decimalScale: z.number().int().min(0).max(8),
    })
    .optional(),
  editCurrency: z
    .object({
      code: z.string().trim().toUpperCase().regex(/^[A-Z]{3,6}$/),
      name: z.string().trim().min(2).max(60),
      symbol: z.string().trim().min(1).max(10),
    })
    .optional(),
  toggleCurrency: z
    .object({
      code: z.string().trim().toUpperCase(),
      isActive: z.boolean(),
    })
    .optional(),
});

export async function GET() {
  try {
    const actor = await requireAdmin();
    return jsonNoStore(await fetchAdminSettingsData(actor));
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const actor = await requireAdmin();
    await assertMainAdminOrSensitiveApproval(actor, req.headers.get("x-main-admin-totp"));
    const body = UpdateSettingsSchema.parse(await req.json());

    if (body.businessTimezone || body.signedUrlTtlSeconds !== undefined) {
      if (isLocalDevDbMode()) {
        await queryWithActor(
          { pgRole: "authenticated", userId: actor.id, email: actor.email },
          `UPDATE public.app_settings
           SET business_timezone = COALESCE($1, business_timezone),
               default_signed_url_ttl_seconds = COALESCE($2, default_signed_url_ttl_seconds),
               updated_by = $3,
               updated_at = now()
           WHERE id = 1`,
          [body.businessTimezone ?? null, body.signedUrlTtlSeconds ?? null, actor.id]
        );
      } else {
        const supabase = await createSupabaseServerClient();
        const updates: Record<string, unknown> = { updated_by: actor.id };
        if (body.businessTimezone) updates.business_timezone = body.businessTimezone;
        if (body.signedUrlTtlSeconds !== undefined) {
          updates.default_signed_url_ttl_seconds = body.signedUrlTtlSeconds;
        }
        const { error } = await supabase.from("app_settings").update(updates).eq("id", 1);
        if (error) throw new Error(error.message);
      }

      await writeSystemAudit(actor, "settings.update", "app_settings", "1", null, {
        businessTimezone: body.businessTimezone,
        signedUrlTtlSeconds: body.signedUrlTtlSeconds,
      });
    }

    if (body.newCurrency) {
      const c = body.newCurrency;
      if (isLocalDevDbMode()) {
        await queryWithActor(
          { pgRole: "authenticated", userId: actor.id, email: actor.email },
          `INSERT INTO public.currencies (code, name, symbol, decimal_scale, is_active, is_settlement_base, sort_order)
           VALUES ($1, $2, $3, $4, true, false, 50)`,
          [c.code, c.name, c.symbol, c.decimalScale]
        );
      } else {
        const supabase = await createSupabaseServerClient();
        const { error } = await supabase.from("currencies").insert({
          code: c.code,
          name: c.name,
          symbol: c.symbol,
          decimal_scale: c.decimalScale,
          is_active: true,
          is_settlement_base: false,
          sort_order: 50,
        });
        if (error) throw new Error(error.message);
      }
      await writeSystemAudit(actor, "currency.create", "currencies", c.code, null, c);
    }

    if (body.editCurrency) {
      const ec = body.editCurrency;
      if (isLocalDevDbMode()) {
        await queryWithActor(
          { pgRole: "authenticated", userId: actor.id, email: actor.email },
          `UPDATE public.currencies SET name = $1, symbol = $2 WHERE code = $3`,
          [ec.name, ec.symbol, ec.code]
        );
      } else {
        const supabase = await createSupabaseServerClient();
        const { error } = await supabase
          .from("currencies")
          .update({ name: ec.name, symbol: ec.symbol })
          .eq("code", ec.code);
        if (error) throw new Error(error.message);
      }
      await writeSystemAudit(actor, "currency.update", "currencies", ec.code, null, ec);
    }

    if (body.toggleCurrency) {
      const t = body.toggleCurrency;
      if (t.code === "USDT" && !t.isActive) {
        return jsonNoStore({ error: "Cannot deactivate USDT settlement base currency" }, 400);
      }
      if (isLocalDevDbMode()) {
        await queryWithActor(
          { pgRole: "authenticated", userId: actor.id, email: actor.email },
          `UPDATE public.currencies SET is_active = $1 WHERE code = $2`,
          [t.isActive, t.code]
        );
      } else {
        const supabase = await createSupabaseServerClient();
        const { error } = await supabase
          .from("currencies")
          .update({ is_active: t.isActive })
          .eq("code", t.code);
        if (error) throw new Error(error.message);
      }
      await writeSystemAudit(actor, "currency.toggle", "currencies", t.code, null, t);
    }

    const [settings, currencies] = await Promise.all([
      getAppSettings(actor),
      queryCurrencies(actor),
    ]);
    await emitRealtimeSignal(["app_settings", "currencies", "audit"], "settings", "update");
    return jsonNoStore({ settings, currencies });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const actor = await requireAdmin();
    await assertMainAdminOrSensitiveApproval(actor, req.headers.get("x-main-admin-totp"));
    const { searchParams } = new URL(req.url);
    const code = searchParams.get("currency")?.trim().toUpperCase();
    if (!code) return jsonNoStore({ error: "Currency code is required" }, 400);
    if (code === "USDT") {
      return jsonNoStore({ error: "Cannot delete settlement base currency USDT" }, 400);
    }

    if (isLocalDevDbMode()) {
      const refCheck = await execServiceQuery<{ has_refs: boolean }>(
        `SELECT (
           EXISTS (SELECT 1 FROM public.accounts WHERE currency_code = $1)
           OR EXISTS (SELECT 1 FROM public.entities WHERE currency_code = $1)
           OR EXISTS (SELECT 1 FROM public.transactions WHERE currency_code = $1)
           OR EXISTS (SELECT 1 FROM public.daily_fx_rates WHERE currency_code = $1)
           OR EXISTS (SELECT 1 FROM public.payouts WHERE currency_code = $1)
           OR EXISTS (SELECT 1 FROM public.disputes WHERE currency_code = $1)
           OR EXISTS (SELECT 1 FROM public.transfers WHERE from_currency = $1 OR to_currency = $1)
         ) AS has_refs`,
        [code]
      );
      if (refCheck.rows[0]?.has_refs) {
        return jsonNoStore(
          { error: `Currency ${code} has existing accounts, entities, FX rates, or transactions; use Disable instead.` },
          400
        );
      }
      await queryWithActor(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `DELETE FROM public.currencies WHERE code = $1`,
        [code]
      );
    } else {
      const admin = createSupabaseAdminClient();
      const [{ count: accCnt }, { count: entCnt }, { count: txCnt }, { count: fxCnt }] = await Promise.all([
        admin.from("accounts").select("id", { count: "exact", head: true }).eq("currency_code", code),
        admin.from("entities").select("id", { count: "exact", head: true }).eq("currency_code", code),
        admin.from("transactions").select("id", { count: "exact", head: true }).eq("currency_code", code),
        admin.from("daily_fx_rates").select("id", { count: "exact", head: true }).eq("currency_code", code),
      ]);
      if ((accCnt ?? 0) + (entCnt ?? 0) + (txCnt ?? 0) + (fxCnt ?? 0) > 0) {
        return jsonNoStore(
          { error: `Currency ${code} has existing records; use Disable instead.` },
          400
        );
      }
      const { error } = await admin.from("currencies").delete().eq("code", code);
      if (error) throw new Error(error.message);
    }

    await writeSystemAudit(actor, "currency.delete", "currencies", code, { code }, null);
    await emitRealtimeSignal(["app_settings", "currencies", "audit"], code, "currency_delete");
    const [settings, currencies] = await Promise.all([getAppSettings(actor), queryCurrencies(actor)]);
    return jsonNoStore({ settings, currencies });
  } catch (err) {
    return handleApiError(err);
  }
}
