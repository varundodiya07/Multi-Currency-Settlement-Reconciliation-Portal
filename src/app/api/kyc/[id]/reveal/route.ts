import { NextRequest } from "next/server";
import { assertMainAdminOrSensitiveApproval, requireAdmin } from "@/lib/server/auth";
import { decryptSensitiveValue } from "@/lib/server/crypto";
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
      entity_id: string;
      document_type: string;
      id_number_encrypted: string;
    } | null = null;

    if (isLocalDevDbMode()) {
      const res = await queryWithActor<{
        id: string;
        entity_id: string;
        document_type: string;
        id_number_encrypted: string;
      }>(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `SELECT id, entity_id, document_type, id_number_encrypted
         FROM public.kyc_records WHERE id = $1 LIMIT 1`,
        [id]
      );
      row = res.rows[0] ?? null;
    } else {
      const supabase = await createSupabaseServerClient();
      const { data, error } = await supabase
        .from("kyc_records")
        .select("id, entity_id, document_type, id_number_encrypted")
        .eq("id", id)
        .single();
      if (error && error.code !== "PGRST116") throw new Error(error.message);
      row = data ?? null;
    }

    if (!row) {
      return jsonNoStore({ error: "KYC record not found" }, 404);
    }

    const idNumber = decryptSensitiveValue(row.id_number_encrypted);

    // Never store plaintext ID number in audit_events!
    await writeSystemAudit(actor, "kyc.id_reveal", "kyc_records", id, null, {
      entity_id: row.entity_id,
      document_type: row.document_type,
    });

    return jsonNoStore({ idNumber });
  } catch (err) {
    return handleApiError(err);
  }
}
