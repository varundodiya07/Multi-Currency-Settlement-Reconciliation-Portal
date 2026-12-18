import { NextRequest } from "next/server";
import { assertMainAdminOrSensitiveApproval, requireAdmin } from "@/lib/server/auth";
import { callTableRpc, writeSystemAudit } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { queryWithActor } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { deletePrivateObject } from "@/lib/server/storage";
import { createSupabaseAdminClient, createSupabaseServerClient } from "@/lib/server/supabase";

export async function GET() {
  try {
    const actor = await requireAdmin();

    const reconciliation = await callTableRpc<{
      account_id: string;
      account_name: string;
      currency_code: string;
      is_reconciled: boolean;
      discrepancy: string;
    }>(actor, "reconcile_ledger_balances", { p_actor_id: actor.id });

    if (isLocalDevDbMode()) {
      const [statsRes, orphansRes] = await Promise.all([
        queryWithActor<{
          tx_total: string;
          tx_cleared: string;
          tx_pending: string;
          tx_chargeback: string;
          tx_voided: string;
          ledger_count: string;
          disputes_active: string;
          audit_count: string;
        }>(
          { pgRole: "authenticated", userId: actor.id, email: actor.email },
          `SELECT
             (SELECT COUNT(*)::text FROM public.transactions) AS tx_total,
             (SELECT COUNT(*)::text FROM public.transactions WHERE status = 'cleared') AS tx_cleared,
             (SELECT COUNT(*)::text FROM public.transactions WHERE status = 'pending') AS tx_pending,
             (SELECT COUNT(*)::text FROM public.transactions WHERE status = 'chargeback') AS tx_chargeback,
             (SELECT COUNT(*)::text FROM public.transactions WHERE status = 'voided') AS tx_voided,
             (SELECT COUNT(*)::text FROM public.ledger_postings) AS ledger_count,
             (SELECT COUNT(*)::text FROM public.disputes WHERE status IN ('open', 'deducted_from_merchant')) AS disputes_active,
             (SELECT COUNT(*)::text FROM public.audit_events) AS audit_count`
        ),
        queryWithActor<{
          id: string;
          category: string;
          original_filename: string;
          size_bytes: number;
          created_at: string;
        }>(
          { pgRole: "authenticated", userId: actor.id, email: actor.email },
          `SELECT id, category, original_filename, size_bytes, created_at
           FROM public.file_objects
           WHERE kyc_record_id IS NULL
             AND transaction_id IS NULL
             AND dispute_id IS NULL
           ORDER BY created_at DESC
           LIMIT 50`
        ),
      ]);

      return jsonNoStore({
        runtimeMode: "local_pglite",
        stats: statsRes.rows[0] ?? null,
        reconciledCount: reconciliation.filter((r) => r.is_reconciled).length,
        discrepancyCount: reconciliation.filter((r) => !r.is_reconciled).length,
        orphanFiles: orphansRes.rows,
      });
    }

    const supabase = await createSupabaseServerClient();
    const admin = createSupabaseAdminClient();
    const [txTotal, txCleared, txPending, txCb, txVoid, ledgerCount, activeDisp, auditCount, orphans] =
      await Promise.all([
        supabase.from("transactions").select("id", { count: "exact", head: true }),
        supabase.from("transactions").select("id", { count: "exact", head: true }).eq("status", "cleared"),
        supabase.from("transactions").select("id", { count: "exact", head: true }).eq("status", "pending"),
        supabase.from("transactions").select("id", { count: "exact", head: true }).eq("status", "chargeback"),
        supabase.from("transactions").select("id", { count: "exact", head: true }).eq("status", "voided"),
        supabase.from("ledger_postings").select("id", { count: "exact", head: true }),
        supabase.from("disputes").select("id", { count: "exact", head: true }).in("status", ["open", "deducted_from_merchant"]),
        supabase.from("audit_events").select("id", { count: "exact", head: true }),
        admin
          .from("file_objects")
          .select("id, category, original_filename, size_bytes, created_at")
          .is("kyc_record_id", null)
          .is("transaction_id", null)
          .is("dispute_id", null)
          .order("created_at", { ascending: false })
          .limit(50),
      ]);

    return jsonNoStore({
      runtimeMode: "supabase_cloud",
      stats: {
        tx_total: String(txTotal.count ?? 0),
        tx_cleared: String(txCleared.count ?? 0),
        tx_pending: String(txPending.count ?? 0),
        tx_chargeback: String(txCb.count ?? 0),
        tx_voided: String(txVoid.count ?? 0),
        ledger_count: String(ledgerCount.count ?? 0),
        disputes_active: String(activeDisp.count ?? 0),
        audit_count: String(auditCount.count ?? 0),
      },
      reconciledCount: reconciliation.filter((r) => r.is_reconciled).length,
      discrepancyCount: reconciliation.filter((r) => !r.is_reconciled).length,
      orphanFiles: orphans.data ?? [],
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireAdmin();
    await assertMainAdminOrSensitiveApproval(actor, req.headers.get("x-main-admin-totp"));
    const body = (await req.json().catch(() => ({}))) as { action?: string };
    if (body.action !== "cleanup_orphans") {
      return jsonNoStore({ error: "Unsupported diagnostics action" }, 400);
    }

    let targets: Array<{ id: string; object_key: string }> = [];
    if (isLocalDevDbMode()) {
      const res = await queryWithActor<{ id: string; object_key: string }>(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `SELECT id, object_key
         FROM public.file_objects
         WHERE kyc_record_id IS NULL
           AND transaction_id IS NULL
           AND dispute_id IS NULL
           AND created_at < (now() - interval '1 hour')
         LIMIT 200`
      );
      targets = res.rows;
    } else {
      const cutoff = new Date(Date.now() - 60 * 60 * 1000).toISOString();
      const admin = createSupabaseAdminClient();
      const { data } = await admin
        .from("file_objects")
        .select("id, object_key")
        .is("kyc_record_id", null)
        .is("transaction_id", null)
        .is("dispute_id", null)
        .lt("created_at", cutoff)
        .limit(200);
      targets = data ?? [];
    }

    let deletedCount = 0;
    for (const f of targets) {
      await deletePrivateObject(f.object_key);
      if (isLocalDevDbMode()) {
        await queryWithActor(
          { pgRole: "authenticated", userId: actor.id, email: actor.email },
          `DELETE FROM public.file_objects WHERE id = $1`,
          [f.id]
        );
      } else {
        const admin = createSupabaseAdminClient();
        await admin.from("file_objects").delete().eq("id", f.id);
      }
      deletedCount += 1;
    }

    await writeSystemAudit(actor, "admin.cleanup_orphan_files", "file_objects", "batch", null, {
      deleted_count: deletedCount,
    });

    return jsonNoStore({ deletedCount });
  } catch (err) {
    return handleApiError(err);
  }
}
