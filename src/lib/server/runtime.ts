import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const globalForSecret = globalThis as unknown as {
  __settlementPersistentLocalSecret?: string;
};

function sanitizeEnvValue(raw: string | undefined): string {
  const trimmed = raw?.trim() ?? "";
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function isLocalDevDbMode(): boolean {
  if (process.env.LOCAL_DEV_DB !== "1") {
    return false;
  }
  // Vercel Serverless uses read-only lambdas; never run local PGlite when cloud Supabase credentials are configured
  if (
    process.env.VERCEL === "1" &&
    sanitizeEnvValue(process.env.NEXT_PUBLIC_SUPABASE_URL) &&
    sanitizeEnvValue(process.env.SUPABASE_SERVICE_ROLE_KEY)
  ) {
    return false;
  }
  return true;
}

export function getSupabaseEnv(): {
  url: string;
  anonKey: string;
  serviceRoleKey: string;
} {
  const url = sanitizeEnvValue(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const anonKey = sanitizeEnvValue(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
  const serviceRoleKey = sanitizeEnvValue(process.env.SUPABASE_SERVICE_ROLE_KEY);

  if (!url || !anonKey) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY in deployment environment variables."
    );
  }
  if (!/^https?:\/\//i.test(url) || url.includes("your-project-ref.supabase.co")) {
    throw new Error(
      "Invalid NEXT_PUBLIC_SUPABASE_URL configured in deployment environment variables."
    );
  }

  return {
    url,
    anonKey,
    serviceRoleKey,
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
