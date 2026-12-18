import { NextRequest } from "next/server";
import { assertMainAdminOrSensitiveApproval, requireAdmin } from "@/lib/server/auth";
import { writeSystemAudit } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { queryWithActor } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseServerClient } from "@/lib/server/supabase";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAdmin();
    await assertMainAdminOrSensitiveApproval(actor, req.headers.get("x-main-admin-totp"));
    const { id } = await context.params;

    let row: {
      id: string;
      name: string;
      currency_code: string;
      account_identifier: string;
    } | null = null;

    if (isLocalDevDbMode()) {
      const res = await queryWithActor<{
        id: string;
        name: string;
        currency_code: string;
        account_identifier: string;
      }>(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `SELECT id, name, currency_code, account_identifier
         FROM public.accounts WHERE id = $1 LIMIT 1`,
        [id]
      );
      row = res.rows[0] ?? null;
    } else {
      const supabase = await createSupabaseServerClient();
      const { data, error } = await supabase
        .from("accounts")
        .select("id, name, currency_code, account_identifier")
        .eq("id", id)
        .single();
      if (error && error.code !== "PGRST116") throw new Error(error.message);
      row = data ?? null;
    }

    if (!row) {
      return jsonNoStore({ error: "Account not found" }, 404);
    }

    // Never store raw bank/wallet identifier in audit logs!
    await writeSystemAudit(actor, "account.identifier_reveal", "accounts", id, null, {
      name: row.name,
      currency_code: row.currency_code,
    });

    return jsonNoStore({ accountIdentifier: row.account_identifier });
  } catch (err) {
    return handleApiError(err);
  }
}
