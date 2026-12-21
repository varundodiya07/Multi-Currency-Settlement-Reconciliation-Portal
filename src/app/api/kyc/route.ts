import { NextRequest } from "next/server";
import { z } from "zod";
import { maskIdNumber } from "@/lib/domain/utr";
import { assertMainAdminOrSensitiveApproval, requireAdmin } from "@/lib/server/auth";
import { decryptSensitiveValue, encryptSensitiveValue } from "@/lib/server/crypto";
import { emitRealtimeSignal, writeSystemAudit } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { queryWithActor } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseServerClient } from "@/lib/server/supabase";

const CreateKycSchema = z.object({
  entityId: z.string().uuid(),
  fullLegalName: z.string().trim().min(2).max(160),
  idNumber: z.string().trim().min(3).max(80),
  documentType: z.string().trim().min(2).max(80),
  kycStatus: z.enum(["pending", "verified", "rejected", "expired"]).default("pending"),
  notes: z.string().max(500).optional().default(""),
  fileIds: z.array(z.string().uuid()).optional().default([]),
});

export async function GET(req: NextRequest) {
  try {
    const actor = await requireAdmin();
    const { searchParams } = new URL(req.url);
    const entityId = searchParams.get("entityId")?.trim() || null;
    const includeArchived = searchParams.get("includeArchived") === "1";

    if (isLocalDevDbMode()) {
      const kycRes = await queryWithActor<Record<string, unknown>>(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `SELECT k.id, k.entity_id, e.name AS entity_name, e.role AS entity_role,
                k.full_legal_name, k.id_number_encrypted, k.id_number_masked,
                k.document_type, k.kyc_status, k.notes, k.archived_at,
                k.created_at, k.updated_at
         FROM public.kyc_records k
         JOIN public.entities e ON e.id = k.entity_id
         WHERE ($1::uuid IS NULL OR k.entity_id = $1::uuid)
           AND ($2::boolean OR k.archived_at IS NULL)
         ORDER BY (k.archived_at IS NOT NULL), k.created_at DESC`,
        [entityId, includeArchived]
      );

      const filesRes = await queryWithActor<{
        id: string;
        kyc_record_id: string;
        original_filename: string;
        mime_type: string;
        size_bytes: number;
        created_at: string;
      }>(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `SELECT id, kyc_record_id, original_filename, mime_type, size_bytes, created_at
         FROM public.file_objects
         WHERE category = 'kyc' AND kyc_record_id IS NOT NULL
         ORDER BY created_at DESC`
      );

      const records = kycRes.rows.map((rec) => {
        let idFull = String(rec.id_number_masked ?? "");
        try {
          if (actor.isMainAdmin && rec.id_number_encrypted) {
            idFull = decryptSensitiveValue(String(rec.id_number_encrypted));
          }
        } catch {
          // Keep masked if key rotated
        }
        const rest = { ...rec };
        delete rest.id_number_encrypted;
        return {
          ...rest,
          id_number_full: idFull,
          files: filesRes.rows.filter((f) => f.kyc_record_id === rec.id),
        };
      });

      if (entityId) {
        await writeSystemAudit(actor, "kyc.view", "kyc_records", entityId, null, {
          record_count: records.length,
        });
      }

      return jsonNoStore({ records });
    }

    const supabase = await createSupabaseServerClient();
    let kycQuery = supabase
      .from("kyc_records")
      .select(
        "id, entity_id, full_legal_name, id_number_encrypted, id_number_masked, document_type, kyc_status, notes, archived_at, created_at, updated_at, entities(name, role)"
      )
      .order("created_at", { ascending: false });

    if (entityId) kycQuery = kycQuery.eq("entity_id", entityId);
    if (!includeArchived) kycQuery = kycQuery.is("archived_at", null);

    const { data: kycRows, error: kycErr } = await kycQuery;
    if (kycErr) throw new Error(kycErr.message);

    const { data: files, error: filesErr } = await supabase
      .from("file_objects")
      .select("id, kyc_record_id, original_filename, mime_type, size_bytes, created_at")
      .eq("category", "kyc")
      .not("kyc_record_id", "is", null);
    if (filesErr) throw new Error(filesErr.message);

    const records = (kycRows ?? []).map((rec) => {
      let idFull = rec.id_number_masked;
      try {
        if (actor.isMainAdmin && rec.id_number_encrypted) {
          idFull = decryptSensitiveValue(String(rec.id_number_encrypted));
        }
      } catch {
        // Keep masked fallback
      }
      return {
        id: rec.id,
        entity_id: rec.entity_id,
        entity_name: (rec.entities as { name?: string } | null)?.name ?? "",
        entity_role: (rec.entities as { role?: string } | null)?.role ?? "",
        full_legal_name: rec.full_legal_name,
        id_number_masked: rec.id_number_masked,
        id_number_full: idFull,
        document_type: rec.document_type,
        kyc_status: rec.kyc_status,
        notes: rec.notes,
        archived_at: rec.archived_at ?? null,
        created_at: rec.created_at,
        updated_at: rec.updated_at,
        files: (files ?? []).filter((f) => f.kyc_record_id === rec.id),
      };
    });

    if (entityId) {
      await writeSystemAudit(actor, "kyc.view", "kyc_records", entityId, null, {
        record_count: records.length,
      });
    }

    return jsonNoStore({ records });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireAdmin();
    await assertMainAdminOrSensitiveApproval(actor, req.headers.get("x-main-admin-totp"));
    const body = CreateKycSchema.parse(await req.json());
    const masked = maskIdNumber(body.idNumber);
    const encryptedId = encryptSensitiveValue(body.idNumber);

    if (isLocalDevDbMode()) {
      const inserted = await queryWithActor<{ id: string }>(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `INSERT INTO public.kyc_records (
           entity_id, full_legal_name, id_number_encrypted, id_number_masked,
           document_type, kyc_status, notes, created_by, updated_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)
         RETURNING id`,
        [
          body.entityId,
          body.fullLegalName,
          encryptedId,
          masked,
          body.documentType,
          body.kycStatus,
          body.notes,
          actor.id,
        ]
      );
      const kycId = inserted.rows[0]?.id;
      if (!kycId) throw new Error("Failed to insert KYC record");

      if (body.fileIds.length > 0) {
        await queryWithActor(
          { pgRole: "authenticated", userId: actor.id, email: actor.email },
          `UPDATE public.file_objects
           SET kyc_record_id = $1, entity_id = $2
           WHERE id = ANY($3::uuid[]) AND category = 'kyc'`,
          [kycId, body.entityId, body.fileIds]
        );
      }

      await writeSystemAudit(actor, "kyc.create", "kyc_records", kycId, null, {
        entity_id: body.entityId,
        full_legal_name: body.fullLegalName,
        id_number_masked: masked,
        document_type: body.documentType,
        kyc_status: body.kycStatus,
        attached_files: body.fileIds.length,
      });
      await emitRealtimeSignal(["kyc", "entities", "audit"], kycId, "create");

      return jsonNoStore({ id: kycId, id_number_masked: masked }, 201);
    }

    const supabase = await createSupabaseServerClient();
    const { data: rec, error } = await supabase
      .from("kyc_records")
      .insert({
        entity_id: body.entityId,
        full_legal_name: body.fullLegalName,
        id_number_encrypted: encryptedId,
        id_number_masked: masked,
        document_type: body.documentType,
        kyc_status: body.kycStatus,
        notes: body.notes,
        created_by: actor.id,
        updated_by: actor.id,
      })
      .select("id")
      .single();

    if (error || !rec) throw new Error(error?.message || "Failed to create KYC record");

    if (body.fileIds.length > 0) {
      await supabase
        .from("file_objects")
        .update({ kyc_record_id: rec.id, entity_id: body.entityId })
        .in("id", body.fileIds)
        .eq("category", "kyc");
    }

    await writeSystemAudit(actor, "kyc.create", "kyc_records", rec.id, null, {
      entity_id: body.entityId,
      full_legal_name: body.fullLegalName,
      id_number_masked: masked,
      document_type: body.documentType,
      kyc_status: body.kycStatus,
      attached_files: body.fileIds.length,
    });
    await emitRealtimeSignal(["kyc", "entities", "audit"], rec.id, "create");

    return jsonNoStore({ id: rec.id, id_number_masked: masked }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
