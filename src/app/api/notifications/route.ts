import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin, requireAuthenticatedUser } from "@/lib/server/auth";
import { callRpc, writeSystemAudit } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { execServiceQuery, queryWithActor } from "@/lib/server/local-pg";
import { broadcastLocalRealtimeSignal } from "@/lib/server/realtime-bus";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { classifyNotificationCategory, type NotificationCategory } from "@/lib/server/notifications";
import { createSupabaseAdminClient, createSupabaseServerClient } from "@/lib/server/supabase";

const PatchNotifSchema = z.object({
  id: z.string().uuid().optional(),
  action: z.enum(["mark_read", "mark_all_read", "archive", "recover", "delete"]),
});

export async function GET(req: NextRequest) {
  try {
    const actor = await requireAuthenticatedUser();
    const { searchParams } = new URL(req.url);
    const includeArchived = actor.role === "admin" && searchParams.get("includeArchived") === "1";

    if (isLocalDevDbMode()) {
      const res = await queryWithActor<Record<string, unknown>>(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `SELECT id, recipient_user_id, recipient_role, kind, title, body, severity, link_path,
                is_read, read_at, email_dispatched, archived_at, created_at
         FROM public.notifications
         WHERE ($1::boolean OR archived_at IS NULL)
         ORDER BY (archived_at IS NOT NULL), is_read ASC, created_at DESC
         LIMIT 100`,
        [includeArchived]
      );
      const rows = res.rows.map((r) => ({
        ...r,
        category: classifyNotificationCategory(String(r.kind ?? "system")),
      }));
      const activeRows = rows.filter((r) => !("archived_at" in r && r.archived_at));
      const categoryCounts: Record<NotificationCategory, number> = {
        transaction: 0,
        settlement: 0,
        security: 0,
        chargeback: 0,
        system: 0,
      };
      for (const r of rows) {
        categoryCounts[r.category] += 1;
      }
      return jsonNoStore({
        notifications: rows,
        unreadCount: activeRows.filter((r) => !("is_read" in r && r.is_read)).length,
        readCount: activeRows.filter((r) => Boolean("is_read" in r && r.is_read)).length,
        categoryCounts,
      });
    }

    const supabase = await createSupabaseServerClient();
    let q = supabase
      .from("notifications")
      .select(
        "id, recipient_user_id, recipient_role, kind, title, body, severity, link_path, is_read, read_at, email_dispatched, archived_at, created_at"
      )
      .order("is_read", { ascending: true })
      .order("created_at", { ascending: false })
      .limit(100);
    if (!includeArchived) q = q.is("archived_at", null);

    const { data, error } = await q;
    if (error) throw new Error(error.message);
    const rows = (data ?? []).map((r) => ({
      ...r,
      category: classifyNotificationCategory(String(r.kind ?? "system")),
    }));
    const activeRows = rows.filter((r) => !r.archived_at);
    const categoryCounts: Record<NotificationCategory, number> = {
      transaction: 0,
      settlement: 0,
      security: 0,
      chargeback: 0,
      system: 0,
    };
    for (const r of rows) {
      categoryCounts[r.category] += 1;
    }
    return jsonNoStore({
      notifications: rows,
      unreadCount: activeRows.filter((r) => !r.is_read).length,
      readCount: activeRows.filter((r) => r.is_read).length,
      categoryCounts,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const actor = await requireAuthenticatedUser();
    const body = PatchNotifSchema.parse(await req.json());

    if (["archive", "recover", "delete"].includes(body.action) && actor.role !== "admin") {
      return jsonNoStore({ error: "Forbidden: Admin required" }, 403);
    }

    if (body.action === "mark_all_read") {
      if (isLocalDevDbMode()) {
        await queryWithActor(
          { pgRole: "authenticated", userId: actor.id, email: actor.email },
          `UPDATE public.notifications SET is_read = true, read_at = now() WHERE is_read = false AND archived_at IS NULL`
        );
      } else {
        const supabase = await createSupabaseServerClient();
        await supabase
          .from("notifications")
          .update({ is_read: true, read_at: new Date().toISOString() })
          .eq("is_read", false)
          .is("archived_at", null);
      }
      return jsonNoStore({ ok: true });
    }

    if (!body.id) return jsonNoStore({ error: "Notification id is required" }, 400);

    if (body.action === "mark_read") {
      if (isLocalDevDbMode()) {
        await queryWithActor(
          { pgRole: "authenticated", userId: actor.id, email: actor.email },
          `UPDATE public.notifications SET is_read = true, read_at = now() WHERE id = $1`,
          [body.id]
        );
      } else {
        const supabase = await createSupabaseServerClient();
        await supabase
          .from("notifications")
          .update({ is_read: true, read_at: new Date().toISOString() })
          .eq("id", body.id);
      }
      return jsonNoStore({ ok: true });
    }

    if (body.action === "delete") {
      if (isLocalDevDbMode()) {
        await queryWithActor(
          { pgRole: "authenticated", userId: actor.id, email: actor.email },
          `DELETE FROM public.notifications WHERE id = $1`,
          [body.id]
        );
      } else {
        const supabase = await createSupabaseServerClient();
        await supabase.from("notifications").delete().eq("id", body.id);
      }
      return jsonNoStore({ ok: true });
    }

    const archVal = body.action === "archive" ? new Date().toISOString() : null;
    if (isLocalDevDbMode()) {
      await queryWithActor(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `UPDATE public.notifications SET archived_at = $1 WHERE id = $2`,
        [archVal, body.id]
      );
    } else {
      const supabase = await createSupabaseServerClient();
      await supabase.from("notifications").update({ archived_at: archVal }).eq("id", body.id);
    }
    return jsonNoStore({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST() {
  try {
    const actor = await requireAdmin();

    // Build settlement & risk reminder digest from authoritative summary + disputes + payout requests
    const summary = await callRpc<{
      alerts: {
        missing_today_fx: Array<{ currency_code: string }>;
        low_balance_accounts: Array<{ name: string; currency_code: string; live_balance: string }>;
        stuck_pending_24h: Array<{ utr: string; currency_code: string; gross_amount: string }>;
      };
    }>(actor, "get_dashboard_summary", {
      p_date_from: null,
      p_date_to: null,
      p_actor_id: actor.id,
    });

    const newAlerts: Array<{
      role: "admin" | "staff" | "all";
      kind: string;
      title: string;
      body: string;
      severity: "info" | "warning" | "critical";
      linkPath: string;
    }> = [];

    if (summary.alerts.missing_today_fx.length > 0) {
      newAlerts.push({
        role: "admin",
        kind: "missing_fx",
        title: `Missing Today FX (${summary.alerts.missing_today_fx.length} currencies)`,
        body: `Set daily FX rates for ${summary.alerts.missing_today_fx.map((x) => x.currency_code).join(", ")} in Daily FX Manager.`,
        severity: "warning",
        linkPath: "/bank",
      });
    }
    if (summary.alerts.low_balance_accounts.length > 0) {
      newAlerts.push({
        role: "all",
        kind: "low_balance",
        title: `Low Bank/Wallet Balance (${summary.alerts.low_balance_accounts.length} accounts)`,
        body: summary.alerts.low_balance_accounts
          .map((a) => `${a.name}: ${a.live_balance} ${a.currency_code}`)
          .join(" | "),
        severity: "critical",
        linkPath: "/bank",
      });
    }
    if (summary.alerts.stuck_pending_24h.length > 0) {
      newAlerts.push({
        role: "all",
        kind: "pending_reminder",
        title: `Pending Clearance Reminder (${summary.alerts.stuck_pending_24h.length} >24h)`,
        body: `Transactions pending >24h: ${summary.alerts.stuck_pending_24h.slice(0, 5).map((t) => t.utr).join(", ")}`,
        severity: "warning",
        linkPath: "/data-entry",
      });
    }

    // Check real chargebacks with upcoming/overdue response deadlines & pending settlement approvals
    let urgentDisputeUtrs: string[] = [];
    let pendingSettlementCount = 0;
    let securityEventCount = 0;
    const deadlineCutoffIso = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const securitySinceIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    if (isLocalDevDbMode()) {
      const [dispRes, settleRes, secRes] = await Promise.all([
        execServiceQuery<{ original_utr: string }>(
          `SELECT original_utr FROM public.disputes
           WHERE archived_at IS NULL AND status IN ('open', 'deducted_from_merchant')
             AND response_deadline IS NOT NULL AND response_deadline <= $1::date
           ORDER BY response_deadline ASC LIMIT 5`,
          [deadlineCutoffIso]
        ),
        execServiceQuery<{ cnt: number }>(
          `SELECT COUNT(*)::integer AS cnt FROM public.payout_requests WHERE status = 'pending_approval'`
        ),
        execServiceQuery<{ cnt: number }>(
          `SELECT COUNT(*)::integer AS cnt FROM public.audit_events
           WHERE created_at >= $1::timestamptz AND (action LIKE 'auth.2fa_%' OR action LIKE 'auth.password_%' OR action LIKE 'settings.%')`,
          [securitySinceIso]
        ),
      ]);
      urgentDisputeUtrs = dispRes.rows.map((r) => r.original_utr);
      pendingSettlementCount = settleRes.rows[0]?.cnt ?? 0;
      securityEventCount = secRes.rows[0]?.cnt ?? 0;
    } else {
      const admin = createSupabaseAdminClient();
      const [dispRes, settleRes, secRes] = await Promise.all([
        admin
          .from("disputes")
          .select("original_utr")
          .is("archived_at", null)
          .in("status", ["open", "deducted_from_merchant"])
          .not("response_deadline", "is", null)
          .lte("response_deadline", deadlineCutoffIso)
          .limit(5),
        admin
          .from("payout_requests")
          .select("id", { count: "exact", head: true })
          .eq("status", "pending_approval"),
        admin
          .from("audit_events")
          .select("id", { count: "exact", head: true })
          .gte("created_at", securitySinceIso)
          .or("action.like.auth.2fa_%,action.like.auth.password_%,action.like.settings.%"),
      ]);
      urgentDisputeUtrs = (dispRes.data ?? []).map((r) => String(r.original_utr));
      pendingSettlementCount = settleRes.count ?? 0;
      securityEventCount = secRes.count ?? 0;
    }

    if (urgentDisputeUtrs.length > 0) {
      newAlerts.push({
        role: "all",
        kind: "chargeback_deadline",
        title: `Chargeback Deadlines Due/Overdue (${urgentDisputeUtrs.length})`,
        body: `Review open chargeback evidence deadlines for UTR(s): ${urgentDisputeUtrs.join(", ")}.`,
        severity: "critical",
        linkPath: "/chargeback",
      });
    }
    if (pendingSettlementCount > 0) {
      newAlerts.push({
        role: "admin",
        kind: "settlement_pending",
        title: `Pending Settlement Approvals (${pendingSettlementCount})`,
        body: `${pendingSettlementCount} payout / bulk settlement request(s) awaiting Main/Admin approval.`,
        severity: "warning",
        linkPath: "/dashboard",
      });
    }
    if (securityEventCount > 0) {
      newAlerts.push({
        role: "admin",
        kind: "security_alert",
        title: `Recent Security & Governance Changes (${securityEventCount})`,
        body: `${securityEventCount} 2FA, password, or settings audit event(s) recorded in the last 24 hours.`,
        severity: "info",
        linkPath: "/admin/audit",
      });
    }

    if (newAlerts.length === 0) {
      newAlerts.push({
        role: "admin",
        kind: "digest_ok",
        title: "All Settlement Queues Healthy",
        body: "No missing FX rates, low-balance alerts, or stuck pending entries detected.",
        severity: "info",
        linkPath: "/dashboard",
      });
    }

    const webhookUrl = process.env.NOTIFICATION_WEBHOOK_URL?.trim();
    let emailDispatched = false;
    if (webhookUrl) {
      const resp = await fetch(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "settlement_reminder_digest",
          actorEmail: actor.email,
          alerts: newAlerts,
        }),
      }).catch(() => null);
      emailDispatched = Boolean(resp?.ok);
    }

    for (const n of newAlerts) {
      if (isLocalDevDbMode()) {
        await execServiceQuery(
          `INSERT INTO public.notifications (recipient_role, kind, title, body, severity, link_path, email_dispatched, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [n.role, n.kind, n.title, n.body, n.severity, n.linkPath, emailDispatched, actor.id]
        );
      } else {
        const admin = createSupabaseAdminClient();
        await admin.from("notifications").insert({
          recipient_role: n.role,
          kind: n.kind,
          title: n.title,
          body: n.body,
          severity: n.severity,
          link_path: n.linkPath,
          email_dispatched: emailDispatched,
          created_by: actor.id,
        });
      }
    }

    await writeSystemAudit(actor, "notifications.dispatch_reminders", "notifications", "digest", null, {
      count: newAlerts.length,
      email_dispatched: emailDispatched,
    });
    if (isLocalDevDbMode()) {
      broadcastLocalRealtimeSignal("transactions", "notif", "notifications");
    }

    return jsonNoStore({ dispatchedCount: newAlerts.length, emailDispatched });
  } catch (err) {
    return handleApiError(err);
  }
}
