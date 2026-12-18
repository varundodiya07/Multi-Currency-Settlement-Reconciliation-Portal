import { NextRequest } from "next/server";
import {
  MAX_UPLOAD_BYTES,
  detectMagicMimeType,
  generatePrivateObjectKey,
} from "@/lib/domain/files";
import { requireAuthenticatedUser } from "@/lib/server/auth";
import { writeSystemAudit } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { queryWithActor } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { deletePrivateObject, uploadPrivateObject } from "@/lib/server/storage";
import { createSupabaseAdminClient } from "@/lib/server/supabase";

const VALID_CATEGORIES = new Set(["kyc", "receipt", "dispute_proof"]);

export async function POST(req: NextRequest) {
  let uploadedKey: string | null = null;
  try {
    const actor = await requireAuthenticatedUser();
    const formData = await req.formData();

    const file = formData.get("file");
    const categoryRaw = String(formData.get("category") || "").trim();
    const entityId = String(formData.get("entityId") || "").trim() || null;
    const kycRecordId = String(formData.get("kycRecordId") || "").trim() || null;

    if (!VALID_CATEGORIES.has(categoryRaw)) {
      return jsonNoStore({ error: "Invalid file category" }, 400);
    }
    const category = categoryRaw as "kyc" | "receipt" | "dispute_proof";

    if (category === "kyc" && actor.role !== "admin") {
      return jsonNoStore({ error: "Forbidden: Staff cannot upload KYC documents" }, 403);
    }

    if (!(file instanceof File)) {
      return jsonNoStore({ error: "File field is required" }, 400);
    }

    if (file.size <= 0 || file.size > MAX_UPLOAD_BYTES) {
      return jsonNoStore(
        { error: "File must be non-empty and at most 10 MB" },
        400
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const detectedMime = detectMagicMimeType(buffer);
    if (!detectedMime) {
      return jsonNoStore(
        {
          error:
            "Unsupported or invalid file content. Only valid JPEG, PNG, WebP, or PDF files are accepted.",
        },
        400
      );
    }

    const objectKey = generatePrivateObjectKey(category, detectedMime);
    uploadedKey = objectKey;

    await uploadPrivateObject(objectKey, buffer, detectedMime);

    const safeFilename = (file.name || `upload.${detectedMime.split("/")[1]}`)
      .replace(/[^\w.\- ()]/g, "_")
      .slice(0, 140);

    let fileId: string;

    if (isLocalDevDbMode()) {
      const res = await queryWithActor<{ id: string }>(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `INSERT INTO public.file_objects (
           bucket_name, object_key, category, entity_id, kyc_record_id,
           original_filename, mime_type, size_bytes, uploaded_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id`,
        [
          "settlement-documents",
          objectKey,
          category,
          entityId,
          kycRecordId,
          safeFilename,
          detectedMime,
          buffer.length,
          actor.id,
        ]
      );
      fileId = res.rows[0]?.id ?? "";
    } else {
      const admin = createSupabaseAdminClient();
      const { data, error } = await admin
        .from("file_objects")
        .insert({
          bucket_name: "settlement-documents",
          object_key: objectKey,
          category,
          entity_id: entityId,
          kyc_record_id: kycRecordId,
          original_filename: safeFilename,
          mime_type: detectedMime,
          size_bytes: buffer.length,
          uploaded_by: actor.id,
        })
        .select("id")
        .single();

      if (error || !data) {
        throw new Error(error?.message || "Failed to save file metadata");
      }
      fileId = data.id;
    }

    if (!fileId) {
      throw new Error("Failed to persist file metadata");
    }

    await writeSystemAudit(
      actor,
      category === "kyc" ? "kyc.upload" : "file.upload",
      "file_objects",
      fileId,
      null,
      {
        category,
        mime_type: detectedMime,
        size_bytes: buffer.length,
        original_filename: safeFilename,
        entity_id: entityId,
      }
    );

    return jsonNoStore(
      {
        file: {
          id: fileId,
          category,
          original_filename: safeFilename,
          mime_type: detectedMime,
          size_bytes: buffer.length,
        },
      },
      201
    );
  } catch (err) {
    if (uploadedKey) {
      try {
        await deletePrivateObject(uploadedKey);
      } catch {
        // Best-effort cleanup of failed upload
      }
    }
    return handleApiError(err);
  }
}
