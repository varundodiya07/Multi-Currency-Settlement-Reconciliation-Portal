import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { PGlite, Results } from "@electric-sql/pglite";
import { isLocalDevDbMode } from "./runtime";

const globalForPg = globalThis as unknown as {
  __settlementPgPromise?: Promise<PGlite>;
  __settlementPgLock?: Promise<unknown>;
  __settlementSchemaHash?: string;
};

const MIGRATIONS = [
  "supabase/local_harness.sql",
  "supabase/migrations/0001_schema.sql",
  "supabase/migrations/0002_accounting_fx_rpcs.sql",
  "supabase/migrations/0003_rls_policies.sql",
  "supabase/migrations/0004_storage_realtime.sql",
  "supabase/migrations/0005_read_rpcs.sql",
  "supabase/migrations/0006_enterprise_upgrades.sql",
  "supabase/migrations/0007_entry_deletes_reversals.sql",
  "supabase/migrations/0008_factory_reset.sql",
  "supabase/migrations/0009_factory_reset_pin_security.sql",
  "supabase/migrations/0010_main_admin_profiles_and_auth.sql",
  "supabase/migrations/0011_profile_personal_email.sql",
  "supabase/migrations/0012_user_2fa_governance.sql",
  "supabase/migrations/0013_sessions_and_security_audit.sql",
  "supabase/migrations/0014_user_invitations_and_hierarchy.sql",
  "supabase/migrations/0015_bank_fields_and_panel_access.sql",
  "supabase/migrations/0016_realtime_recovery_and_auth_fixes.sql",
];

function getDataDir(): string {
  const configured = process.env.LOCAL_DB_DIR || ".local-data/pgdata";
  return path.isAbsolute(configured) ? configured : path.join(process.cwd(), configured);
}

function computeMigrationsDigest(): { hash: string; files: Array<{ relPath: string; sql: string; checksum: string }> } {
  const h = crypto.createHash("sha256");
  const files = MIGRATIONS.map((relPath) => {
    const fullPath = path.join(process.cwd(), relPath);
    const sql = fs.readFileSync(fullPath, "utf8");
    const checksum = crypto.createHash("sha256").update(sql).digest("hex");
    h.update(relPath).update(checksum);
    return { relPath, sql, checksum };
  });
  return { hash: h.digest("hex"), files };
}

async function applyPendingMigrations(db: PGlite): Promise<void> {
  const { hash, files } = computeMigrationsDigest();
  if (globalForPg.__settlementSchemaHash === hash) {
    return;
  }

  await db.exec(`
    CREATE TABLE IF NOT EXISTS public._local_migrations (
      name text PRIMARY KEY,
      checksum text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    );
  `);

  const existingRes = await db.query<{ name: string; checksum: string }>(
    `SELECT name, checksum FROM public._local_migrations`
  );
  const existingMap = new Map(existingRes.rows.map((r) => [r.name, r.checksum]));

  for (const file of files) {
    if (existingMap.get(file.relPath) !== file.checksum) {
      await db.exec(file.sql);
      await db.query(
        `INSERT INTO public._local_migrations (name, checksum, applied_at)
         VALUES ($1, $2, now())
         ON CONFLICT (name) DO UPDATE SET checksum = EXCLUDED.checksum, applied_at = now()`,
        [file.relPath, file.checksum]
      );
    }
  }

  globalForPg.__settlementSchemaHash = hash;
}

async function initLocalPg(): Promise<PGlite> {
  if (!isLocalDevDbMode() && process.env.NODE_ENV !== "test") {
    throw new Error(
      "Local PostgreSQL (PGlite) is disabled in Cloud deployment mode. Verify Supabase environment variables and keep LOCAL_DEV_DB=0."
    );
  }
  const { PGlite: PGliteCtor } = await import("@electric-sql/pglite");
  const dataDir = getDataDir();
  fs.mkdirSync(dataDir, { recursive: true });

  const db = new PGliteCtor(dataDir);
  await db.waitReady;
  await applyPendingMigrations(db);
  return db;
}

export async function getLocalPg(): Promise<PGlite> {
  if (!globalForPg.__settlementPgPromise) {
    globalForPg.__settlementPgPromise = initLocalPg();
  }
  const db = await globalForPg.__settlementPgPromise;
  await applyPendingMigrations(db);
  return db;
}

export async function resetLocalPgForTests(): Promise<void> {
  if (globalForPg.__settlementPgPromise) {
    const db = await globalForPg.__settlementPgPromise;
    await db.close();
    globalForPg.__settlementPgPromise = undefined;
  }
  globalForPg.__settlementSchemaHash = undefined;
  const dataDir = getDataDir();
  if (fs.existsSync(dataDir)) {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

export function enqueueLocalPgTask<T>(fn: (db: PGlite) => Promise<T>): Promise<T> {
  const prev = globalForPg.__settlementPgLock ?? Promise.resolve();
  const next = prev.then(async () => {
    const db = await getLocalPg();
    return fn(db);
  });
  globalForPg.__settlementPgLock = next.catch(() => undefined);
  return next;
}

export interface PgActorContext {
  userId?: string | null;
  email?: string | null;
  pgRole: "anon" | "authenticated" | "service_role";
}

export async function queryWithActor<T extends Record<string, unknown>>(
  actor: PgActorContext,
  sql: string,
  params: unknown[] = []
): Promise<Results<T>> {
  return enqueueLocalPgTask(async (db) => {
    return db.transaction(async (tx) => {
      if (actor.pgRole === "authenticated") {
        await tx.exec("SET LOCAL ROLE authenticated");
      } else if (actor.pgRole === "anon") {
        await tx.exec("SET LOCAL ROLE anon");
      } else {
        await tx.exec("SET LOCAL ROLE postgres");
      }

      await tx.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [actor.userId ?? ""]);
      await tx.query(`SELECT set_config('request.jwt.claim.email', $1, true)`, [actor.email ?? ""]);
      await tx.query(`SELECT set_config('request.jwt.claim.role', $1, true)`, [actor.pgRole]);

      return tx.query<T>(sql, params);
    });
  });
}

export async function execServiceQuery<T extends Record<string, unknown>>(
  sql: string,
  params: unknown[] = []
): Promise<Results<T>> {
  return queryWithActor<T>({ pgRole: "service_role" }, sql, params);
}
