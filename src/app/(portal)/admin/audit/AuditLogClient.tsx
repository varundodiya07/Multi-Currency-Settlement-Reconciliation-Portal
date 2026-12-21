"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Download, Eye, Users, X } from "lucide-react";
import {
  invalidateFastCache,
  readFastCache,
  writeFastCache,
} from "@/lib/client/fast-cache";
import { formatDisplayDateTime } from "@/lib/domain/time";
import type { AuditEventRow } from "@/lib/types";
import { AdminTableSkeleton } from "@/components/Skeletons";
import { EmptyState, ErrorBanner } from "@/components/StateViews";

interface AuditUserActivityRow {
  actor_email: string;
  actor_role: string;
  total_actions: number;
  login_count: number;
  last_active_at: string;
}

export function AuditLogClient({
  initialData = null,
}: {
  initialData?: {
    rows: AuditEventRow[];
    total_count: number;
    business_timezone?: string;
    user_activity?: AuditUserActivityRow[];
  } | null;
}) {
  const [rows, setRows] = useState<AuditEventRow[]>(initialData?.rows ?? []);
  const [total, setTotal] = useState(initialData?.total_count ?? 0);
  const [page, setPage] = useState(1);
  const [action, setAction] = useState("");
  const [recordType, setRecordType] = useState("");
  const [actorEmail, setActorEmail] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [loading, setLoading] = useState(!initialData);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [diffRow, setDiffRow] = useState<AuditEventRow | null>(null);
  const [timezoneLabel, setTimezoneLabel] = useState(
    initialData?.business_timezone || "Asia/Kolkata"
  );
  const [userActivity, setUserActivity] = useState<AuditUserActivityRow[]>(
    initialData?.user_activity ?? []
  );
  const latestRowsLenRef = useRef(rows.length);
  latestRowsLenRef.current = rows.length;
  const skipInitialRef = useRef(Boolean(initialData));

  const loadAudit = useCallback(async () => {
    setError(null);
    const qs = new URLSearchParams({ page: String(page), pageSize: "30" });
    if (action) qs.set("action", action);
    if (recordType) qs.set("recordType", recordType);
    if (actorEmail) qs.set("actorEmail", actorEmail);
    if (dateFrom) qs.set("dateFrom", dateFrom);
    if (dateTo) qs.set("dateTo", dateTo);

    const cacheKey = `admin:audit:${qs.toString()}`;
    const cached = readFastCache<{
      rows: AuditEventRow[];
      total_count: number;
      user_activity: AuditUserActivityRow[];
      business_timezone?: string;
    }>(cacheKey);
    if (cached) {
      setRows(cached.rows ?? []);
      setTotal(cached.total_count ?? 0);
      setUserActivity(cached.user_activity ?? []);
      if (cached.business_timezone) setTimezoneLabel(cached.business_timezone);
      setLoading(false);
    } else if (latestRowsLenRef.current === 0) {
      setLoading(true);
    }

    try {
      const res = await fetch(`/api/admin/audit?${qs.toString()}`, { cache: "no-store" });
      const json = (await res.json()) as {
        rows?: AuditEventRow[];
        total_count?: number;
        business_timezone?: string;
        user_activity?: AuditUserActivityRow[];
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || "Failed to load audit log");
      setRows(json.rows ?? []);
      setTotal(json.total_count ?? 0);
      setUserActivity(json.user_activity ?? []);
      if (json.business_timezone) setTimezoneLabel(json.business_timezone);
      writeFastCache(cacheKey, {
        rows: json.rows ?? [],
        total_count: json.total_count ?? 0,
        user_activity: json.user_activity ?? [],
        business_timezone: json.business_timezone,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load audit log");
    } finally {
      setLoading(false);
    }
  }, [page, action, recordType, actorEmail, dateFrom, dateTo]);

  useEffect(() => {
    if (!initialData) return;
    writeFastCache("admin:audit:page=1&pageSize=30", {
      rows: initialData.rows ?? [],
      total_count: initialData.total_count ?? 0,
      user_activity: initialData.user_activity ?? [],
      business_timezone: initialData.business_timezone,
    });
  }, [initialData]);

  useEffect(() => {
    if (
      skipInitialRef.current &&
      page === 1 &&
      !action &&
      !recordType &&
      !actorEmail &&
      !dateFrom &&
      !dateTo
    ) {
      skipInitialRef.current = false;
      return;
    }
    void loadAudit();
  }, [loadAudit, page, action, recordType, actorEmail, dateFrom, dateTo]);

  useEffect(() => {
    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent<{ topic?: string; topics?: string[] }>).detail;
      const topics = detail?.topics ?? (detail?.topic ? [detail.topic] : []);
      if (
        topics.length === 0 ||
        topics.some((t) =>
          [
            "audit",
            "profiles",
            "user_invitations",
            "transactions",
            "payouts",
            "settlements",
            "transfers",
            "disputes",
            "accounts",
            "entities",
            "daily_fx",
            "kyc",
            "app_settings",
            "currencies",
            "factory_reset",
            "reconnect",
          ].includes(t)
        )
      ) {
        invalidateFastCache("admin:audit");
        void loadAudit();
      }
    };
    window.addEventListener("portal:realtime-sync", handler);
    return () => window.removeEventListener("portal:realtime-sync", handler);
  }, [loadAudit]);

  const exportCsv = async () => {
    setExporting(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ export: "csv" });
      if (action) qs.set("action", action);
      if (recordType) qs.set("recordType", recordType);
      if (actorEmail) qs.set("actorEmail", actorEmail);
      if (dateFrom) qs.set("dateFrom", dateFrom);
      if (dateTo) qs.set("dateTo", dateTo);
      const res = await fetch(`/api/admin/audit?${qs.toString()}`, { cache: "no-store" });
      if (!res.ok) throw new Error("Failed to export audit trail");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "audit-trail.csv";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export failed");
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-teal-700">
            Admin Security &amp; Compliance · Timezone {timezoneLabel}
          </p>
          <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">
            Immutable Append-Only Audit Trail
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Records every create, clear, void, payout, transfer, FX change, dispute, role change, reveal, and KYC view/upload/delete with redacted secrets.
          </p>
        </div>
        <button
          type="button"
          disabled={exporting}
          onClick={exportCsv}
          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
        >
          <Download className="h-4 w-4 text-teal-700" />
          {exporting ? "Exporting..." : "Export Audit CSV"}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-2.5 rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:grid-cols-2 lg:grid-cols-5">
        <input
          type="text"
          value={action}
          onChange={(e) => {
            setPage(1);
            setAction(e.target.value);
          }}
          placeholder="Filter action (e.g. kyc.view)"
          className="min-h-[42px] rounded-lg border border-slate-300 px-3 text-xs"
        />
        <select
          value={recordType}
          onChange={(e) => {
            setPage(1);
            setRecordType(e.target.value);
          }}
          className="min-h-[42px] rounded-lg border border-slate-300 px-3 text-xs"
        >
          <option value="">All Record Types</option>
          <option value="transactions">transactions</option>
          <option value="daily_fx_rates">daily_fx_rates</option>
          <option value="disputes">disputes</option>
          <option value="payouts">payouts</option>
          <option value="transfers">transfers</option>
          <option value="kyc_records">kyc_records</option>
          <option value="file_objects">file_objects</option>
          <option value="accounts">accounts</option>
          <option value="entities">entities</option>
          <option value="profiles">profiles</option>
        </select>
        <input
          type="text"
          value={actorEmail}
          onChange={(e) => {
            setPage(1);
            setActorEmail(e.target.value);
          }}
          placeholder="Actor email"
          className="min-h-[42px] rounded-lg border border-slate-300 px-3 text-xs"
        />
        <input
          type="date"
          value={dateFrom}
          onChange={(e) => {
            setPage(1);
            setDateFrom(e.target.value);
          }}
          className="min-h-[42px] rounded-lg border border-slate-300 px-3 text-xs"
        />
        <input
          type="date"
          value={dateTo}
          onChange={(e) => {
            setPage(1);
            setDateTo(e.target.value);
          }}
          className="min-h-[42px] rounded-lg border border-slate-300 px-3 text-xs"
        />
      </div>

      {userActivity.length > 0 ? (
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-2.5">
          <h2 className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-700">
            <Users className="h-4 w-4 text-teal-700" />
            User Activity Summary (Click to filter by actor)
          </h2>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4 text-xs">
            {userActivity.map((ua) => (
              <button
                key={`${ua.actor_email}:${ua.actor_role}`}
                type="button"
                onClick={() => {
                  setPage(1);
                  setActorEmail(ua.actor_email);
                }}
                className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-left hover:border-teal-400 hover:bg-teal-50/40"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-bold text-slate-900">{ua.actor_email}</span>
                  <span className="rounded bg-slate-900 px-1.5 py-0.5 text-[10px] font-bold uppercase text-teal-300">
                    {ua.actor_role}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-slate-600 tabular-nums">
                  Actions: <strong>{ua.total_actions}</strong> · Logins: <strong>{ua.login_count}</strong>
                </p>
                <p className="text-[10px] text-slate-500 tabular-nums">
                  Last: {formatDisplayDateTime(ua.last_active_at, timezoneLabel)}
                </p>
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {error ? <ErrorBanner message={error} onRetry={loadAudit} /> : null}

      {loading && rows.length === 0 ? (
        <AdminTableSkeleton />
      ) : rows.length === 0 ? (
        <EmptyState title="No Matching Audit Events" description="Adjust filters to see events." />
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
          <div className="divide-y divide-slate-100">
            {rows.map((ev) => (
              <div key={ev.id} className="p-3.5 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-slate-900 px-2 py-0.5 font-mono text-[11px] font-semibold text-teal-300">
                      {ev.action}
                    </span>
                    <span className="font-semibold text-slate-800">{ev.record_type}</span>
                    <span className="font-mono text-[11px] text-slate-500">{ev.record_id}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-slate-500 tabular-nums">
                      {formatDisplayDateTime(ev.created_at, timezoneLabel)}
                    </span>
                    {(ev.old_value || ev.new_value) ? (
                      <button
                        type="button"
                        onClick={() => setDiffRow(ev)}
                        className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Eye className="h-3 w-3" />
                        Inspect
                      </button>
                    ) : null}
                  </div>
                </div>
                <p className="text-slate-600">
                  Actor: <span className="font-semibold text-slate-800">{ev.actor_email}</span> (
                  {ev.actor_role})
                </p>
                {(ev.old_value || ev.new_value) ? (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {ev.old_value ? (
                      <pre className="overflow-x-auto rounded bg-slate-50 p-2 text-[11px] text-slate-700">
                        old: {JSON.stringify(ev.old_value)}
                      </pre>
                    ) : null}
                    {ev.new_value ? (
                      <pre className="overflow-x-auto rounded bg-teal-50/50 p-2 text-[11px] text-slate-800">
                        new: {JSON.stringify(ev.new_value)}
                      </pre>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs">
            <span className="text-slate-600 tabular-nums">Total events: {total}</span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="min-h-[36px] rounded-lg border border-slate-300 px-3 font-medium disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={page * 30 >= total}
                onClick={() => setPage((p) => p + 1)}
                className="min-h-[36px] rounded-lg border border-slate-300 px-3 font-medium disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        </div>
      )}

      {diffRow ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Audit Event Payload Inspector"
        >
          <div className="w-full max-w-2xl rounded-2xl bg-white p-5 shadow-2xl max-h-[85vh] overflow-y-auto space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {diffRow.action} · {diffRow.record_type}
                </h3>
                <p className="text-xs text-slate-500">
                  Actor: {diffRow.actor_email} ({diffRow.actor_role}) ·{" "}
                  {formatDisplayDateTime(diffRow.created_at, timezoneLabel)}
                </p>
              </div>
              <button type="button" onClick={() => setDiffRow(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
              <div>
                <p className="font-semibold text-slate-600 mb-1">Before (Old Value)</p>
                <pre className="overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-3 text-[11px] text-slate-800 max-h-72">
                  {diffRow.old_value ? JSON.stringify(diffRow.old_value, null, 2) : "— (Created / N/A)"}
                </pre>
              </div>
              <div>
                <p className="font-semibold text-teal-800 mb-1">After (New Value)</p>
                <pre className="overflow-auto rounded-xl border border-teal-200 bg-teal-50/40 p-3 text-[11px] text-slate-900 max-h-72">
                  {diffRow.new_value ? JSON.stringify(diffRow.new_value, null, 2) : "— (Deleted / Read)"}
                </pre>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
