"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Archive,
  CalendarClock,
  Download,
  FileSpreadsheet,
  FileText,
  Play,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { adminFetch } from "@/lib/client/admin-approval";
import { readFastCache, writeFastCache } from "@/lib/client/fast-cache";
import { formatFxRate, formatMoney } from "@/lib/domain/decimal";
import { formatDisplayDateTime } from "@/lib/domain/time";
import type { CurrencyConfig, EntityAdmin } from "@/lib/types";
import { ProfitSkeleton } from "@/components/Skeletons";
import { EmptyState, ErrorBanner } from "@/components/StateViews";
import { StatusBadge } from "@/components/StatusBadge";

interface ProfitRow {
  id: string;
  business_date: string;
  utr: string;
  currency_code: string;
  decimal_scale: number;
  merchant_id: string;
  merchant_name: string;
  trader_id: string;
  trader_name: string;
  gross_amount: string;
  merchant_pct: string;
  merchant_flat_fee: string;
  trader_pct: string;
  trader_flat_fee: string;
  effective_spread_pct: string;
  local_net_profit: string;
  applied_fx_rate: string;
  fx_is_fallback: boolean;
  fx_is_manual_override: boolean;
  usdt_net_profit: string;
}

interface GroupRow {
  group_key: string;
  currency_code: string;
  decimal_scale: number;
  tx_count: number;
  gross_amount: string;
  local_net_profit: string;
  usdt_net_profit: string;
  merchant_fee?: string;
  trader_cost?: string;
}

interface ProfitReportPayload {
  total_transactions: number;
  total_usdt_profit: string;
  rows: ProfitRow[];
  groupings: {
    daily: GroupRow[];
    monthly: GroupRow[];
    currency: GroupRow[];
    merchant: GroupRow[];
    trader: GroupRow[];
  };
  currencies: CurrencyConfig[];
  entities: EntityAdmin[];
}

type GroupingMode = "transactions" | "daily" | "monthly" | "currency" | "merchant" | "trader";

export function ProfitClient({
  initialData = null,
}: {
  initialData?: ProfitReportPayload | null;
}) {
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [currency, setCurrency] = useState("");
  const [merchantId, setMerchantId] = useState("");
  const [traderId, setTraderId] = useState("");
  const [groupMode, setGroupMode] = useState<GroupingMode>("transactions");

  const [data, setData] = useState<ProfitReportPayload | null>(initialData);
  const [loading, setLoading] = useState(!initialData);
  const [error, setError] = useState<string | null>(null);
  const [exportBusy, setExportBusy] = useState<"csv" | "xlsx" | "pdf" | null>(null);
  const [page, setPage] = useState(1);
  const pageSize = 25;
  const skipInitialProfitFetchRef = useRef(Boolean(initialData));

  const buildQuery = useCallback(() => {
    const qs = new URLSearchParams();
    if (dateFrom) qs.set("dateFrom", dateFrom);
    if (dateTo) qs.set("dateTo", dateTo);
    if (currency) qs.set("currency", currency);
    if (merchantId) qs.set("merchantId", merchantId);
    if (traderId) qs.set("traderId", traderId);
    return qs.toString();
  }, [dateFrom, dateTo, currency, merchantId, traderId]);

  const latestProfitRef = useRef(data);
  latestProfitRef.current = data;

  const loadReport = useCallback(async () => {
    setError(null);
    const qs = buildQuery();
    const cacheKey = `profit:${qs}`;
    const cached = readFastCache<ProfitReportPayload>(cacheKey);
    if (cached && !latestProfitRef.current) {
      setData(cached);
      setLoading(false);
    }
    try {
      const res = await fetch(`/api/profit?${qs}`, { cache: "no-store" });
      const json = (await res.json()) as ProfitReportPayload & { error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to load profit report");
      setData(json);
      writeFastCache(cacheKey, json);
      setPage(1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load profit report");
    } finally {
      setLoading(false);
    }
  }, [buildQuery]);

  useEffect(() => {
    if (initialData) {
      writeFastCache("profit:", initialData);
    }
  }, [initialData]);

  useEffect(() => {
    if (
      skipInitialProfitFetchRef.current &&
      !dateFrom &&
      !dateTo &&
      !currency &&
      !merchantId &&
      !traderId
    ) {
      skipInitialProfitFetchRef.current = false;
      return;
    }
    void loadReport();
  }, [loadReport, dateFrom, dateTo, currency, merchantId, traderId]);

  useEffect(() => {
    const handler = () => {
      void loadReport();
    };
    window.addEventListener("portal:realtime-sync", handler);
    return () => window.removeEventListener("portal:realtime-sync", handler);
  }, [loadReport]);

  // Sync Dynamic Island ?group=... and hash anchor navigation on /profit
  useEffect(() => {
    if (typeof window === "undefined") return;
    const validGroups = new Set(["transactions", "daily", "monthly", "currency", "merchant", "trader"]);
    const applyDeepLink = (searchStr: string, hashStr: string) => {
      const sp = new URLSearchParams(searchStr);
      const grp = sp.get("group");
      if (grp && validGroups.has(grp)) {
        setGroupMode(grp as GroupingMode);
      }
      if (hashStr) {
        requestAnimationFrame(() => {
          document.getElementById(hashStr.replace(/^#/, ""))?.scrollIntoView({ behavior: "smooth" });
        });
      }
    };

    applyDeepLink(window.location.search, window.location.hash);

    const onDeepLink = (ev: Event) => {
      const detail = (ev as CustomEvent<{ pathname?: string; search?: string; hash?: string }>).detail;
      if (detail?.pathname === "/profit") {
        applyDeepLink(detail.search ?? "", detail.hash ?? "");
      }
    };
    window.addEventListener("portal:deep-link", onDeepLink);
    return () => window.removeEventListener("portal:deep-link", onDeepLink);
  }, []);

  // Scheduled Reports state
  const [schedules, setSchedules] = useState<
    Array<{
      id: string;
      name: string;
      format: "csv" | "xlsx" | "pdf";
      frequency: "daily" | "weekly" | "monthly";
      filter_currency: string | null;
      recipient_email: string;
      is_active: boolean;
      last_run_at: string | null;
      archived_at: string | null;
    }>
  >([]);
  const [showArchivedSchedules, setShowArchivedSchedules] = useState(false);
  const [schedName, setSchedName] = useState("");
  const [schedFormat, setSchedFormat] = useState<"pdf" | "xlsx" | "csv">("pdf");
  const [schedFreq, setSchedFreq] = useState<"daily" | "weekly" | "monthly">("weekly");
  const [schedCurrency, setSchedCurrency] = useState("");
  const [schedEmail, setSchedEmail] = useState("");
  const [schedBusy, setSchedBusy] = useState(false);
  const [schedMsg, setSchedMsg] = useState<string | null>(null);

  const loadSchedules = useCallback(async () => {
    try {
      const qs = showArchivedSchedules ? "?includeArchived=1" : "";
      const res = await fetch(`/api/reports/schedules${qs}`, { cache: "no-store" });
      if (!res.ok) return;
      const j = (await res.json()) as { schedules?: typeof schedules };
      setSchedules(j.schedules ?? []);
    } catch {
      // Non-blocking
    }
  }, [showArchivedSchedules]);

  useEffect(() => {
    void loadSchedules();
  }, [loadSchedules]);

  const createSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    setSchedBusy(true);
    setSchedMsg(null);
    try {
      const res = await fetch("/api/reports/schedules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: schedName,
          format: schedFormat,
          frequency: schedFreq,
          filterCurrency: schedCurrency || "",
          recipientEmail: schedEmail,
        }),
      });
      const j = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(j.error || "Failed to save schedule");
      setSchedName("");
      setSchedEmail("");
      setSchedMsg("Scheduled report created.");
      await loadSchedules();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save schedule");
    } finally {
      setSchedBusy(false);
    }
  };

  const runScheduleAction = async (
    id: string,
    action: "run_now" | "toggle" | "archive" | "recover" | "delete"
  ) => {
    setSchedBusy(true);
    setSchedMsg(null);
    try {
      const res = await adminFetch(`/api/reports/schedules/${encodeURIComponent(id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const j = (await res.json()) as { exportUrl?: string; format?: string; error?: string };
      if (!res.ok) throw new Error(j.error || `Failed to ${action}`);
      if (action === "run_now" && j.exportUrl) {
        const expRes = await fetch(j.exportUrl, { cache: "no-store" });
        if (expRes.ok) {
          const blob = await expRes.blob();
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `scheduled-profit-report.${j.format || "pdf"}`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
        }
        setSchedMsg("Report generated & downloaded.");
      } else {
        setSchedMsg(`Schedule action "${action}" completed.`);
      }
      await loadSchedules();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Schedule action failed");
    } finally {
      setSchedBusy(false);
    }
  };

  const downloadExport = async (format: "csv" | "xlsx" | "pdf") => {
    setExportBusy(format);
    setError(null);
    try {
      const qs = buildQuery();
      const sep = qs ? `&${qs}` : "";
      const res = await fetch(`/api/profit/export?format=${format}${sep}`, { cache: "no-store" });
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(j?.error || `Export failed (${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `profit-breakdown.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to export report");
    } finally {
      setExportBusy(null);
    }
  };

  if (loading && !data) return <ProfitSkeleton />;
  if (error && !data) return <ErrorBanner message={error} onRetry={loadReport} />;
  if (!data) return null;

  const activeGroups: GroupRow[] =
    groupMode === "transactions" ? [] : data.groupings[groupMode] ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-teal-700">
            Admin Only · Commission & Margin Analytics
          </p>
          <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">
            Profit Breakdown & Exports
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
            Eligible Cleared transactions: <strong>{data.total_transactions}</strong> · Combined Net Profit:{" "}
            <strong className="text-teal-700" data-testid="profit-total-usdt">
              {formatMoney(data.total_usdt_profit, 6, "USDT")}
            </strong>
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={exportBusy !== null}
            onClick={() => downloadExport("csv")}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
          >
            <Download className="h-4 w-4 text-teal-700" />
            {exportBusy === "csv" ? "Exporting CSV..." : "Export CSV"}
          </button>
          <button
            type="button"
            disabled={exportBusy !== null}
            onClick={() => downloadExport("xlsx")}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-teal-600 px-4 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
          >
            <FileSpreadsheet className="h-4 w-4" />
            {exportBusy === "xlsx" ? "Exporting Excel..." : "Export Excel (.xlsx)"}
          </button>
          <button
            type="button"
            disabled={exportBusy !== null}
            onClick={() => downloadExport("pdf")}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            <FileText className="h-4 w-4 text-teal-300" />
            {exportBusy === "pdf" ? "Generating PDF..." : "Export PDF"}
          </button>
        </div>
      </div>

      {/* Filters & Group Switcher */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-3">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          <input
            type="date"
            aria-label="Date From"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="min-h-[42px] rounded-xl border border-slate-300 px-3 text-xs"
          />
          <input
            type="date"
            aria-label="Date To"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="min-h-[42px] rounded-xl border border-slate-300 px-3 text-xs"
          />
          <select
            value={currency}
            onChange={(e) => setCurrency(e.target.value)}
            className="min-h-[42px] rounded-xl border border-slate-300 px-3 text-xs"
          >
            <option value="">All Currencies</option>
            {data.currencies.map((c) => (
              <option key={c.code} value={c.code}>
                {c.code}
              </option>
            ))}
          </select>
          <select
            value={merchantId}
            onChange={(e) => setMerchantId(e.target.value)}
            className="min-h-[42px] rounded-xl border border-slate-300 px-3 text-xs"
          >
            <option value="">All Merchants</option>
            {data.entities
              .filter((e) => e.role === "merchant")
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.currency_code})
                </option>
              ))}
          </select>
          <select
            value={traderId}
            onChange={(e) => setTraderId(e.target.value)}
            className="min-h-[42px] rounded-xl border border-slate-300 px-3 text-xs"
          >
            <option value="">All Traders</option>
            {data.entities
              .filter((e) => e.role === "trader")
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.currency_code})
                </option>
              ))}
          </select>
        </div>

        <div className="flex flex-wrap gap-1.5 border-t border-slate-100 pt-3">
          {(
            [
              ["transactions", "Transactions"],
              ["daily", "Daily"],
              ["monthly", "Monthly"],
              ["currency", "Currency-wise"],
              ["merchant", "Merchant-wise"],
              ["trader", "Trader-wise"],
            ] as Array<[GroupingMode, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setGroupMode(key)}
              className={`min-h-[38px] rounded-lg px-3.5 text-xs font-semibold transition-colors ${
                groupMode === key
                  ? "bg-slate-900 text-white"
                  : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {error ? <ErrorBanner message={error} onRetry={loadReport} /> : null}

      <div id="analytics-table">
      {groupMode === "transactions" ? (
        data.rows.length === 0 ? (
          <EmptyState
            title="No Cleared Transactions Match Filters"
            description="Only active Cleared transactions contribute to realized profit."
          />
        ) : (
          <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                  <tr>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-3 py-3">UTR</th>
                    <th className="px-3 py-3">Ccy</th>
                    <th className="px-3 py-3 text-right">Gross</th>
                    <th className="px-3 py-3 text-right">Merch %</th>
                    <th className="px-3 py-3 text-right">Trader %</th>
                    <th className="px-3 py-3 text-right">Spread %</th>
                    <th className="px-3 py-3 text-right">Local Profit</th>
                    <th className="px-3 py-3 text-right">Applied FX</th>
                    <th className="px-4 py-3 text-right">USDT Profit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.rows.slice((page - 1) * pageSize, page * pageSize).map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 tabular-nums">{r.business_date}</td>
                      <td className="px-3 py-2.5 font-mono font-bold text-slate-900">{r.utr}</td>
                      <td className="px-3 py-2.5 font-semibold">{r.currency_code}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {formatMoney(r.gross_amount, r.decimal_scale)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{r.merchant_pct}%</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{r.trader_pct}%</td>
                      <td className="px-3 py-2.5 text-right font-medium tabular-nums">
                        {r.effective_spread_pct}%
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-semibold tabular-nums ${
                          Number(r.local_net_profit) < 0 ? "text-rose-700" : "text-slate-900"
                        }`}
                      >
                        {formatMoney(r.local_net_profit, r.decimal_scale)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        <span>{formatFxRate(r.applied_fx_rate)}</span>
                        {r.fx_is_fallback ? (
                          <span className="ml-1">
                            <StatusBadge value="fallback" label="FB" />
                          </span>
                        ) : null}
                      </td>
                      <td
                        className={`px-4 py-2.5 text-right font-bold tabular-nums ${
                          Number(r.usdt_net_profit) < 0 ? "text-rose-700" : "text-teal-700"
                        }`}
                      >
                        {r.usdt_net_profit}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="md:hidden divide-y divide-slate-200">
              {data.rows.slice((page - 1) * pageSize, page * pageSize).map((r) => (
                <div key={r.id} className="p-4 space-y-1.5 text-xs tabular-nums">
                  <div className="flex justify-between">
                    <span className="font-mono font-bold text-slate-900">{r.utr}</span>
                    <span className="font-bold text-teal-700">{formatMoney(r.usdt_net_profit, 6, "USDT")}</span>
                  </div>
                  <p className="text-slate-600">
                    {r.business_date} · {r.currency_code} Gross {formatMoney(r.gross_amount, r.decimal_scale)} · Spread{" "}
                    {r.effective_spread_pct}%
                  </p>
                  <p className="text-slate-500">
                    Merch {r.merchant_pct}% · Trader {r.trader_pct}% · Local Profit {formatMoney(r.local_net_profit, r.decimal_scale)} · FX{" "}
                    {formatFxRate(r.applied_fx_rate)}
                  </p>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs">
              <span className="text-slate-600 tabular-nums">
                Page {page} of {Math.max(1, Math.ceil(data.rows.length / pageSize))} · {data.rows.length} cleared rows
              </span>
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
                  disabled={page * pageSize >= data.rows.length}
                  onClick={() => setPage((p) => p + 1)}
                  className="min-h-[36px] rounded-lg border border-slate-300 px-3 font-medium disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          </div>
        )
      ) : activeGroups.length === 0 ? (
        <EmptyState
          title="No Grouped Summary Rows"
          description="Cleared transactions matching filters will aggregate here."
        />
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                <tr>
                  <th className="px-4 py-3">Group</th>
                  <th className="px-3 py-3">Currency</th>
                  <th className="px-3 py-3 text-right">Cleared Count</th>
                  <th className="px-3 py-3 text-right">Gross Volume</th>
                  <th className="px-3 py-3 text-right">Local Net Profit</th>
                  <th className="px-4 py-3 text-right">Net Profit (USDT)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {activeGroups.map((g) => (
                  <tr key={g.group_key} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-semibold text-slate-900">{g.group_key}</td>
                    <td className="px-3 py-3">{g.currency_code}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{g.tx_count}</td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      {formatMoney(g.gross_amount, g.decimal_scale, g.currency_code)}
                    </td>
                    <td className="px-3 py-3 text-right font-semibold tabular-nums">
                      {formatMoney(g.local_net_profit, g.decimal_scale, g.currency_code)}
                    </td>
                    <td className="px-4 py-3 text-right font-bold text-teal-700 tabular-nums">
                      {g.usdt_net_profit} USDT
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      </div>

      {/* Scheduled Reports Center (Add, Run Now, Archive, Recover, Delete) */}
      <section id="scheduled-reports" className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h2 className="inline-flex items-center gap-2 text-sm font-bold text-slate-900">
              <CalendarClock className="h-4 w-4 text-teal-700" />
              Scheduled Profit &amp; Settlement Reports ({schedules.length})
            </h2>
            <p className="text-[11px] text-slate-500">
              Automate recurring PDF, Excel, or CSV report snapshots and run ad-hoc exports anytime.
            </p>
          </div>
          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={showArchivedSchedules}
              onChange={(e) => setShowArchivedSchedules(e.target.checked)}
            />
            Show Archived
          </label>
        </div>

        {schedMsg ? (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900">
            {schedMsg}
          </div>
        ) : null}

        <form onSubmit={createSchedule} className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-6">
          <input
            type="text"
            required
            placeholder="Schedule name (e.g. Weekly CFO PDF)"
            value={schedName}
            onChange={(e) => setSchedName(e.target.value)}
            className="min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs lg:col-span-2"
          />
          <select
            value={schedFormat}
            onChange={(e) => setSchedFormat(e.target.value as "pdf" | "xlsx" | "csv")}
            className="min-h-[40px] rounded-lg border border-slate-300 px-2.5 text-xs"
          >
            <option value="pdf">PDF (.pdf)</option>
            <option value="xlsx">Excel (.xlsx)</option>
            <option value="csv">CSV (.csv)</option>
          </select>
          <select
            value={schedFreq}
            onChange={(e) => setSchedFreq(e.target.value as "daily" | "weekly" | "monthly")}
            className="min-h-[40px] rounded-lg border border-slate-300 px-2.5 text-xs"
          >
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
            <option value="monthly">Monthly</option>
          </select>
          <input
            type="email"
            required
            placeholder="Recipient email"
            value={schedEmail}
            onChange={(e) => setSchedEmail(e.target.value)}
            className="min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs"
          />
          <div className="flex gap-2">
            <select
              aria-label="Schedule filter currency"
              value={schedCurrency}
              onChange={(e) => setSchedCurrency(e.target.value)}
              className="w-24 min-h-[40px] rounded-lg border border-slate-300 px-2 text-xs"
            >
              <option value="">All Ccy</option>
              {data.currencies.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code}
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={schedBusy}
              className="flex-1 min-h-[40px] rounded-lg bg-teal-600 px-3 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
            >
              Add Schedule
            </button>
          </div>
        </form>

        {schedules.length === 0 ? (
          <p className="text-xs text-slate-500">No report schedules saved yet.</p>
        ) : (
          <div className="divide-y divide-slate-100 text-xs">
            {schedules.map((s) => (
              <div key={s.id} className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-slate-900">{s.name}</span>
                    <span className="rounded bg-slate-900 px-2 py-0.5 text-[10px] font-bold uppercase text-teal-300">
                      {s.format} · {s.frequency}
                    </span>
                    {s.filter_currency ? (
                      <span className="rounded bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-800">
                        {s.filter_currency}
                      </span>
                    ) : null}
                    {s.archived_at ? (
                      <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                        Archived
                      </span>
                    ) : (
                      <StatusBadge value={s.is_active ? "active" : "inactive"} />
                    )}
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    To: {s.recipient_email}
                    {s.last_run_at ? ` · Last run: ${formatDisplayDateTime(s.last_run_at)}` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {!s.archived_at ? (
                    <>
                      <button
                        type="button"
                        disabled={schedBusy}
                        onClick={() => runScheduleAction(s.id, "run_now")}
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-teal-600 px-2.5 text-[11px] font-semibold text-white hover:bg-teal-700"
                      >
                        <Play className="h-3 w-3" />
                        Run Now
                      </button>
                      <button
                        type="button"
                        disabled={schedBusy}
                        onClick={() => runScheduleAction(s.id, "toggle")}
                        className="min-h-[32px] rounded-lg border border-slate-300 px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                      >
                        {s.is_active ? "Pause" : "Resume"}
                      </button>
                      <button
                        type="button"
                        disabled={schedBusy}
                        onClick={() => runScheduleAction(s.id, "archive")}
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 text-[11px] font-semibold text-amber-800"
                      >
                        <Archive className="h-3 w-3" />
                        Archive
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={schedBusy}
                      onClick={() => runScheduleAction(s.id, "recover")}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-teal-300 bg-teal-50 px-2.5 text-[11px] font-semibold text-teal-800"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Recover
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={schedBusy}
                    onClick={() => runScheduleAction(s.id, "delete")}
                    className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-[11px] font-semibold text-rose-700"
                  >
                    <Trash2 className="h-3 w-3" />
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
