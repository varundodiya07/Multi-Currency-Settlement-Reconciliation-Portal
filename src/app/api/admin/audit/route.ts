import { NextRequest } from "next/server";
import { sanitizeSpreadsheetCell } from "@/lib/domain/export";
import { DEFAULT_TIMEZONE, dayBoundsUtcIso } from "@/lib/domain/time";
import { requireAdmin } from "@/lib/server/auth";
import { getAppSettings } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { queryWithActor } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseServerClient } from "@/lib/server/supabase";

function csvField(raw: string, neutralize = true): string {
  const safe = neutralize ? sanitizeSpreadsheetCell(raw) : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export async function GET(req: NextRequest) {
  try {
    const actor = await requireAdmin();
    if (!actor.isSuperAdmin && actor.permissions?.can_view_audit === false) {
      return jsonNoStore(
        { error: "Forbidden: Your assigned permissions do not include Audit Log access." },
        403
      );
    }
    const { searchParams } = new URL(req.url);
    const action = searchParams.get("action")?.trim() || "";
    const recordType = searchParams.get("recordType")?.trim() || "";
    const actorEmail = searchParams.get("actorEmail")?.trim() || "";
    const dateFrom = searchParams.get("dateFrom")?.trim() || "";
    const dateTo = searchParams.get("dateTo")?.trim() || "";
    const exportMode = searchParams.get("export") === "csv";
    const page = Math.max(1, Number(searchParams.get("page") || "1"));
    const pageSize = exportMode
      ? 5000
      : Math.min(100, Math.max(10, Number(searchParams.get("pageSize") || "50")));

    const settings = await getAppSettings(actor);
    const tz = settings?.business_timezone || DEFAULT_TIMEZONE;

    let rows: Array<{
      id: string;
      actor_id: string | null;
      actor_email: string;
      actor_role: string;
      action: string;
      record_type: string;
      record_id: string;
      old_value: unknown;
      new_value: unknown;
      created_at: string;
    }> = [];
    let totalCount = 0;

    if (isLocalDevDbMode()) {
      const clauses: string[] = [];
      const vals: unknown[] = [];
      if (action) {
        vals.push(action);
        clauses.push(`action ILIKE '%' || $${vals.length} || '%'`);
      }
      if (recordType) {
        vals.push(recordType);
        clauses.push(`record_type = $${vals.length}`);
      }
      if (actorEmail) {
        vals.push(actorEmail);
        clauses.push(`actor_email ILIKE '%' || $${vals.length} || '%'`);
      }
      if (dateFrom) {
        vals.push(tz, dateFrom);
        clauses.push(`(created_at AT TIME ZONE $${vals.length - 1})::date >= $${vals.length}::date`);
      }
      if (dateTo) {
        vals.push(tz, dateTo);
        clauses.push(`(created_at AT TIME ZONE $${vals.length - 1})::date <= $${vals.length}::date`);
      }
      const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
      const offset = exportMode ? 0 : (page - 1) * pageSize;

      const countRes = await queryWithActor<{ count: string }>(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `SELECT COUNT(*)::text AS count FROM public.audit_events ${where}`,
        vals
      );

      const rowsRes = await queryWithActor<(typeof rows)[number]>(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `SELECT id, actor_id, actor_email, actor_role, action, record_type, record_id, old_value, new_value, created_at
         FROM public.audit_events ${where}
         ORDER BY created_at DESC
         LIMIT $${vals.length + 1} OFFSET $${vals.length + 2}`,
        [...vals, pageSize, offset]
      );

      rows = rowsRes.rows;
      totalCount = Number(countRes.rows[0]?.count ?? "0");
    } else {
      const supabase = await createSupabaseServerClient();
      let query = supabase
        .from("audit_events")
        .select(
          "id, actor_id, actor_email, actor_role, action, record_type, record_id, old_value, new_value, created_at",
          { count: "exact" }
        )
        .order("created_at", { ascending: false })
        .range(exportMode ? 0 : (page - 1) * pageSize, exportMode ? pageSize - 1 : page * pageSize - 1);

      if (action) query = query.ilike("action", `%${action}%`);
      if (recordType) query = query.eq("record_type", recordType);
      if (actorEmail) query = query.ilike("actor_email", `%${actorEmail}%`);
      if (dateFrom) {
        const { startIso } = dayBoundsUtcIso(dateFrom, tz);
        query = query.gte("created_at", startIso);
      }
      if (dateTo) {
        const { endIso } = dayBoundsUtcIso(dateTo, tz);
        query = query.lte("created_at", endIso);
      }

      const { data, count, error } = await query;
      if (error) throw new Error(error.message);

      rows = (data ?? []) as typeof rows;
      totalCount = count ?? 0;
    }

    if (exportMode) {
      const header = ["Timestamp", "Action", "Record Type", "Record ID", "Actor Email", "Actor Role", "Old Value", "New Value"];
      const lines = [header.map((h) => csvField(h, false)).join(",")];
      for (const ev of rows) {
        lines.push(
          [
            csvField(ev.created_at, false),
            csvField(ev.action, true),
            csvField(ev.record_type, true),
            csvField(ev.record_id, true),
            csvField(ev.actor_email, true),
            csvField(ev.actor_role, true),
            csvField(ev.old_value ? JSON.stringify(ev.old_value) : "", true),
            csvField(ev.new_value ? JSON.stringify(ev.new_value) : "", true),
          ].join(",")
        );
      }
      return new Response(`\uFEFF${lines.join("\r\n")}\r\n`, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="audit-trail-${Date.now()}.csv"`,
          "Cache-Control": "no-store, private",
        },
      });
    }

    let userActivity: Array<{
      actor_email: string;
      actor_role: string;
      total_actions: number;
      login_count: number;
      last_active_at: string;
    }> = [];

    if (isLocalDevDbMode()) {
      const actRes = await queryWithActor<{
        actor_email: string;
        actor_role: string;
        total_actions: string;
        login_count: string;
        last_active_at: string;
      }>(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `SELECT actor_email, MAX(actor_role) AS actor_role,
                COUNT(*)::text AS total_actions,
                COUNT(*) FILTER (WHERE action LIKE 'auth.%login%')::text AS login_count,
                MAX(created_at)::text AS last_active_at
         FROM public.audit_events
         GROUP BY actor_email
         ORDER BY MAX(created_at) DESC
         LIMIT 20`
      );
      userActivity = actRes.rows.map((u) => ({
        actor_email: u.actor_email,
        actor_role: u.actor_role,
        total_actions: Number(u.total_actions),
        login_count: Number(u.login_count),
        last_active_at: u.last_active_at,
      }));
    }

    return jsonNoStore({
      rows,
      total_count: totalCount,
      page,
      page_size: pageSize,
      business_timezone: tz,
      user_activity: userActivity,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
