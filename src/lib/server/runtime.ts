import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const globalForSecret = globalThis as unknown as {
  __settlementPersistentLocalSecret?: string;
};

export function isLocalDevDbMode(): boolean {
  return process.env.LOCAL_DEV_DB === "1";
}

export function getSupabaseEnv(): {
  url: string;
  anonKey: string;
  serviceRoleKey: string;
} {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!url || !anonKey) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY. Configure .env.local or set LOCAL_DEV_DB=1 for offline local mode."
    );
  }

  return {
    url,
    anonKey,
    serviceRoleKey: serviceRoleKey || "",
  };
}

/**
 * Resolve a durable local signing/encryption secret.
 * Uses LOCAL_AUTH_SECRET if configured; otherwise in LOCAL_DEV_DB=1 persists a
 * per-environment random secret under .local-data so restarts do not log out users
 * or break existing encrypted KYC records.
 */
export function getPersistentLocalSecret(): string {
  const configured = process.env.LOCAL_AUTH_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return configured;
  }

  if (globalForSecret.__settlementPersistentLocalSecret) {
    return globalForSecret.__settlementPersistentLocalSecret;
  }

  const dbDir = process.env.LOCAL_DB_DIR || ".local-data/pgdata";
  const resolvedDbDir = path.isAbsolute(dbDir) ? dbDir : path.join(process.cwd(), dbDir);
  const secretPath = path.join(path.dirname(resolvedDbDir), ".local-secret");

  try {
    if (fs.existsSync(secretPath)) {
      const existing = fs.readFileSync(secretPath, "utf8").trim();
      if (existing.length >= 32) {
        globalForSecret.__settlementPersistentLocalSecret = existing;
        return existing;
      }
    }
    fs.mkdirSync(path.dirname(secretPath), { recursive: true });
    const created = crypto.randomBytes(32).toString("hex");
    fs.writeFileSync(secretPath, created, { mode: 0o600 });
    globalForSecret.__settlementPersistentLocalSecret = created;
    return created;
  } catch {
    const ephemeral = crypto.randomBytes(32).toString("hex");
    globalForSecret.__settlementPersistentLocalSecret = ephemeral;
    return ephemeral;
  }
}
