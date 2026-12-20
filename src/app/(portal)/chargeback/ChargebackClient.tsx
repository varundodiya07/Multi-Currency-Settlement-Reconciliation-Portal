"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Archive,
  Check,
  Clock,
  Copy,
  Eye,
  FileUp,
  Plus,
  RotateCcw,
  Search,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import { adminFetch } from "@/lib/client/admin-approval";
import { readFastCache, writeFastCache } from "@/lib/client/fast-cache";
import { INITIAL_CURRENCY_SCALES, formatMoney } from "@/lib/domain/decimal";
import { formatDisplayDateTime } from "@/lib/domain/time";
import { prepareUploadFile } from "@/lib/client/image-compress";
import type { DisputeRow, RiskRatioRow, UserRole } from "@/lib/types";
import { DocumentViewerModal } from "@/components/DocumentViewerModal";
import { ChargebackSkeleton } from "@/components/Skeletons";
import { EmptyState, ErrorBanner, LoadingPanel } from "@/components/StateViews";
import { StatusBadge } from "@/components/StatusBadge";

interface ClearedTxOption {
  id: string;
  utr: string;
  business_date: string;
  currency_code: string;
  gross_amount: string;
  merchant_name: string;
  trader_name: string;
  account_name: string;
}

interface DisputeEventRow {
  id: string;
  from_status: string | null;
  to_status: string;
  note: string;
  actor_label: string;
  created_at: string;
}

interface DisputesPayload {
  business_today: string;
  disputes: DisputeRow[];
  deadlines: { overdue_count: number; upcoming_count: number };
  risk_ratios: RiskRatioRow[];
  currencies?: Array<{ code: string; decimal_scale: number }>;
  role: UserRole;
}

export function ChargebackClient({
  role,
  initialData = null,
}: {
  role: UserRole;
  initialData?: DisputesPayload | null;
}) {
  const isAdmin = role === "admin";

  const [data, setData] = useState<DisputesPayload | null>(initialData);
  const [loading, setLoading] = useState(!initialData);
  const [error, setError] = useState<string | null>(null);

  const [filterType, setFilterType] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [filterQuery, setFilterQuery] = useState("");
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [copiedUtr, setCopiedUtr] = useState<string | null>(null);
  const [resolutionNote, setResolutionNote] = useState("");
  const [cohortFrom, setCohortFrom] = useState("");
  const [cohortTo, setCohortTo] = useState("");
  const [showArchivedDisputes, setShowArchivedDisputes] = useState(false);

  // Timeline modal
  const [timelineDispute, setTimelineDispute] = useState<DisputeRow | null>(null);
  const [timelineEvents, setTimelineEvents] = useState<DisputeEventRow[]>([]);
  const [timelineLoading, setTimelineLoading] = useState(false);

  // Create Dispute Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [utrQuery, setUtrQuery] = useState("");
  const [clearedOptions, setClearedOptions] = useState<ClearedTxOption[]>([]);
  const [selectedTxId, setSelectedTxId] = useState("");
  const [disputeType, setDisputeType] = useState<"chargeback" | "customer_refund">("chargeback");
  const [amount, setAmount] = useState("");
  const [penaltyFee, setPenaltyFee] = useState("0");
  const [deadline, setDeadline] = useState("");
  const [notes, setNotes] = useState("");
  const [proofFileId, setProofFileId] = useState<string | null>(null);
  const [proofLabel, setProofLabel] = useState<string | null>(null);
  const [uploadingProof, setUploadingProof] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [viewerFileId, setViewerFileId] = useState<string | null>(null);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const latestCbRef = useRef(data);
  latestCbRef.current = data;
  const skipInitialCbFetchRef = useRef(Boolean(initialData));

  const loadDisputes = useCallback(async () => {
    setError(null);
    const cacheKey = `disputes:${filterType}:${filterStatus}:${cohortFrom}:${cohortTo}:${isAdmin && showArchivedDisputes ? "1" : "0"}`;
    const cached = readFastCache<DisputesPayload>(cacheKey);
    if (cached && !latestCbRef.current) {
      setData(cached);
      setLoading(false);
    }
    try {
      const qs = new URLSearchParams();
      if (filterType) qs.set("disputeType", filterType);
      if (filterStatus) qs.set("status", filterStatus);
      if (cohortFrom) qs.set("dateFrom", cohortFrom);
      if (cohortTo) qs.set("dateTo", cohortTo);
      if (isAdmin && showArchivedDisputes) qs.set("includeArchived", "1");
      const res = await fetch(`/api/disputes?${qs.toString()}`, { cache: "no-store" });
      const json = (await res.json()) as DisputesPayload & { error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to load disputes");
      setData(json);
      writeFastCache(cacheKey, json);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load disputes");
    } finally {
      setLoading(false);
    }
  }, [filterType, filterStatus, cohortFrom, cohortTo, isAdmin, showArchivedDisputes]);

  useEffect(() => {
    if (initialData) {
      writeFastCache("disputes:::::0", initialData);
    }
  }, [initialData]);

  useEffect(() => {
    if (
      skipInitialCbFetchRef.current &&
      !filterType &&
      !filterStatus &&
      !cohortFrom &&
      !cohortTo &&
      !showArchivedDisputes
    ) {
      skipInitialCbFetchRef.current = false;
      return;
    }
    void loadDisputes();
  }, [loadDisputes, filterType, filterStatus, cohortFrom, cohortTo, showArchivedDisputes]);

  useEffect(() => {
    const handler = () => {
      void loadDisputes();
    };
    window.addEventListener("portal:realtime-sync", handler);
    return () => window.removeEventListener("portal:realtime-sync", handler);
  }, [loadDisputes]);

  const searchClearedTx = useCallback(async (q: string) => {
    try {
      const res = await fetch(
        `/api/disputes?searchCleared=${encodeURIComponent(q)}`,
        { cache: "no-store" }
      );
      if (!res.ok) return;
      const json = (await res.json()) as { clearedTransactions?: ClearedTxOption[] };
      const list = json.clearedTransactions ?? [];
      setClearedOptions(list);
      if (list[0]) {
        setSelectedTxId((prev) => (list.some((x) => x.id === prev) ? prev : list[0]!.id));
      }
    } catch {
      // Ignore
    }
  }, []);

  useEffect(() => {
    if (createOpen) {
      void searchClearedTx(utrQuery);
    }
  }, [createOpen, utrQuery, searchClearedTx]);

  const selectedTx = clearedOptions.find((t) => t.id === selectedTxId) ?? null;

  const handleProofSelect = async (file: File | null) => {
    if (!file) return;
    setUploadingProof(true);
    setFormError(null);
    try {
      const prepared = await prepareUploadFile(file);
      const fd = new FormData();
      fd.append("file", prepared.file);
      fd.append("category", "dispute_proof");
      const res = await fetch("/api/files/upload", { method: "POST", body: fd });
      const json = (await res.json()) as {
        file?: { id: string; original_filename: string; size_bytes: number };
        error?: string;
      };
      if (!res.ok || !json.file) throw new Error(json.error || "Upload failed");
      setProofFileId(json.file.id);
      setProofLabel(
        `${json.file.original_filename} (${(json.file.size_bytes / 1024).toFixed(0)} KB)`
      );
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploadingProof(false);
    }
  };

  const submitDispute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTxId) return;
    setSubmitting(true);
    setFormError(null);
    try {
      const res = await fetch("/api/disputes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transactionId: selectedTxId,
          disputeType,
          amount: amount.trim(),
          penaltyFee: penaltyFee.trim() || "0",
          responseDeadline: deadline || null,
          notes,
          proofFileId,
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to log dispute");
      setCreateOpen(false);
      setAmount("");
      setPenaltyFee("0");
      setNotes("");
      setProofFileId(null);
      setProofLabel(null);
      await loadDisputes();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Failed to log dispute");
    } finally {
      setSubmitting(false);
    }
  };

  const scaleMap = useMemo(() => {
    const map: Record<string, number> = { ...INITIAL_CURRENCY_SCALES };
    for (const c of data?.currencies ?? []) {
      map[c.code] = c.decimal_scale;
    }
    return map;
  }, [data?.currencies]);

  const filteredDisputes = useMemo(() => {
    const list = data?.disputes ?? [];
    const today = data?.business_today || "";
    const q = filterQuery.trim().toLowerCase();
    return list.filter((d) => {
      if (overdueOnly) {
        const isPendingDeadline =
          Boolean(d.response_deadline) &&
          ["open", "deducted_from_merchant"].includes(d.status) &&
          Boolean(today);
        if (!isPendingDeadline) return false;
        const diffDays = Math.round(
          (new Date(`${d.response_deadline}T00:00:00Z`).getTime() -
            new Date(`${today}T00:00:00Z`).getTime()) /
            86_400_000
        );
        if (diffDays > 3) return false;
      }
      if (!q) return true;
      return (
        d.original_utr.toLowerCase().includes(q) ||
        d.merchant_name.toLowerCase().includes(q) ||
        d.trader_name.toLowerCase().includes(q) ||
        d.account_name.toLowerCase().includes(q)
      );
    });
  }, [data?.disputes, data?.business_today, filterQuery, overdueOnly]);

  const copyUtr = async (val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedUtr(val);
      setTimeout(() => setCopiedUtr((p) => (p === val ? null : p)), 1500);
    } catch {
      // Ignore clipboard restriction
    }
  };

  const deadlinePill = (d: DisputeRow) => {
    if (!d.response_deadline || !["open", "deducted_from_merchant"].includes(d.status)) {
      return null;
    }
    const today = data?.business_today;
    if (!today) return null;
    const diffDays = Math.round(
      (new Date(`${d.response_deadline}T00:00:00Z`).getTime() -
        new Date(`${today}T00:00:00Z`).getTime()) /
        86_400_000
    );
    if (diffDays < 0) {
      return (
        <span className="inline-block rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-800">
          Overdue {Math.abs(diffDays)}d
        </span>
      );
    }
    if (diffDays === 0) {
      return (
        <span className="inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
          Due Today
        </span>
      );
    }
    if (diffDays <= 3) {
      return (
        <span className="inline-block rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
          Due in {diffDays}d
        </span>
      );
    }
    return null;
  };

  const openTimeline = async (d: DisputeRow) => {
    setTimelineDispute(d);
    setTimelineEvents([]);
    setTimelineLoading(true);
    try {
      const res = await fetch(`/api/disputes/${encodeURIComponent(d.id)}/events`, {
        cache: "no-store",
      });
      const json = (await res.json()) as { events?: DisputeEventRow[]; error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to load dispute history");
      setTimelineEvents(json.events ?? []);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to load timeline");
    } finally {
      setTimelineLoading(false);
    }
  };

  const resolveDispute = async (
    disputeId: string,
    nextStatus: "deducted_from_merchant" | "won_reversed" | "closed"
  ) => {
    setActionBusyId(disputeId);
    setActionError(null);
    try {
      const res = await adminFetch(`/api/disputes/${disputeId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: nextStatus,
          note: resolutionNote.trim(),
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to update dispute status");
      setResolutionNote("");
      await loadDisputes();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to update dispute");
    } finally {
      setActionBusyId(null);
    }
  };

  const manageDisputeLifecycle = async (
    disputeId: string,
    action: "archive" | "recover" | "reverse_and_remove"
  ) => {
    setActionBusyId(disputeId);
    setActionError(null);
    try {
      const res = await adminFetch(`/api/disputes/${encodeURIComponent(disputeId)}/lifecycle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, reason: resolutionNote.trim() }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || `Failed to ${action} dispute`);
      setResolutionNote("");
      await loadDisputes();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Dispute lifecycle update failed");
    } finally {
      setActionBusyId(null);
    }
  };

  if (loading && !data) return <ChargebackSkeleton />;
  if (error && !data) return <ErrorBanner message={error} onRetry={loadDisputes} />;
  if (!data) return null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-teal-700">
            Disputes, Auto-Reversals & Risk · Today {data.business_today}
          </p>
          <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">
            Chargeback & Refund Management
          </h1>
        </div>

        <button
          type="button"
          onClick={() => {
            setCreateOpen(true);
            setFormError(null);
          }}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white shadow-xs hover:bg-rose-700"
        >
          <Plus className="h-4 w-4" />
          Log Chargeback / Refund
        </button>
      </div>

      {/* Deadlines Alert Banner */}
      {(data.deadlines.overdue_count > 0 || data.deadlines.upcoming_count > 0) ? (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 flex flex-wrap items-center gap-3">
          <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
          <span>
            Response Deadlines: <strong className="text-rose-700">{data.deadlines.overdue_count} overdue</strong> ·{" "}
            <strong>{data.deadlines.upcoming_count} due within 3 days</strong>
          </span>
        </div>
      ) : null}

      {actionError ? <ErrorBanner message={actionError} /> : null}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2.5 rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
          <input
            type="search"
            value={filterQuery}
            onChange={(e) => setFilterQuery(e.target.value)}
            placeholder="Filter by UTR, merchant, trader, bank..."
            className="w-full min-h-[40px] rounded-lg border border-slate-300 pl-9 pr-3 text-xs"
          />
        </div>

        <select
          value={filterType}
          onChange={(e) => setFilterType(e.target.value)}
          className="min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs"
        >
          <option value="">All Dispute Types</option>
          <option value="chargeback">Chargeback</option>
          <option value="customer_refund">Customer Refund</option>
        </select>

        <select
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value)}
          className="min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs"
        >
          <option value="">All Resolution Statuses</option>
          <option value="open">Open</option>
          <option value="deducted_from_merchant">Deducted from Merchant</option>
          <option value="won_reversed">Won / Reversed</option>
          <option value="closed">Closed</option>
        </select>

        {isAdmin ? (
          <>
            <label className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={showArchivedDisputes}
                onChange={(e) => setShowArchivedDisputes(e.target.checked)}
              />
              Show Removed
            </label>
            <input
              type="text"
              value={resolutionNote}
              onChange={(e) => setResolutionNote(e.target.value)}
              placeholder="Optional resolution note for next action..."
              className="min-h-[40px] min-w-[210px] rounded-lg border border-slate-300 px-3 text-xs"
            />
          </>
        ) : null}

        <button
          type="button"
          onClick={() => setOverdueOnly((v) => !v)}
          className={`min-h-[40px] rounded-lg px-3 text-xs font-semibold transition-colors ${
            overdueOnly
              ? "bg-amber-600 text-white"
              : "border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
          }`}
        >
          {overdueOnly ? "Showing Due/Overdue" : "Due Soon & Overdue"}
        </button>
      </div>

      {/* Disputes Table & Mobile Cards */}
      <section className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
        {filteredDisputes.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="No Disputes Logged"
              description="Log a Chargeback or Customer Refund linked to a cleared UTR."
            />
          </div>
        ) : (
          <>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                  <tr>
                    <th className="px-4 py-3">Original UTR & Type</th>
                    <th className="px-3 py-3">Parties & Bank</th>
                    <th className="px-3 py-3 text-right">Principal</th>
                    <th className="px-3 py-3 text-right">Penalty</th>
                    <th className="px-3 py-3 text-right">Total Deducted</th>
                    <th className="px-3 py-3">Deadline & Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredDisputes.map((d) => {
                    const rowScale = scaleMap[d.currency_code] ?? 2;
                    const isOverdue =
                      d.response_deadline &&
                      ["open", "deducted_from_merchant"].includes(d.status) &&
                      d.response_deadline < data.business_today;
                    return (
                      <tr key={d.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-bold text-slate-900">{d.original_utr}</span>
                            <button
                              type="button"
                              onClick={() => copyUtr(d.original_utr)}
                              aria-label={`Copy UTR ${d.original_utr}`}
                              className="inline-flex h-5 w-5 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                            >
                              {copiedUtr === d.original_utr ? (
                                <Check className="h-3 w-3 text-emerald-600" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                            </button>
                          </div>
                          <div className="mt-1">
                            <StatusBadge value={d.dispute_type} />
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <p className="font-semibold text-slate-800">{d.merchant_name}</p>
                          <p className="text-[11px] text-slate-500">
                            {d.trader_name} · {d.account_name}
                          </p>
                          {d.notes ? (
                            <p className="mt-0.5 text-[11px] text-slate-600 truncate max-w-xs">
                              {d.notes}
                            </p>
                          ) : null}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">
                          {formatMoney(d.amount, rowScale, d.currency_code)}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">
                          {formatMoney(d.penalty_fee, rowScale, d.currency_code)}
                        </td>
                        <td className="px-3 py-3 text-right font-bold text-rose-700 tabular-nums">
                          {formatMoney(d.total_deduction, rowScale, d.currency_code)}
                        </td>
                        <td className="px-3 py-3">
                          <div className="space-y-1">
                            <StatusBadge value={d.status} />
                            {deadlinePill(d)}
                            {d.response_deadline ? (
                              <p
                                className={`text-[11px] tabular-nums ${
                                  isOverdue ? "font-bold text-rose-700" : "text-slate-500"
                                }`}
                              >
                                Due: {d.response_deadline}
                                {isOverdue ? " (Overdue)" : ""}
                              </p>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex flex-wrap justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openTimeline(d)}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                            >
                              <Clock className="h-3.5 w-3.5" />
                              History
                            </button>
                            {d.proof_file_id && d.proof_can_view ? (
                              <button
                                type="button"
                                onClick={() => setViewerFileId(d.proof_file_id)}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                              >
                                <Eye className="h-3.5 w-3.5" />
                                Proof
                              </button>
                            ) : null}

                            {isAdmin && d.status === "open" ? (
                              <button
                                type="button"
                                disabled={actionBusyId === d.id}
                                onClick={() => resolveDispute(d.id, "deducted_from_merchant")}
                                className="min-h-[34px] rounded-lg border border-sky-300 bg-sky-50 px-2.5 text-[11px] font-semibold text-sky-900 hover:bg-sky-100"
                              >
                                Mark Deducted
                              </button>
                            ) : null}

                            {isAdmin &&
                            (d.status === "open" || d.status === "deducted_from_merchant") ? (
                              <>
                                <button
                                  type="button"
                                  disabled={actionBusyId === d.id}
                                  onClick={() => resolveDispute(d.id, "won_reversed")}
                                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-[11px] font-semibold text-white hover:bg-emerald-700"
                                >
                                  <RotateCcw className="h-3.5 w-3.5" />
                                  Won / Reversed
                                </button>
                                  <button
                                  type="button"
                                  disabled={actionBusyId === d.id}
                                  onClick={() => resolveDispute(d.id, "closed")}
                                  className="min-h-[34px] rounded-lg border border-slate-300 px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                                >
                                  Close
                                </button>
                                <button
                                  type="button"
                                  disabled={actionBusyId === d.id}
                                  onClick={() => manageDisputeLifecycle(d.id, "reverse_and_remove")}
                                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  Reverse &amp; Delete
                                </button>
                              </>
                            ) : null}
                            {isAdmin && (d.status === "won_reversed" || d.status === "closed") ? (
                              !d.archived_at ? (
                                <button
                                  type="button"
                                  disabled={actionBusyId === d.id}
                                  onClick={() => manageDisputeLifecycle(d.id, "archive")}
                                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  Remove
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={actionBusyId === d.id}
                                  onClick={() => manageDisputeLifecycle(d.id, "recover")}
                                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-teal-300 bg-teal-50 px-2.5 text-[11px] font-semibold text-teal-800 hover:bg-teal-100"
                                >
                                  <Archive className="h-3.5 w-3.5" />
                                  Recover
                                </button>
                              )
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="md:hidden divide-y divide-slate-200">
              {filteredDisputes.map((d) => {
                const rowScale = scaleMap[d.currency_code] ?? 2;
                return (
                <div key={d.id} className="p-4 space-y-2.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-mono text-sm font-bold text-slate-900">{d.original_utr}</p>
                      <p className="text-slate-500">{d.merchant_name} · {d.trader_name}</p>
                    </div>
                    <p className="font-bold text-rose-700 tabular-nums">
                      -{formatMoney(d.total_deduction, rowScale, d.currency_code)}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <StatusBadge value={d.dispute_type} />
                    <StatusBadge value={d.status} />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => openTimeline(d)}
                      className="min-h-[38px] rounded-lg border border-slate-300 px-3 font-medium"
                    >
                      History
                    </button>
                    {d.proof_file_id && d.proof_can_view ? (
                      <button
                        type="button"
                        onClick={() => setViewerFileId(d.proof_file_id)}
                        className="min-h-[38px] rounded-lg border border-slate-300 px-3 font-medium"
                      >
                        View Proof
                      </button>
                    ) : null}
                    {isAdmin && d.status === "open" ? (
                      <button
                        type="button"
                        onClick={() => resolveDispute(d.id, "deducted_from_merchant")}
                        className="min-h-[38px] rounded-lg border border-sky-300 bg-sky-50 px-3 font-semibold text-sky-900"
                      >
                        Mark Deducted
                      </button>
                    ) : null}
                    {isAdmin &&
                    (d.status === "open" || d.status === "deducted_from_merchant") ? (
                      <>
                        <button
                          type="button"
                          onClick={() => resolveDispute(d.id, "won_reversed")}
                          className="min-h-[38px] flex-1 rounded-lg bg-emerald-600 px-3 font-semibold text-white"
                        >
                          Won / Reversed
                        </button>
                        <button
                          type="button"
                          onClick={() => resolveDispute(d.id, "closed")}
                          className="min-h-[38px] rounded-lg border border-slate-300 px-3 font-medium text-slate-700"
                        >
                          Close
                        </button>
                        <button
                          type="button"
                          onClick={() => manageDisputeLifecycle(d.id, "reverse_and_remove")}
                          className="min-h-[38px] rounded-lg border border-rose-200 bg-rose-50 px-3 font-semibold text-rose-700"
                        >
                          Reverse &amp; Delete
                        </button>
                      </>
                    ) : null}
                    {isAdmin && (d.status === "won_reversed" || d.status === "closed") ? (
                      !d.archived_at ? (
                        <button
                          type="button"
                          onClick={() => manageDisputeLifecycle(d.id, "archive")}
                          className="min-h-[38px] rounded-lg border border-rose-200 bg-rose-50 px-3 font-semibold text-rose-700"
                        >
                          Remove
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => manageDisputeLifecycle(d.id, "recover")}
                          className="min-h-[38px] rounded-lg border border-teal-300 bg-teal-50 px-3 font-semibold text-teal-800"
                        >
                          Recover
                        </button>
                      )
                    ) : null}
                  </div>
                </div>
                );
              })}
            </div>
          </>
        )}
      </section>

      {/* Chargeback Risk Ratio (%) Table */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-rose-600" />
              <h2 className="text-sm font-bold text-slate-900">
                Chargeback Risk Ratio (%) by Merchant & Trader
              </h2>
            </div>
            <p className="mt-1 text-[11px] text-slate-600">
              Formula: Distinct originally cleared, non-void transactions with a non-reversed Chargeback &divide; All originally cleared, non-void transactions in the same original-date cohort &times; 100. Customer Refunds excluded; each UTR counted once. Displays &ldquo;&mdash;&rdquo; when denominator is 0.
            </p>
          </div>
          <div className="flex gap-2">
            <input
              type="date"
              aria-label="Cohort From"
              value={cohortFrom}
              onChange={(e) => setCohortFrom(e.target.value)}
              className="min-h-[38px] rounded-lg border border-slate-300 px-2.5 text-xs"
            />
            <input
              type="date"
              aria-label="Cohort To"
              value={cohortTo}
              onChange={(e) => setCohortTo(e.target.value)}
              className="min-h-[38px] rounded-lg border border-slate-300 px-2.5 text-xs"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
              <tr>
                <th className="px-4 py-2.5">Entity</th>
                <th className="px-3 py-2.5">Role</th>
                <th className="px-3 py-2.5">Currency</th>
                <th className="px-3 py-2.5 text-right">Chargebacks (Num)</th>
                <th className="px-3 py-2.5 text-right">Originally Cleared (Denom)</th>
                <th className="px-4 py-2.5 text-right">Chargeback Ratio %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.risk_ratios.map((r) => (
                <tr key={r.entity_id}>
                  <td className="px-4 py-2.5 font-semibold text-slate-900">{r.entity_name}</td>
                  <td className="px-3 py-2.5 uppercase text-[11px] text-slate-600">{r.role}</td>
                  <td className="px-3 py-2.5">{r.currency_code}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{r.chargeback_count}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{r.eligible_count}</td>
                  <td className="px-4 py-2.5 text-right font-bold tabular-nums">
                    {r.ratio_pct === null ? "—" : `${r.ratio_pct}%`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Log Dispute Modal */}
      {createOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-2xl max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-base font-bold text-slate-900">
                Log Chargeback or Customer Refund
              </h2>
              <button type="button" onClick={() => setCreateOpen(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>

            {formError ? (
              <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800">
                {formError}
              </div>
            ) : null}

            <form onSubmit={submitDispute} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Find Original Cleared UTR
                </label>
                <input
                  type="text"
                  value={utrQuery}
                  onChange={(e) => setUtrQuery(e.target.value)}
                  placeholder="Type UTR or merchant to filter cleared transactions..."
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-xs"
                />
                <select
                  required
                  value={selectedTxId}
                  onChange={(e) => {
                    setSelectedTxId(e.target.value);
                    const found = clearedOptions.find((x) => x.id === e.target.value);
                    if (found) setAmount(found.gross_amount);
                  }}
                  className="mt-2 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-xs"
                >
                  {clearedOptions.length === 0 ? (
                    <option value="">No eligible cleared transactions found</option>
                  ) : null}
                  {clearedOptions.map((tx) => (
                    <option key={tx.id} value={tx.id}>
                      {tx.utr} · {tx.gross_amount} {tx.currency_code} · {tx.merchant_name} ({tx.business_date})
                    </option>
                  ))}
                </select>
              </div>

              {selectedTx ? (
                <div className="rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-600 tabular-nums">
                  {selectedTx.merchant_name} · {selectedTx.trader_name} · {selectedTx.account_name} · Max principal{" "}
                  {selectedTx.gross_amount} {selectedTx.currency_code}
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Type</label>
                  <select
                    value={disputeType}
                    onChange={(e) =>
                      setDisputeType(e.target.value as "chargeback" | "customer_refund")
                    }
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-xs"
                  >
                    <option value="chargeback">Chargeback (Zeroes profit)</option>
                    <option value="customer_refund">Customer Refund (Retains profit)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Principal ({selectedTx?.currency_code || "—"})
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder={selectedTx?.gross_amount || "1000"}
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Penalty Fee
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={penaltyFee}
                    onChange={(e) => setPenaltyFee(e.target.value)}
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Response Deadline
                  </label>
                  <input
                    type="date"
                    value={deadline}
                    onChange={(e) => setDeadline(e.target.value)}
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-xs"
                  />
                </div>
                <div>
                  <span className="block text-xs font-semibold text-slate-700">
                    Proof / Screenshot (Private)
                  </span>
                  <label className="mt-1 flex min-h-[42px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 text-xs font-medium text-slate-700">
                    <FileUp className="h-4 w-4 text-teal-700 shrink-0" />
                    <span className="truncate">
                      {uploadingProof ? "Uploading..." : proofLabel || "Attach Proof"}
                    </span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,application/pdf"
                      onChange={(e) => handleProofSelect(e.target.files?.[0] ?? null)}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">Notes</label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 p-2.5 text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="min-h-[44px] rounded-xl border border-slate-300 px-4 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || uploadingProof || !selectedTxId}
                  className="min-h-[44px] rounded-xl bg-rose-600 px-5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                >
                  {submitting ? "Posting..." : "Post Dispute"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      <DocumentViewerModal
        fileId={viewerFileId}
        title="Private Dispute Evidence"
        onClose={() => setViewerFileId(null)}
      />

      {/* Dispute Timeline Modal */}
      {timelineDispute ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Dispute Resolution History"
        >
          <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-2xl max-h-[85vh] overflow-y-auto space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Dispute Timeline — {timelineDispute.original_utr}
                </h3>
                <p className="text-xs text-slate-500">
                  {timelineDispute.merchant_name} · {timelineDispute.currency_code}
                </p>
              </div>
              <button type="button" onClick={() => setTimelineDispute(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            {timelineLoading ? (
              <LoadingPanel label="Loading dispute events..." />
            ) : timelineEvents.length === 0 ? (
              <EmptyState title="No Events" description="No resolution events logged yet." />
            ) : (
              <div className="divide-y divide-slate-100">
                {timelineEvents.map((ev) => (
                  <div key={ev.id} className="py-3 text-xs space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                        <span>{ev.from_status ?? "Initial"}</span>
                        <span>&rarr;</span>
                        <StatusBadge value={ev.to_status} />
                      </div>
                      <span className="text-[11px] text-slate-500 tabular-nums">
                        {formatDisplayDateTime(ev.created_at)}
                      </span>
                    </div>
                    <p className="text-slate-600">Actor: {ev.actor_label}</p>
                    {ev.note ? (
                      <p className="rounded bg-slate-50 p-2 text-slate-700">{ev.note}</p>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
