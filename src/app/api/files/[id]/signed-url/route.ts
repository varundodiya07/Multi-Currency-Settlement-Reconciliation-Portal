import { NextRequest } from "next/server";
import { requireAuthenticatedUser } from "@/lib/server/auth";
import { getAppSettings, writeSystemAudit } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { execServiceQuery } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createShortLivedSignedUrl } from "@/lib/server/storage";
import { createSupabaseAdminClient } from "@/lib/server/supabase";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAuthenticatedUser();
    const { id } = await context.params;
    const { searchParams } = new URL(req.url);
    const requestedTtl = Number(searchParams.get("ttl") || "0");

    let fileRow: {
      id: string;
      object_key: string;
      category: string;
      original_filename: string;
      mime_type: string;
      size_bytes: number;
      uploaded_by: string | null;
      entity_id: string | null;
    } | null = null;

    if (isLocalDevDbMode()) {
      const res = await execServiceQuery<{
        id: string;
        object_key: string;
        category: string;
        original_filename: string;
        mime_type: string;
        size_bytes: number;
        uploaded_by: string | null;
        entity_id: string | null;
      }>(
        `SELECT id, object_key, category, original_filename, mime_type, size_bytes, uploaded_by, entity_id
         FROM public.file_objects WHERE id = $1 LIMIT 1`,
        [id]
      );
      fileRow = res.rows[0] ?? null;
    } else {
      const admin = createSupabaseAdminClient();
      const { data } = await admin
        .from("file_objects")
        .select("id, object_key, category, original_filename, mime_type, size_bytes, uploaded_by, entity_id")
        .eq("id", id)
        .single();
      fileRow = data ?? null;
    }

    if (!fileRow) {
      return jsonNoStore({ error: "File not found" }, 404);
    }

    if (actor.role !== "admin") {
      if (fileRow.category === "kyc") {
        return jsonNoStore({ error: "Forbidden: Staff cannot access KYC documents" }, 403);
      }
      if (fileRow.uploaded_by !== actor.id) {
        return jsonNoStore(
          { error: "Forbidden: You can only view files you uploaded" },
          403
        );
      }
    }

    const settings = await getAppSettings(actor);
    const defaultTtl = settings?.default_signed_url_ttl_seconds ?? 60;
    const ttlSeconds =
      isLocalDevDbMode() && requestedTtl >= 1 && requestedTtl <= 300
        ? requestedTtl
        : defaultTtl;

    const { signedUrl, expiresAt } = await createShortLivedSignedUrl(
      fileRow.object_key,
      fileRow.id,
      ttlSeconds
    );

    if (fileRow.category === "kyc") {
      // Never log the signedUrl itself in audit_events!
      await writeSystemAudit(actor, "kyc.view", "file_objects", fileRow.id, null, {
        category: "kyc",
        original_filename: fileRow.original_filename,
        entity_id: fileRow.entity_id,
      });
    }

    return jsonNoStore({
      signedUrl,
      expiresAt,
      ttlSeconds,
      originalFilename: fileRow.original_filename,
      mimeType: fileRow.mime_type,
      sizeBytes: fileRow.size_bytes,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
