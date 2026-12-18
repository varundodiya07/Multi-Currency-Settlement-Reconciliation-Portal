import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getPersistentLocalSecret, isLocalDevDbMode } from "./runtime";
import { createSupabaseAdminClient } from "./supabase";

const BUCKET_NAME = "settlement-documents";

function getStorageDir(): string {
  const configured = process.env.LOCAL_STORAGE_DIR || ".local-data/storage";
  return path.isAbsolute(configured) ? configured : path.join(process.cwd(), configured);
}

function getStorageSignSecret(): string {
  return getPersistentLocalSecret();
}

function safeResolveLocalObject(objectKey: string): string {
  const base = path.resolve(getStorageDir());
  const normalized = objectKey.replace(/^\/+/, "");
  const resolved = path.resolve(base, normalized);
  if (!resolved.startsWith(base + path.sep)) {
    throw new Error("Invalid storage object path");
  }
  return resolved;
}

export async function uploadPrivateObject(
  objectKey: string,
  buffer: Buffer,
  contentType: string
): Promise<void> {
  if (isLocalDevDbMode()) {
    const dest = safeResolveLocalObject(objectKey);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, buffer);
    return;
  }

  const admin = createSupabaseAdminClient();
  const { error } = await admin.storage.from(BUCKET_NAME).upload(objectKey, buffer, {
    contentType,
    upsert: false,
  });
  if (error) {
    throw new Error(`Storage upload failed: ${error.message}`);
  }
}

export async function deletePrivateObject(objectKey: string): Promise<void> {
  if (isLocalDevDbMode()) {
    const dest = safeResolveLocalObject(objectKey);
    if (fs.existsSync(dest)) {
      fs.unlinkSync(dest);
    }
    return;
  }

  const admin = createSupabaseAdminClient();
  const { error } = await admin.storage.from(BUCKET_NAME).remove([objectKey]);
  if (error) {
    throw new Error(`Storage deletion failed: ${error.message}`);
  }
}

export async function createShortLivedSignedUrl(
  objectKey: string,
  fileId: string,
  ttlSeconds = 60
): Promise<{ signedUrl: string; expiresAt: string }> {
  const minTtl = isLocalDevDbMode() ? 1 : 15;
  const clampedTtl = Math.max(minTtl, Math.min(300, ttlSeconds));
  const expiresAtEpoch = Math.floor(Date.now() / 1000) + clampedTtl;
  const expiresAt = new Date(expiresAtEpoch * 1000).toISOString();

  if (isLocalDevDbMode()) {
    const payload = `${fileId}:${objectKey}:${expiresAtEpoch}`;
    const sig = crypto
      .createHmac("sha256", getStorageSignSecret())
      .update(payload)
      .digest("base64url");
    const params = new URLSearchParams({
      id: fileId,
      exp: String(expiresAtEpoch),
      sig,
    });
    return {
      signedUrl: `/api/files/blob?${params.toString()}`,
      expiresAt,
    };
  }

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.storage
    .from(BUCKET_NAME)
    .createSignedUrl(objectKey, clampedTtl);

  if (error || !data?.signedUrl) {
    throw new Error(`Signed URL generation failed: ${error?.message ?? "unknown error"}`);
  }

  return {
    signedUrl: data.signedUrl,
    expiresAt,
  };
}

export function verifyLocalSignedBlobParams(
  fileId: string,
  objectKey: string,
  expStr: string | null,
  sig: string | null
): { ok: true } | { ok: false; reason: string; status: number } {
  if (!expStr || !sig) {
    return { ok: false, reason: "Missing signature parameters", status: 401 };
  }
  const exp = Number(expStr);
  if (!Number.isFinite(exp)) {
    return { ok: false, reason: "Invalid expiry", status: 401 };
  }
  if (Math.floor(Date.now() / 1000) > exp) {
    return { ok: false, reason: "Signed URL has expired", status: 401 };
  }
  const payload = `${fileId}:${objectKey}:${exp}`;
  const expected = crypto
    .createHmac("sha256", getStorageSignSecret())
    .update(payload)
    .digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { ok: false, reason: "Invalid signed URL signature", status: 403 };
  }
  return { ok: true };
}

export function readLocalPrivateObjectBytes(objectKey: string): Buffer {
  const dest = safeResolveLocalObject(objectKey);
  if (!fs.existsSync(dest)) {
    throw new Error("File object not found in private storage");
  }
  return fs.readFileSync(dest);
}
