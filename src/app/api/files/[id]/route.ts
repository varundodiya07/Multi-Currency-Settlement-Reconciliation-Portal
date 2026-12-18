import { NextRequest } from "next/server";
import { requireAuthenticatedUser } from "@/lib/server/auth";
import { writeSystemAudit } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { execServiceQuery, queryWithActor } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { deletePrivateObject } from "@/lib/server/storage";
import { createSupabaseAdminClient } from "@/lib/server/supabase";

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAuthenticatedUser();
    const { id } = await context.params;

    let fileRow: {
      id: string;
      object_key: string;
      category: string;
      original_filename: string;
      uploaded_by: string | null;
      kyc_record_id: string | null;
      transaction_id: string | null;
      dispute_id: string | null;
    } | null = null;

    if (isLocalDevDbMode()) {
      const res = await execServiceQuery<NonNullable<typeof fileRow>>(
        `SELECT id, object_key, category, original_filename, uploaded_by,
                kyc_record_id, transaction_id, dispute_id
         FROM public.file_objects WHERE id = $1`,
        [id]
      );
      fileRow = res.rows[0] ?? null;
    } else {
      const admin = createSupabaseAdminClient();
      const { data } = await admin
        .from("file_objects")
        .select("id, object_key, category, original_filename, uploaded_by, kyc_record_id, transaction_id, dispute_id")
        .eq("id", id)
        .single();
      fileRow = data ?? null;
    }

    if (!fileRow) {
      return jsonNoStore({ error: "File not found" }, 404);
    }

    // Staff may ONLY discard unlinked draft attachments they uploaded themselves (never KYC or saved records)
    if (actor.role !== "admin") {
      const isOwnDraft =
        fileRow.category !== "kyc" &&
        fileRow.uploaded_by === actor.id &&
        !fileRow.kyc_record_id &&
        !fileRow.transaction_id &&
        !fileRow.dispute_id;

      if (!isOwnDraft) {
        return jsonNoStore(
          { error: "Forbidden: Only Administrators can delete committed or KYC documents" },
          403
        );
      }
    }

    await deletePrivateObject(fileRow.object_key);

    if (isLocalDevDbMode()) {
      if (actor.role === "admin") {
        await queryWithActor(
          { pgRole: "authenticated", userId: actor.id, email: actor.email },
          `DELETE FROM public.file_objects WHERE id = $1`,
          [id]
        );
      } else {
        await execServiceQuery(`DELETE FROM public.file_objects WHERE id = $1`, [id]);
      }
    } else {
      const admin = createSupabaseAdminClient();
      const { error } = await admin.from("file_objects").delete().eq("id", id);
      if (error) throw new Error(error.message);
    }

    await writeSystemAudit(
      actor,
      fileRow.category === "kyc" ? "kyc.delete" : "file.delete",
      "file_objects",
      id,
      { category: fileRow.category, original_filename: fileRow.original_filename },
      null
    );

    return jsonNoStore({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
