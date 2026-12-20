import { NextRequest } from "next/server";
import { z } from "zod";
import {
  assertMainAdminOrSensitiveApproval,
  enforcePanelAccess,
  requireAdmin,
  requirePanelUser,
} from "@/lib/server/auth";
import { callRpc } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { queryWithActor } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseServerClient } from "@/lib/server/supabase";

const UpdateDailyLimitSchema = z.object({
  dailyLimit: z.string().trim().regex(/^\d+(\.\d+)?$/, "Enter a valid nonnegative daily limit"),
  limitDate: z
    .string()
    .trim()
    .optional()
    .default("")
    .refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), "Limit date must be YYYY-MM-DD"),
  reason: z.string().trim().max(300).optional().default(""),
});

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePanelUser("bank");
    const { id } = await context.params;

    if (isLocalDevDbMode()) {
      const res = await queryWithActor<{
        id: string;
        account_id: string;
        limit_date: string;
        previous_limit: string;
        new_limit: string;
        reason: string;
        changed_by: string | null;
        created_at: string;
      }>(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `SELECT id, account_id, limit_date::text AS limit_date, previous_limit::text AS previous_limit,
                new_limit::text AS new_limit, reason, changed_by, created_at::text AS created_at
         FROM public.account_daily_limit_history
         WHERE account_id = $1
         ORDER BY limit_date DESC, created_at DESC
         LIMIT 40`,
        [id]
      );
      return jsonNoStore({ history: res.rows });
    }

    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("account_daily_limit_history")
      .select("id, account_id, limit_date, previous_limit, new_limit, reason, changed_by, created_at")
      .eq("account_id", id)
      .order("limit_date", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(40);
    if (error) throw new Error(error.message);

    return jsonNoStore({ history: data ?? [] });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAdmin();
    enforcePanelAccess(actor, "bank");
    await assertMainAdminOrSensitiveApproval(actor, req.headers.get("x-main-admin-totp"));
    const { id } = await context.params;
    const body = UpdateDailyLimitSchema.parse(await req.json());

    const account = await callRpc<Record<string, unknown>>(
      actor,
      "update_account_daily_limit",
      {
        p_account_id: id,
        p_daily_limit: body.dailyLimit,
        p_limit_date: body.limitDate ? body.limitDate : null,
        p_reason: body.reason,
        p_actor_id: actor.id,
      },
      ["accounts"]
    );

    return jsonNoStore({ account });
  } catch (err) {
    return handleApiError(err);
  }
}
