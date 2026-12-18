import crypto from "node:crypto";
import { getPersistentLocalSecret, isLocalDevDbMode } from "./runtime";

function getEncryptionKey(): Buffer {
  const secret =
    process.env.KYC_ENCRYPTION_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.LOCAL_AUTH_SECRET?.trim();

  if (secret && secret.length >= 16) {
    return crypto.createHash("sha256").update(`kyc-aes-key:${secret}`).digest();
  }

  if (isLocalDevDbMode() || process.env.NODE_ENV === "test") {
    return crypto
      .createHash("sha256")
      .update(`kyc-aes-key:${getPersistentLocalSecret()}`)
      .digest();
  }

  throw new Error(
    "Missing KYC_ENCRYPTION_KEY or SUPABASE_SERVICE_ROLE_KEY for private KYC encryption."
  );
}

export function encryptSensitiveValue(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString("base64url")}:${tag.toString("base64url")}:${encrypted.toString("base64url")}`;
}

export function decryptSensitiveValue(ciphertext: string): string {
  if (!ciphertext.startsWith("enc:v1:")) {
    return ciphertext;
  }
  const parts = ciphertext.split(":");
  if (parts.length !== 5) {
    throw new Error("Invalid encrypted payload format");
  }
  const [, , ivB64, tagB64, dataB64] = parts;
  if (!ivB64 || !tagB64 || !dataB64) {
    throw new Error("Malformed encrypted payload");
  }
  const key = getEncryptionKey();
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(ivB64, "base64url")
  );
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, "base64url")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}
