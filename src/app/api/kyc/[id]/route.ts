import { NextRequest } from "next/server";
import { z } from "zod";
import { assertMainAdminOrSensitiveApproval, requireAdmin } from "@/lib/server/auth";
import { emitRealtimeSignal, writeSystemAudit } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { queryWithActor } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { deletePrivateObject } from "@/lib/server/storage";
import { createSupabaseServerClient } from "@/lib/server/supabase";

const UpdateKycSchema = z.object({
  kycStatus: z.enum(["pending", "verified", "rejected", "expired"]).optional(),
  notes: z.string().max(500).optional(),
  addFileIds: z.array(z.string().uuid()).optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAdmin();
    await assertMainAdminOrSensitiveApproval(actor, req.headers.get("x-main-admin-totp"));
    const { id } = await context.params;
    const body = UpdateKycSchema.parse(await req.json());

    if (isLocalDevDbMode()) {
      const prevRes = await queryWithActor<{
        id: string;
        entity_id: string;
        kyc_status: string;
        notes: string;
      }>(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `SELECT id, entity_id, kyc_status, notes FROM public.kyc_records WHERE id = $1`,
        [id]
      );
      const prev = prevRes.rows[0];
      if (!prev) return jsonNoStore({ error: "KYC record not found" }, 404);

      await queryWithActor(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `UPDATE public.kyc_records
         SET kyc_status = COALESCE($1, kyc_status),
             notes = COALESCE($2, notes),
             updated_by = $3,
             updated_at = now()
         WHERE id = $4`,
        [body.kycStatus ?? null, body.notes ?? null, actor.id, id]
      );

      if (body.addFileIds && body.addFileIds.length > 0) {
        await queryWithActor(
          { pgRole: "authenticated", userId: actor.id, email: actor.email },
          `UPDATE public.file_objects
           SET kyc_record_id = $1, entity_id = $2
           WHERE id = ANY($3::uuid[]) AND category = 'kyc'`,
          [id, prev.entity_id, body.addFileIds]
        );
      }

      await writeSystemAudit(
        actor,
        "kyc.update",
        "kyc_records",
        id,
        { kyc_status: prev.kyc_status },
        { kyc_status: body.kycStatus ?? prev.kyc_status }
      );
      await emitRealtimeSignal(["kyc", "entities", "audit"], id, "update");
      return jsonNoStore({ ok: true });
    }

    const supabase = await createSupabaseServerClient();
    const { data: prev, error: fetchErr } = await supabase
      .from("kyc_records")
      .select("id, entity_id, kyc_status, notes")
      .eq("id", id)
      .single();
    if (fetchErr || !prev) return jsonNoStore({ error: "KYC record not found" }, 404);

    const updates: Record<string, unknown> = { updated_by: actor.id };
    if (body.kycStatus) updates.kyc_status = body.kycStatus;
    if (body.notes !== undefined) updates.notes = body.notes;

    const { error } = await supabase.from("kyc_records").update(updates).eq("id", id);
    if (error) throw new Error(error.message);

    if (body.addFileIds && body.addFileIds.length > 0) {
      await supabase
        .from("file_objects")
        .update({ kyc_record_id: id, entity_id: prev.entity_id })
        .in("id", body.addFileIds)
        .eq("category", "kyc");
    }

    await writeSystemAudit(
      actor,
      "kyc.update",
      "kyc_records",
      id,
      { kyc_status: prev.kyc_status },
      { kyc_status: body.kycStatus ?? prev.kyc_status }
    );
    await emitRealtimeSignal(["kyc", "entities", "audit"], id, "update");
    return jsonNoStore({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAdmin();
    await assertMainAdminOrSensitiveApproval(actor, req.headers.get("x-main-admin-totp"));
    const { id } = await context.params;

    if (isLocalDevDbMode()) {
      const kycRes = await queryWithActor<{
        id: string;
        entity_id: string;
        id_number_masked: string;
        document_type: string;
      }>(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `SELECT id, entity_id, id_number_masked, document_type FROM public.kyc_records WHERE id = $1`,
        [id]
      );
      const rec = kycRes.rows[0];
      if (!rec) return jsonNoStore({ error: "KYC record not found" }, 404);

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

      await writeSystemAudit(
        actor,
        "kyc.delete",
        "kyc_records",
        id,
        {
          entity_id: rec.entity_id,
          id_number_masked: rec.id_number_masked,
          document_type: rec.document_type,
          deleted_files: filesRes.rows.length,
        },
        null
      );
      await emitRealtimeSignal(["kyc", "entities", "audit"], id, "delete");

      return jsonNoStore({ ok: true, deletedFiles: filesRes.rows.length });
    }

    const supabase = await createSupabaseServerClient();
    const { data: rec, error: fetchErr } = await supabase
      .from("kyc_records")
      .select("id, entity_id, id_number_masked, document_type")
      .eq("id", id)
      .single();
    if (fetchErr || !rec) return jsonNoStore({ error: "KYC record not found" }, 404);

    const { data: files } = await supabase
      .from("file_objects")
      .select("id, object_key")
      .eq("kyc_record_id", id);

    for (const f of files ?? []) {
      await deletePrivateObject(f.object_key);
    }

    const { error: delErr } = await supabase.from("kyc_records").delete().eq("id", id);
    if (delErr) throw new Error(delErr.message);

    await writeSystemAudit(
      actor,
      "kyc.delete",
      "kyc_records",
      id,
      {
        entity_id: rec.entity_id,
        id_number_masked: rec.id_number_masked,
        document_type: rec.document_type,
        deleted_files: (files ?? []).length,
      },
      null
    );
    await emitRealtimeSignal(["kyc", "entities", "audit"], id, "delete");

    return jsonNoStore({ ok: true, deletedFiles: (files ?? []).length });
  } catch (err) {
    return handleApiError(err);
  }
}
