import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { z } from "zod";
import { assertMainAdminOrSensitiveApproval, requireAdmin } from "@/lib/server/auth";
import { writeSystemAudit } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { execServiceQuery, queryWithActor } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseAdminClient, createSupabaseServerClient } from "@/lib/server/supabase";

const BACKUP_TABLES = [
  "app_settings",
  "currencies",
  "profiles",
  "accounts",
  "entities",
  "rate_schedules",
  "daily_fx_rates",
  "kyc_records",
  "payout_requests",
  "report_schedules",
  "notifications",
  "transactions",
  "payouts",
  "transfers",
  "disputes",
  "dispute_events",
  "ledger_postings",
  "audit_events",
] as const;

async function buildSnapshotPayload() {
  const data: Record<string, unknown[]> = {};
  const rowCounts: Record<string, number> = {};

  if (isLocalDevDbMode()) {
    for (const tbl of BACKUP_TABLES) {
      const res = await execServiceQuery<Record<string, unknown>>(
        `SELECT * FROM public.${tbl}`
      );
      data[tbl] = res.rows;
      rowCounts[tbl] = res.rows.length;
    }
  } else {
    const admin = createSupabaseAdminClient();
    for (const tbl of BACKUP_TABLES) {
      const { data: rows, error } = await admin.from(tbl).select("*");
      if (error) throw new Error(`Backup read error on ${tbl}: ${error.message}`);
      data[tbl] = rows ?? [];
      rowCounts[tbl] = (rows ?? []).length;
    }
  }

  const serializedData = JSON.stringify(data);
  const checksum = crypto.createHash("sha256").update(serializedData).digest("hex");

  return {
    version: "portal-backup-v1",
    generatedAt: new Date().toISOString(),
    checksum,
    rowCounts,
    data,
  };
}

export async function GET(req: NextRequest) {
  try {
    const actor = await requireAdmin();
    const { searchParams } = new URL(req.url);
    const listOnly = searchParams.get("list") === "1";

    if (listOnly) {
      if (isLocalDevDbMode()) {
        const [snaps, cfg] = await Promise.all([
          queryWithActor<Record<string, unknown>>(
            { pgRole: "authenticated", userId: actor.id, email: actor.email },
            `SELECT b.id, b.label, b.snapshot_type, b.row_counts, b.checksum, b.created_at, p.email AS created_by_email
             FROM public.backup_snapshots b
             LEFT JOIN public.profiles p ON p.id = b.created_by
             ORDER BY b.created_at DESC LIMIT 30`
          ),
          queryWithActor<{ auto_backup_interval_hours: number; last_auto_backup_at: string | null }>(
            { pgRole: "authenticated", userId: actor.id, email: actor.email },
            `SELECT auto_backup_interval_hours, last_auto_backup_at FROM public.app_settings WHERE id = 1`
          ),
        ]);
        return jsonNoStore({
          snapshots: snaps.rows,
          autoBackupIntervalHours: cfg.rows[0]?.auto_backup_interval_hours ?? 24,
          lastAutoBackupAt: cfg.rows[0]?.last_auto_backup_at ?? null,
        });
      }

      const supabase = await createSupabaseServerClient();
      const [{ data: snaps }, { data: cfg }] = await Promise.all([
        supabase
          .from("backup_snapshots")
          .select("id, label, snapshot_type, row_counts, checksum, created_at")
          .order("created_at", { ascending: false })
          .limit(30),
        supabase
          .from("app_settings")
          .select("auto_backup_interval_hours, last_auto_backup_at")
          .eq("id", 1)
          .single(),
      ]);
      return jsonNoStore({
        snapshots: snaps ?? [],
        autoBackupIntervalHours: cfg?.auto_backup_interval_hours ?? 24,
        lastAutoBackupAt: cfg?.last_auto_backup_at ?? null,
      });
    }

    const snapshot = await buildSnapshotPayload();

    if (isLocalDevDbMode()) {
      const backupDir = path.join(process.cwd(), ".local-data", "backups");
      fs.mkdirSync(backupDir, { recursive: true });
      fs.writeFileSync(
        path.join(backupDir, `portal-backup-${Date.now()}.json`),
        JSON.stringify(snapshot, null, 2)
      );
      await queryWithActor(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `INSERT INTO public.backup_snapshots (label, snapshot_type, row_counts, checksum, created_by)
         VALUES ($1, 'manual', $2::jsonb, $3, $4)`,
        [`Manual Download (${snapshot.generatedAt.slice(0, 16)})`, JSON.stringify(snapshot.rowCounts), snapshot.checksum, actor.id]
      );
    } else {
      const supabase = await createSupabaseServerClient();
      await supabase.from("backup_snapshots").insert({
        label: `Manual Download (${snapshot.generatedAt.slice(0, 16)})`,
        snapshot_type: "manual",
        row_counts: snapshot.rowCounts,
        checksum: snapshot.checksum,
        created_by: actor.id,
      });
    }

    await writeSystemAudit(actor, "admin.backup_export", "backup_snapshots", snapshot.checksum, null, {
      rowCounts: snapshot.rowCounts,
    });

    return new Response(JSON.stringify(snapshot, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="settlement-backup-${Date.now()}.json"`,
        "Cache-Control": "no-store, private",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const BackupPostSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create_auto_backup"),
    label: z.string().max(120).optional(),
  }),
  z.object({
    action: z.literal("update_schedule"),
    intervalHours: z.number().int().min(1).max(720),
  }),
  z.object({
    action: z.literal("restore"),
    snapshot: z.object({
      version: z.literal("portal-backup-v1"),
      checksum: z.string().min(16),
      data: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))),
    }),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const actor = await requireAdmin();
    await assertMainAdminOrSensitiveApproval(actor, req.headers.get("x-main-admin-totp"));
    const body = BackupPostSchema.parse(await req.json());

    if (body.action === "update_schedule") {
      if (isLocalDevDbMode()) {
        await queryWithActor(
          { pgRole: "authenticated", userId: actor.id, email: actor.email },
          `UPDATE public.app_settings SET auto_backup_interval_hours = $1, updated_by = $2, updated_at = now() WHERE id = 1`,
          [body.intervalHours, actor.id]
        );
      } else {
        const supabase = await createSupabaseServerClient();
        await supabase
          .from("app_settings")
          .update({ auto_backup_interval_hours: body.intervalHours, updated_by: actor.id })
          .eq("id", 1);
      }
      await writeSystemAudit(actor, "admin.backup_schedule_update", "app_settings", "1", null, {
        auto_backup_interval_hours: body.intervalHours,
      });
      return jsonNoStore({ ok: true });
    }

    if (body.action === "create_auto_backup") {
      const snapshot = await buildSnapshotPayload();
      const label = body.label?.trim() || `Scheduled Snapshot (${snapshot.generatedAt.slice(0, 16)})`;

      if (isLocalDevDbMode()) {
        const backupDir = path.join(process.cwd(), ".local-data", "backups");
        fs.mkdirSync(backupDir, { recursive: true });
        fs.writeFileSync(
          path.join(backupDir, `auto-backup-${Date.now()}.json`),
          JSON.stringify(snapshot, null, 2)
        );
        await execServiceQuery(
          `INSERT INTO public.backup_snapshots (label, snapshot_type, row_counts, checksum, created_by)
           VALUES ($1, 'auto', $2::jsonb, $3, $4)`,
          [label, JSON.stringify(snapshot.rowCounts), snapshot.checksum, actor.id]
        );
        await execServiceQuery(
          `UPDATE public.app_settings SET last_auto_backup_at = now() WHERE id = 1`
        );
      } else {
        const admin = createSupabaseAdminClient();
        await admin.from("backup_snapshots").insert({
          label,
          snapshot_type: "auto",
          row_counts: snapshot.rowCounts,
          checksum: snapshot.checksum,
          created_by: actor.id,
        });
        await admin
          .from("app_settings")
          .update({ last_auto_backup_at: new Date().toISOString() })
          .eq("id", 1);
      }

      await writeSystemAudit(actor, "admin.backup_snapshot", "backup_snapshots", snapshot.checksum, null, {
        label,
        rowCounts: snapshot.rowCounts,
      });
      return jsonNoStore({ ok: true, checksum: snapshot.checksum, rowCounts: snapshot.rowCounts }, 201);
    }

    // Safe non-destructive recovery & restore of operational/config/archived rows from verified backup
    const verifyHash = crypto
      .createHash("sha256")
      .update(JSON.stringify(body.snapshot.data))
      .digest("hex");

    if (verifyHash !== body.snapshot.checksum) {
      return jsonNoStore({ error: "Backup checksum verification failed; file may be modified or corrupted." }, 400);
    }

    const d = body.snapshot.data;
    const restored = {
      currencies: 0,
      accountsRecovered: 0,
      entitiesRecovered: 0,
      kycRecovered: 0,
      fxRates: 0,
      schedulesRecovered: 0,
    };

    if (isLocalDevDbMode()) {
      for (const c of d.currencies ?? []) {
        await execServiceQuery(
          `INSERT INTO public.currencies (code, name, symbol, decimal_scale, is_active, is_settlement_base, sort_order)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, symbol = EXCLUDED.symbol, is_active = EXCLUDED.is_active`,
          [c.code, c.name, c.symbol, c.decimal_scale, c.is_active, c.is_settlement_base, c.sort_order ?? 50]
        );
        restored.currencies += 1;
      }

      for (const a of d.accounts ?? []) {
        const res = await execServiceQuery<{ id: string }>(
          `UPDATE public.accounts
           SET is_active = $1, archived_at = $2, low_balance_threshold = $3, notes = $4, updated_at = now()
           WHERE id = $5 RETURNING id`,
          [Boolean(a.is_active), a.archived_at ?? null, a.low_balance_threshold ?? 0, a.notes ?? "", a.id]
        );
        if (res.rows.length > 0) restored.accountsRecovered += 1;
      }

      for (const e of d.entities ?? []) {
        const res = await execServiceQuery<{ id: string }>(
          `UPDATE public.entities
           SET is_active = $1, archived_at = $2, notes = $3, updated_at = now()
           WHERE id = $4 RETURNING id`,
          [Boolean(e.is_active), e.archived_at ?? null, e.notes ?? "", e.id]
        );
        if (res.rows.length > 0) restored.entitiesRecovered += 1;
      }

      for (const k of d.kyc_records ?? []) {
        await execServiceQuery(
          `INSERT INTO public.kyc_records (id, entity_id, full_legal_name, id_number_encrypted, id_number_masked, document_type, kyc_status, notes, archived_at, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           ON CONFLICT (id) DO UPDATE SET archived_at = EXCLUDED.archived_at, kyc_status = EXCLUDED.kyc_status, notes = EXCLUDED.notes`,
          [
            k.id,
            k.entity_id,
            k.full_legal_name,
            k.id_number_encrypted,
            k.id_number_masked,
            k.document_type,
            k.kyc_status,
            k.notes ?? "",
            k.archived_at ?? null,
            k.created_by ?? actor.id,
            actor.id,
          ]
        );
        restored.kycRecovered += 1;
      }

      for (const fx of d.daily_fx_rates ?? []) {
        await execServiceQuery(
          `INSERT INTO public.daily_fx_rates (id, rate_date, currency_code, rate_to_usdt, notes, updated_by)
           VALUES ($1, $2::date, $3, $4, $5, $6)
           ON CONFLICT (rate_date, currency_code) DO NOTHING`,
          [fx.id, fx.rate_date, fx.currency_code, fx.rate_to_usdt, fx.notes ?? "", actor.id]
        );
        restored.fxRates += 1;
      }
    } else {
      const admin = createSupabaseAdminClient();
      for (const c of d.currencies ?? []) {
        await admin.from("currencies").upsert({
          code: String(c.code),
          name: String(c.name),
          symbol: String(c.symbol),
          decimal_scale: Number(c.decimal_scale ?? 2),
          is_active: Boolean(c.is_active),
          is_settlement_base: Boolean(c.is_settlement_base),
          sort_order: Number(c.sort_order ?? 50),
        });
        restored.currencies += 1;
      }
      for (const a of d.accounts ?? []) {
        const { data } = await admin
          .from("accounts")
          .update({
            is_active: Boolean(a.is_active),
            archived_at: a.archived_at ?? null,
            low_balance_threshold: a.low_balance_threshold ?? 0,
            notes: String(a.notes ?? ""),
          })
          .eq("id", String(a.id))
          .select("id");
        if (data && data.length > 0) restored.accountsRecovered += 1;
      }
      for (const e of d.entities ?? []) {
        const { data } = await admin
          .from("entities")
          .update({
            is_active: Boolean(e.is_active),
            archived_at: e.archived_at ?? null,
            notes: String(e.notes ?? ""),
          })
          .eq("id", String(e.id))
          .select("id");
        if (data && data.length > 0) restored.entitiesRecovered += 1;
      }
      for (const fx of d.daily_fx_rates ?? []) {
        await admin.from("daily_fx_rates").upsert(
          {
            id: String(fx.id),
            rate_date: String(fx.rate_date),
            currency_code: String(fx.currency_code),
            rate_to_usdt: fx.rate_to_usdt,
            notes: String(fx.notes ?? ""),
            updated_by: actor.id,
          },
          { onConflict: "rate_date,currency_code", ignoreDuplicates: true }
        );
        restored.fxRates += 1;
      }
    }

    await writeSystemAudit(actor, "admin.backup_restore", "backup_snapshots", verifyHash, null, restored);
    return jsonNoStore({ ok: true, restored, restoredCounts: restored });
  } catch (err) {
    return handleApiError(err);
  }
}
