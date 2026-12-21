import { NextRequest } from "next/server";
import { z } from "zod";
import { assertMainAdminOrSensitiveApproval, requireAdmin } from "@/lib/server/auth";
import { emitRealtimeSignal, writeSystemAudit } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { queryWithActor } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { deletePrivateObject } from "@/lib/server/storage";
import { createSupabaseAdminClient, createSupabaseServerClient } from "@/lib/server/supabase";

const KycLifecycleSchema = z.object({
  action: z.enum(["archive", "recover", "delete"]),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAdmin();
    await assertMainAdminOrSensitiveApproval(actor, req.headers.get("x-main-admin-totp"));
    const { id } = await context.params;
    const body = KycLifecycleSchema.parse(await req.json());

    if (body.action === "archive" || body.action === "recover") {
      const archivedVal = body.action === "archive" ? new Date().toISOString() : null;
      const archivedBy = body.action === "archive" ? actor.id : null;

      if (isLocalDevDbMode()) {
        const res = await queryWithActor<{ id: string; full_legal_name: string }>(
          { pgRole: "authenticated", userId: actor.id, email: actor.email },
          `UPDATE public.kyc_records
           SET archived_at = $1, archived_by = $2, updated_by = $3, updated_at = now()
           WHERE id = $4
           RETURNING id, full_legal_name`,
          [archivedVal, archivedBy, actor.id, id]
        );
        const rec = res.rows[0];
        if (!rec) return jsonNoStore({ error: "KYC record not found" }, 404);
        await writeSystemAudit(actor, `kyc.${body.action}`, "kyc_records", id, null, {
          full_legal_name: rec.full_legal_name,
        });
        return jsonNoStore({ ok: true, action: body.action });
      }

      const supabase = await createSupabaseServerClient();
      const { data, error } = await supabase
        .from("kyc_records")
        .update({ archived_at: archivedVal, archived_by: archivedBy, updated_by: actor.id })
        .eq("id", id)
        .select("id, full_legal_name")
        .single();
      if (error || !data) return jsonNoStore({ error: error?.message || "KYC record not found" }, 404);

      await writeSystemAudit(actor, `kyc.${body.action}`, "kyc_records", id, null, {
        full_legal_name: data.full_legal_name,
      });
      await emitRealtimeSignal(["kyc", "entities", "audit"], id, body.action);
      return jsonNoStore({ ok: true, action: body.action });
    }

    // Permanent delete: remove private storage files & DB record
    if (isLocalDevDbMode()) {
      const filesRes = await queryWithActor<{ id: string; object_key: string }>(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `SELECT id, object_key FROM public.file_objects WHERE kyc_record_id = $1`,
        [id]
      );
      for (const f of filesRes.rows) {
        await deletePrivateObject(f.object_key);
      }
      await queryWithActor(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `DELETE FROM public.kyc_records WHERE id = $1`,
        [id]
      );
    } else {
      const admin = createSupabaseAdminClient();
      const { data: files } = await admin
        .from("file_objects")
        .select("id, object_key")
        .eq("kyc_record_id", id);
      for (const f of files ?? []) {
        await deletePrivateObject(f.object_key);
      }
      const { error } = await admin.from("kyc_records").delete().eq("id", id);
      if (error) throw new Error(error.message);
    }

    await writeSystemAudit(actor, "kyc.delete", "kyc_records", id, null, { permanent: true });
    await emitRealtimeSignal(["kyc", "entities", "audit"], id, "delete");
    return jsonNoStore({ ok: true, action: "delete" });
  } catch (err) {
    return handleApiError(err);
  }
}
