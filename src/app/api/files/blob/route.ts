import { NextRequest } from "next/server";
import { execServiceQuery } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import {
  readLocalPrivateObjectBytes,
  verifyLocalSignedBlobParams,
} from "@/lib/server/storage";

export async function GET(req: NextRequest) {
  if (!isLocalDevDbMode()) {
    return new Response("Not found", { status: 404 });
  }

  const { searchParams } = new URL(req.url);
  const fileId = searchParams.get("id") || "";
  const exp = searchParams.get("exp");
  const sig = searchParams.get("sig");

  if (!fileId) {
    return new Response("Missing file id", { status: 400 });
  }

  const res = await execServiceQuery<{
    id: string;
    object_key: string;
    original_filename: string;
    mime_type: string;
  }>(
    `SELECT id, object_key, original_filename, mime_type
     FROM public.file_objects WHERE id = $1 LIMIT 1`,
    [fileId]
  );

  const row = res.rows[0];
  if (!row) {
    return new Response("File not found", { status: 404 });
  }

  const check = verifyLocalSignedBlobParams(row.id, row.object_key, exp, sig);
  if (!check.ok) {
    return new Response(JSON.stringify({ error: check.reason }), {
      status: check.status,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    });
  }

  try {
    const bytes = readLocalPrivateObjectBytes(row.object_key);
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": row.mime_type,
        "Content-Disposition": `inline; filename="${row.original_filename.replace(/"/g, "")}"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store, private",
      },
    });
  } catch {
    return new Response("Object missing", { status: 404 });
  }
}
