"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Archive,
  ArrowUpRight,
  Banknote,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  FilePlus2,
  Layers,
  RotateCcw,
  ShieldAlert,
  Trash2,
  TrendingDown,
  TrendingUp,
  X,
  XCircle,
} from "lucide-react";
import Decimal from "decimal.js";
import { adminFetch } from "@/lib/client/admin-approval";
import { readFastCache, writeFastCache } from "@/lib/client/fast-cache";
import { formatMoney, formatFxRate } from "@/lib/domain/decimal";
import { formatDisplayDateTime, localDateTimeInputValue } from "@/lib/domain/time";
import { formatWhatsAppSettlementSummary } from "@/lib/domain/whatsapp";
import type { AccountView } from "@/lib/types";
import {
  CurrencyAllocationBento,
  CurrencyAnalyticsChart,
  InteractiveSpreadSimulatorBento,
  KpiSparkline,
} from "@/components/FintechCharts";
import { DashboardSkeleton } from "@/components/Skeletons";
import { EmptyState, ErrorBanner, LoadingPanel } from "@/components/StateViews";
import { StatusBadge } from "@/components/StatusBadge";

interface CurrencyTotal {
  currency_code: string;
  decimal_scale: number;
  amount: string;
}

interface CurrencyCard {
  currency_code: string;
  currency_name: string;
  decimal_scale: number;
  has_rate: boolean;
  active_fx_rate: string | null;
  fx_source_date: string | null;
  fx_is_fallback: boolean;
  missing_today_fx: boolean;
  local_gross: string;
  usdt_gross: string;
  merchant_payable_period: string;
  trader_cost_period: string;
  local_net_profit: string;
  usdt_net_profit: string;
}

interface MerchantSettlementRow {
  entity_id: string;
  entity_name: string;
  currency_code: string;
  decimal_scale: number;
  rolling_reserve_pct: string;
  period_gross: string;
  period_commission: string;
  period_chargebacks_penalties: string;
  period_paid_out: string;
  indicative_reserve_period: string;
  live_net_pending_payable: string;
}

interface TraderSettlementRow {
  entity_id: string;
  entity_name: string;
  currency_code: string;
  decimal_scale: number;
  period_gross: string;
  period_trader_cost: string;
  period_paid_out: string;
  live_net_pending_payable: string;
}

interface DashboardPayoutRow {
  id: string;
  recipient_role: "merchant" | "trader";
  entity_name: string;
  currency_code: string;
  decimal_scale: number;
  account_name: string;
  amount: string;
  reference: string;
  paid_at: string;
  business_date: string;
  notes: string;
  is_reversed?: boolean;
  reversal_reason?: string;
  archived_at?: string | null;
}

interface DashboardPayload {
  business_today: string;
  business_timezone?: string;
  period: { date_from: string | null; date_to: string | null };
  kpis: {
    gross_by_currency: CurrencyTotal[];
    total_gross_usdt: string;
    total_net_profit_usdt: string;
    pending_payable_by_currency: CurrencyTotal[];
    total_pending_payable_usdt: string;
    chargeback_loss_by_currency: CurrencyTotal[];
    total_chargeback_loss_usdt: string;
  };
  currency_cards: CurrencyCard[];
  merchant_settlements: MerchantSettlementRow[];
  trader_settlements: TraderSettlementRow[];
  alerts: {
    missing_today_fx: Array<{ currency_code: string; today: string }>;
    low_balance_accounts: Array<{
      id: string;
      name: string;
      currency_code: string;
      live_balance: string;
      low_balance_threshold: string;
    }>;
    shortfall_accounts: Array<{
      id: string;
      name: string;
      currency_code: string;
      live_balance: string;
    }>;
    stuck_pending_24h: Array<{
      id: string;
      utr: string;
      currency_code: string;
      gross_amount: string;
      merchant_name: string;
      created_at: string;
    }>;
  };
  latest_transactions: Array<{
    id: string;
    occurred_at: string;
    business_date: string;
    utr: string;
    currency_code: string;
    gross_amount: string;
    net_merchant_settlement: string;
    usdt_net_profit: string;
    merchant_name: string;
    trader_name: string;
    account_name: string;
    status: string;
    reconciliation_tag: string;
    fx_is_fallback: boolean;
  }>;
  accounts: AccountView[];
}

interface DrilldownData {
  entity: { id: string; name: string; role: string; currency_code: string };
  transactions: Array<{
    id: string;
    business_date: string;
    utr: string;
    currency_code: string;
    gross_amount: string;
    merchant_fee: string;
    trader_cost: string;
    net_merchant_settlement: string;
    usdt_net_profit: string;
    status: string;
  }>;
  payouts: Array<{
    id: string;
    business_date: string;
    paid_at: string;
    amount: string;
    currency_code: string;
    account_name: string;
    reference: string;
  }>;
  disputes: Array<{
    id: string;
    dispute_type: string;
    original_utr: string;
    amount: string;
    penalty_fee: string;
    total_deduction: string;
    status: string;
  }>;
}

export function DashboardClient({
  initialData = null,
}: {
  initialData?: DashboardPayload | null;
}) {
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [data, setData] = useState<DashboardPayload | null>(initialData);
  const [loading, setLoading] = useState(!initialData);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [ledgerTab, setLedgerTab] = useState<"merchant" | "trader">("merchant");

  // Payout modal state
  const [payoutOpen, setPayoutOpen] = useState(false);
  const [payoutRole, setPayoutRole] = useState<"merchant" | "trader">("merchant");
  const [payoutEntityId, setPayoutEntityId] = useState("");
  const [payoutAccountId, setPayoutAccountId] = useState("");
  const [payoutAmount, setPayoutAmount] = useState("");
  const [payoutRef, setPayoutRef] = useState("");
  const [payoutPaidAt, setPayoutPaidAt] = useState(() => localDateTimeInputValue());
  const [payoutNotes, setPayoutNotes] = useState("");
  const [payoutError, setPayoutError] = useState<string | null>(null);
  const [payoutBusy, setPayoutBusy] = useState(false);
  const [payoutIdempKey, setPayoutIdempKey] = useState(() => crypto.randomUUID());

  // Drilldown modal state
  const [drilldown, setDrilldown] = useState<DrilldownData | null>(null);
  const [drillLoading, setDrillLoading] = useState(false);

  // Payout History state
  const [payoutRows, setPayoutRows] = useState<DashboardPayoutRow[]>([]);
  const [payoutTotal, setPayoutTotal] = useState(0);
  const [payoutPage, setPayoutPage] = useState(1);
  const [payoutSearch, setPayoutSearch] = useState("");
  const [showRemovedPayouts, setShowRemovedPayouts] = useState(false);
  const [payoutActionBusyId, setPayoutActionBusyId] = useState<string | null>(null);

  // AI Anomaly Feed state
  const [anomalies, setAnomalies] = useState<
    Array<{
      txId: string;
      utr: string;
      currency_code: string;
      gross_amount: string;
      merchant_name: string;
      severity: "high" | "medium";
      riskScore: number;
      reasons: string[];
    }>
  >([]);
  const [anomalyScanned, setAnomalyScanned] = useState(0);

  // Bulk Settlement & Maker-Checker Approval Workflow state
  const [selectedBulk, setSelectedBulk] = useState<Record<string, boolean>>({});
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkAccounts, setBulkAccounts] = useState<Record<string, string>>({});
  const [bulkAmounts, setBulkAmounts] = useState<Record<string, string>>({});
  const [bulkRefs, setBulkRefs] = useState<Record<string, string>>({});
  const [bulkNotes, setBulkNotes] = useState("Bulk settlement batch");
  const [bulkAutoApprove, setBulkAutoApprove] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [payoutRequests, setPayoutRequests] = useState<
    Array<{
      id: string;
      batch_id: string | null;
      recipient_role: "merchant" | "trader";
      entity_id: string;
      entity_name: string;
      currency_code: string;
      decimal_scale: number;
      account_id: string;
      account_name: string;
      amount: string;
      reference: string;
      paid_at: string;
      notes: string;
      status: "pending_approval" | "approved" | "rejected" | "cancelled";
      requested_by_email: string;
      approved_by_email: string | null;
      rejected_reason: string | null;
      archived_at: string | null;
      created_at: string;
    }>
  >([]);
  const [showArchivedReqs, setShowArchivedReqs] = useState(false);
  const [reqBusyId, setReqBusyId] = useState<string | null>(null);
  const [reqMsg, setReqMsg] = useState<string | null>(null);

  const loadEnterpriseFeeds = useCallback(async () => {
    try {
      const [anomRes, reqRes] = await Promise.all([
        fetch("/api/admin/anomalies", { cache: "no-store" }),
        fetch(`/api/settlements${showArchivedReqs ? "?includeArchived=1" : ""}`, {
          cache: "no-store",
        }),
      ]);
      if (anomRes.ok) {
        const aj = (await anomRes.json()) as {
          alerts?: typeof anomalies;
          totalScanned?: number;
        };
        setAnomalies(aj.alerts ?? []);
        setAnomalyScanned(aj.totalScanned ?? 0);
      }
      if (reqRes.ok) {
        const rj = (await reqRes.json()) as { requests?: typeof payoutRequests };
        setPayoutRequests(rj.requests ?? []);
      }
    } catch {
      // Non-blocking enterprise feeds
    }
  }, [showArchivedReqs]);

  const loadPayoutHistory = useCallback(async () => {
    try {
      const qs = new URLSearchParams({ page: String(payoutPage), pageSize: "10" });
      if (payoutSearch.trim()) qs.set("q", payoutSearch.trim());
      if (dateFrom) qs.set("dateFrom", dateFrom);
      if (dateTo) qs.set("dateTo", dateTo);
      if (showRemovedPayouts) qs.set("includeArchived", "1");
      const res = await fetch(`/api/payouts?${qs.toString()}`, { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as {
        rows?: DashboardPayoutRow[];
        total_count?: number;
      };
      setPayoutRows(json.rows ?? []);
      setPayoutTotal(json.total_count ?? 0);
    } catch {
      // Ignore transient payout fetch error
    }
  }, [payoutPage, payoutSearch, dateFrom, dateTo, showRemovedPayouts]);

  const skipInitialDashboardFetchRef = useRef(Boolean(initialData));

  const loadDashboard = useCallback(async () => {
    setError(null);
    const cacheKey = `dashboard:${dateFrom}:${dateTo}`;
    const cached = readFastCache<DashboardPayload>(cacheKey);
    if (cached && !latestDataRef.current) {
      setData(cached);
      setLoading(false);
    }
    try {
      const qs = new URLSearchParams();
      if (dateFrom) qs.set("dateFrom", dateFrom);
      if (dateTo) qs.set("dateTo", dateTo);
      const res = await fetch(`/api/dashboard?${qs.toString()}`, { cache: "no-store" });
      const json = (await res.json()) as DashboardPayload & { error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to load dashboard");
      setData(json);
      writeFastCache(cacheKey, json);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load dashboard");
    } finally {
      setLoading(false);
    }
  }, [dateFrom, dateTo]);

  useEffect(() => {
    if (initialData) {
      writeFastCache("dashboard::", initialData);
    }
  }, [initialData]);

  useEffect(() => {
    if (skipInitialDashboardFetchRef.current && !dateFrom && !dateTo) {
      skipInitialDashboardFetchRef.current = false;
      return;
    }
    void loadDashboard();
  }, [loadDashboard, dateFrom, dateTo]);

  useEffect(() => {
    void loadPayoutHistory();
  }, [loadPayoutHistory]);

  useEffect(() => {
    void loadEnterpriseFeeds();
  }, [loadEnterpriseFeeds]);

  useEffect(() => {
    const handler = () => {
      void loadDashboard();
      void loadPayoutHistory();
      void loadEnterpriseFeeds();
    };
    window.addEventListener("portal:realtime-sync", handler);
    return () => window.removeEventListener("portal:realtime-sync", handler);
  }, [loadDashboard, loadPayoutHistory, loadEnterpriseFeeds]);

  const selectedBulkRef = useRef(selectedBulk);
  selectedBulkRef.current = selectedBulk;
  const latestDataRef = useRef<DashboardPayload | null>(null);
  latestDataRef.current = data;
  const initialDeepLinkAppliedRef = useRef(false);

  const openBulkModal = useCallback((payload: DashboardPayload) => {
    const curSelected = selectedBulkRef.current;
    const keys = Object.keys(curSelected).filter((k) => curSelected[k]);
    const targetKeys =
      keys.length > 0
        ? keys
        : payload.merchant_settlements
            .filter((m) => Number(m.live_net_pending_payable) > 0)
            .map((m) => `merchant:${m.entity_id}`);
    const nextSel: Record<string, boolean> = {};
    const nextAcc: Record<string, string> = {};
    const nextAmt: Record<string, string> = {};
    const nextRef: Record<string, string> = {};
    let idx = 1;
    for (const k of targetKeys) {
      const [rolePart, entId] = k.split(":");
      const ent =
        rolePart === "merchant"
          ? payload.merchant_settlements.find((m) => m.entity_id === entId)
          : payload.trader_settlements.find((t) => t.entity_id === entId);
      if (!ent) continue;
      nextSel[k] = true;
      const compat = payload.accounts.find(
        (a) => a.is_active && a.currency_code === ent.currency_code
      );
      nextAcc[k] = compat?.id ?? "";
      nextAmt[k] =
        Number(ent.live_net_pending_payable) > 0
          ? ent.live_net_pending_payable
          : "";
      nextRef[k] = `BULK-${payload.business_today.replaceAll("-", "")}-${idx++}`;
    }
    setSelectedBulk(nextSel);
    setBulkAccounts(nextAcc);
    setBulkAmounts(nextAmt);
    setBulkRefs(nextRef);
    setBulkError(null);
    setBulkAutoApprove(false);
    setBulkOpen(true);
  }, []);

  const applyDashboardDeepLink = useCallback(
    (payload: DashboardPayload, searchStr: string, hashStr: string) => {
      const sp = new URLSearchParams(searchStr);
      const act = sp.get("action");
      if (act === "payout") {
        setPayoutRole("merchant");
        const first = payload.merchant_settlements[0];
        setPayoutEntityId(first?.entity_id ?? "");
        const compatBank = payload.accounts.find(
          (a) => a.currency_code === first?.currency_code && a.is_active
        );
        setPayoutAccountId(compatBank?.id ?? "");
        setPayoutAmount("");
        setPayoutRef("");
        setPayoutPaidAt(localDateTimeInputValue());
        setPayoutNotes("");
        setPayoutError(null);
        setPayoutIdempKey(crypto.randomUUID());
        setPayoutOpen(true);
      } else if (act === "bulk") {
        openBulkModal(payload);
      }
      if (hashStr) {
        requestAnimationFrame(() => {
          document.getElementById(hashStr.replace(/^#/, ""))?.scrollIntoView({ behavior: "smooth" });
        });
      }
    },
    [openBulkModal]
  );

  // Sync initial deep-link once when data arrives
  useEffect(() => {
    if (!data || initialDeepLinkAppliedRef.current || typeof window === "undefined") return;
    initialDeepLinkAppliedRef.current = true;
    applyDashboardDeepLink(data, window.location.search, window.location.hash);
  }, [data, applyDashboardDeepLink]);

  // Listen for subsequent Dynamic Island deep-links while on /dashboard
  useEffect(() => {
    const onDeepLink = (ev: Event) => {
      const detail = (ev as CustomEvent<{ pathname?: string; search?: string; hash?: string }>).detail;
      const curData = latestDataRef.current;
      if (detail?.pathname === "/dashboard" && curData) {
        applyDashboardDeepLink(curData, detail.search ?? "", detail.hash ?? "");
      }
    };
    window.addEventListener("portal:deep-link", onDeepLink);
    return () => window.removeEventListener("portal:deep-link", onDeepLink);
  }, [applyDashboardDeepLink]);

  const periodLabel = useMemo(() => {
    if (!dateFrom && !dateTo) return "All Time Activity · Live Outstanding Balances";
    return `${dateFrom || "Start"} to ${dateTo || "Today"} · Live Outstanding Balances`;
  }, [dateFrom, dateTo]);

  const openPayoutModal = (
    role: "merchant" | "trader",
    entityId?: string
  ) => {
    setPayoutRole(role);
    const list =
      role === "merchant"
        ? data?.merchant_settlements ?? []
        : data?.trader_settlements ?? [];
    const chosen = list.find((e) => e.entity_id === entityId) ?? list[0];
    setPayoutEntityId(chosen?.entity_id ?? "");
    const compatBank = (data?.accounts ?? []).find(
      (a) => a.currency_code === chosen?.currency_code && a.is_active
    );
    setPayoutAccountId(compatBank?.id ?? "");
    setPayoutAmount("");
    setPayoutRef("");
    setPayoutPaidAt(localDateTimeInputValue());
    setPayoutNotes("");
    setPayoutError(null);
    setPayoutIdempKey(crypto.randomUUID());
    setPayoutOpen(true);
  };

  const selectedPayoutEntity = useMemo(() => {
    if (!data) return null;
    if (payoutRole === "merchant") {
      return data.merchant_settlements.find((m) => m.entity_id === payoutEntityId) ?? null;
    }
    return data.trader_settlements.find((t) => t.entity_id === payoutEntityId) ?? null;
  }, [data, payoutRole, payoutEntityId]);

  const compatiblePayoutAccounts = useMemo(() => {
    if (!data || !selectedPayoutEntity) return [];
    return data.accounts.filter(
      (a) => a.is_active && a.currency_code === selectedPayoutEntity.currency_code
    );
  }, [data, selectedPayoutEntity]);

  const selectedPayoutAccount = useMemo(
    () => compatiblePayoutAccounts.find((a) => a.id === payoutAccountId) ?? null,
    [compatiblePayoutAccounts, payoutAccountId]
  );

  const payoutPreview = useMemo(() => {
    if (!selectedPayoutEntity || !selectedPayoutAccount || !payoutAmount.trim()) return null;
    try {
      const amt = new Decimal(payoutAmount.trim());
      if (amt.lte(0)) return null;
      const curPayable = new Decimal(selectedPayoutEntity.live_net_pending_payable);
      const curBank = new Decimal(selectedPayoutAccount.live_balance);
      return {
        remainingPayable: curPayable.minus(amt).toFixed(selectedPayoutEntity.decimal_scale),
        remainingBank: curBank.minus(amt).toFixed(selectedPayoutEntity.decimal_scale),
        overPayable: amt.gt(curPayable),
        overBank: amt.gt(curBank),
      };
    } catch {
      return null;
    }
  }, [selectedPayoutEntity, selectedPayoutAccount, payoutAmount]);

  const submitPayout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPayoutEntity) return;
    setPayoutBusy(true);
    setPayoutError(null);
    try {
      const res = await adminFetch("/api/payouts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recipientRole: payoutRole,
          entityId: selectedPayoutEntity.entity_id,
          currencyCode: selectedPayoutEntity.currency_code,
          accountId: payoutAccountId,
          amount: payoutAmount.trim(),
          reference: payoutRef.trim(),
          paidAt: payoutPaidAt,
          notes: payoutNotes,
          idempotencyKey: payoutIdempKey,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Payout failed");
      setPayoutOpen(false);
      await Promise.all([loadDashboard(), loadPayoutHistory()]);
    } catch (err) {
      setPayoutError(err instanceof Error ? err.message : "Failed to record payout");
    } finally {
      setPayoutBusy(false);
    }
  };

  const handleCopyWhatsApp = async (
    role: "merchant" | "trader",
    row: MerchantSettlementRow | TraderSettlementRow
  ) => {
    const text = formatWhatsAppSettlementSummary({
      partyName: row.entity_name,
      role,
      periodLabel: dateFrom || dateTo ? `${dateFrom || "Start"} to ${dateTo || "Today"}` : "All Time",
      currencyCode: row.currency_code,
      decimalScale: row.decimal_scale,
      grossVolume: row.period_gross,
      commissionDeducted:
        role === "merchant"
          ? (row as MerchantSettlementRow).period_commission
          : (row as TraderSettlementRow).period_trader_cost,
      chargebacksAndPenalties:
        role === "merchant"
          ? (row as MerchantSettlementRow).period_chargebacks_penalties
          : "0",
      paidOut: row.period_paid_out,
      netPendingPayable: row.live_net_pending_payable,
    });
    await navigator.clipboard.writeText(text);
    setCopiedKey(`${role}:${row.entity_id}`);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const openDrilldown = async (entityId: string) => {
    setDrillLoading(true);
    setDrilldown(null);
    try {
      const qs = new URLSearchParams({ entityId });
      if (dateFrom) qs.set("dateFrom", dateFrom);
      if (dateTo) qs.set("dateTo", dateTo);
      const res = await fetch(`/api/dashboard/drilldown?${qs.toString()}`, {
        cache: "no-store",
      });
      const json = (await res.json()) as DrilldownData & { error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to load drilldown");
      setDrilldown(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Drilldown failed");
    } finally {
      setDrillLoading(false);
    }
  };

  const applyPeriodPreset = (preset: "today" | "7d" | "30d" | "ytd" | "all") => {
    const todayStr = data?.business_today;
    if (!todayStr || preset === "all") {
      setDateFrom("");
      setDateTo("");
      return;
    }
    if (preset === "today") {
      setDateFrom(todayStr);
      setDateTo(todayStr);
      return;
    }
    if (preset === "ytd") {
      setDateFrom(`${todayStr.slice(0, 4)}-01-01`);
      setDateTo(todayStr);
      return;
    }
    const base = new Date(`${todayStr}T00:00:00Z`);
    const offsetDays = preset === "7d" ? 6 : 29;
    base.setUTCDate(base.getUTCDate() - offsetDays);
    setDateFrom(base.toISOString().slice(0, 10));
    setDateTo(todayStr);
  };

  if (loading && !data) return <DashboardSkeleton />;
  if (error && !data) return <ErrorBanner message={error} onRetry={loadDashboard} />;
  if (!data) return null;

  const grossUsdtNum = Number(data.kpis.total_gross_usdt) || 0;
  const profitUsdtNum = Number(data.kpis.total_net_profit_usdt) || 0;
  const marginPct = grossUsdtNum > 0 ? (profitUsdtNum / grossUsdtNum) * 100 : 0;
  const grossSeries = data.currency_cards.map((c) => Math.max(0, Number(c.usdt_gross) || 0));
  const profitSeries = data.currency_cards.map((c) => Number(c.usdt_net_profit) || 0);
  const payableSeries = data.kpis.pending_payable_by_currency.map((c) => Math.max(0, Number(c.amount) || 0));
  const cbSeries = data.kpis.chargeback_loss_by_currency.map((c) => Math.max(0, Number(c.amount) || 0));

  return (
    <div className="space-y-6">
      {/* Executive Header & Period Presets */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[#6366F1] dark:text-cyan-400">
            Admin Overview · Business Date {data.business_today} ({data.business_timezone || "Asia/Kolkata"})
          </p>
          <h1 className="mt-0.5 text-2xl font-bold tracking-[-0.02em] text-slate-900 dark:text-[#FAFAFA] sm:text-[28px]">
            Settlement Dashboard
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-[#A1A1AA]">{periodLabel}</p>
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <div
            role="group"
            aria-label="Quick period presets"
            className="inline-flex items-center rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#121215] p-0.5"
          >
            {(
              [
                { id: "today", label: "1D" },
                { id: "7d", label: "7D" },
                { id: "30d", label: "30D" },
                { id: "ytd", label: "YTD" },
                { id: "all", label: "ALL" },
              ] as const
            ).map((p) => {
              const isAll = p.id === "all" && !dateFrom && !dateTo;
              const isToday = p.id === "today" && dateFrom === data.business_today && dateTo === data.business_today;
              const active = isAll || isToday;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyPeriodPreset(p.id)}
                  className={`min-h-[34px] rounded-lg px-2.5 text-[11px] font-semibold transition-colors ${
                    active
                      ? "bg-gradient-to-r from-[#6366F1] to-[#06B6D4] text-white"
                      : "text-slate-600 dark:text-[#A1A1AA] hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>

          <div>
            <label htmlFor="dash-from" className="block text-[11px] font-semibold text-slate-600 dark:text-[#A1A1AA]">
              Period From
            </label>
            <input
              id="dash-from"
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="mt-0.5 min-h-[40px] rounded-xl border border-slate-300 dark:border-white/10 bg-white px-2.5 text-xs font-mono"
            />
          </div>
          <div>
            <label htmlFor="dash-to" className="block text-[11px] font-semibold text-slate-600 dark:text-[#A1A1AA]">
              Period To
            </label>
            <input
              id="dash-to"
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="mt-0.5 min-h-[40px] rounded-xl border border-slate-300 dark:border-white/10 bg-white px-2.5 text-xs font-mono"
            />
          </div>
          {(dateFrom || dateTo) ? (
            <button
              type="button"
              onClick={() => {
                setDateFrom("");
                setDateTo("");
              }}
              className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Clear
            </button>
          ) : null}
        </div>
      </div>

      {error ? <ErrorBanner message={error} onRetry={loadDashboard} /> : null}

      {/* Hero Summary Strip + Quick Action Pills */}
      <section
        aria-label="Hero Settlement Summary"
        className="relative overflow-hidden rounded-2xl border border-slate-200 dark:border-white/8 bg-white dark:bg-[#121215] p-5 sm:p-6"
      >
        <div className="relative flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-[11px] font-semibold uppercase tracking-[0.05em] text-slate-500 dark:text-[#A1A1AA]">
                Consolidated Settlement Volume
              </span>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
                  marginPct < 0
                    ? "bg-red-500/12 text-red-600 dark:text-red-400 border border-red-500/25"
                    : "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 border border-emerald-500/25"
                }`}
              >
                {marginPct < 0 ? (
                  <TrendingDown className="h-3 w-3" />
                ) : (
                  <TrendingUp className="h-3 w-3" />
                )}
                {marginPct.toFixed(2)}% Net Spread Margin
              </span>
            </div>
            <div className="mt-2 flex flex-wrap items-baseline gap-3">
              <p className="font-mono text-3xl sm:text-[42px] font-bold tracking-[-0.02em] leading-none text-slate-900 dark:text-[#FAFAFA] tabular-nums">
                {formatMoney(data.kpis.total_gross_usdt, 6, "USDT")}
              </p>
              <span className="text-xs font-medium text-slate-500 dark:text-[#71717A]">
                Net Profit:{" "}
                <strong className="font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
                  {formatMoney(data.kpis.total_net_profit_usdt, 6, "USDT")}
                </strong>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openPayoutModal("merchant")}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-teal-600 px-5 text-xs font-semibold text-white hover:opacity-95"
            >
              <Banknote className="h-4 w-4" />
              Record Payout
            </button>
            <button
              type="button"
              onClick={() => openBulkModal(data)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-slate-900 px-5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              <Layers className="h-4 w-4 text-cyan-300" />
              Bulk Settlement
              {Object.values(selectedBulk).filter(Boolean).length > 0
                ? ` (${Object.values(selectedBulk).filter(Boolean).length})`
                : ""}
            </button>
            <Link
              href="/data-entry"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-slate-300 dark:border-white/12 bg-white dark:bg-[#18181B] px-4 text-xs font-semibold text-slate-700 dark:text-[#FAFAFA] hover:bg-slate-50"
            >
              <FilePlus2 className="h-4 w-4 text-[#6366F1]" />
              New Entry
            </Link>
          </div>
        </div>
      </section>

      {/* Top 4 Micro-KPI Cards with Gradient Sparklines (Mobile swipe carousel -> Desktop 4-col grid) */}
      <section
        aria-label="Key Performance Indicators"
        className="flex w-full max-w-full min-w-0 gap-3 overflow-x-auto snap-x snap-mandatory no-scrollbar pb-1 md:grid md:grid-cols-2 xl:grid-cols-4 md:overflow-visible md:pb-0"
      >
        <div className="min-w-[260px] flex-1 snap-start md:min-w-0 rounded-2xl border border-slate-200 dark:border-white/8 bg-white dark:bg-[#121215] p-4 flex flex-col justify-between gap-2">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-slate-500 dark:text-[#A1A1AA]">
                Total Gross Volume (Period)
              </p>
              <p className="mt-1.5 font-mono text-xl font-bold tracking-[-0.02em] text-slate-900 dark:text-[#FAFAFA] tabular-nums" data-testid="kpi-gross-usdt">
                {formatMoney(data.kpis.total_gross_usdt, 6, "USDT")}
              </p>
            </div>
            <div className="w-20 shrink-0">
              <KpiSparkline values={grossSeries} tone="indigo" idSuffix="gross" />
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {data.kpis.gross_by_currency
              .filter((c) => Number(c.amount) !== 0)
              .map((c) => (
                <span
                  key={c.currency_code}
                  className="rounded-md bg-slate-100 dark:bg-[#18181B] px-2 py-0.5 font-mono text-[11px] font-medium text-slate-700 dark:text-[#A1A1AA] tabular-nums"
                >
                  {formatMoney(c.amount, c.decimal_scale, c.currency_code)}
                </span>
              ))}
          </div>
        </div>

        <div className="min-w-[260px] flex-1 snap-start md:min-w-0 rounded-2xl border border-slate-200 dark:border-white/8 bg-white dark:bg-[#121215] p-4 flex flex-col justify-between gap-2">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-slate-500 dark:text-[#A1A1AA]">
                Total Net Profit (Period · Admin)
              </p>
              <p className="mt-1.5 font-mono text-xl font-bold tracking-[-0.02em] text-emerald-600 dark:text-emerald-400 tabular-nums" data-testid="kpi-profit-usdt">
                {formatMoney(data.kpis.total_net_profit_usdt, 6, "USDT")}
              </p>
            </div>
            <div className="w-20 shrink-0">
              <KpiSparkline values={profitSeries} tone="emerald" idSuffix="profit" />
            </div>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-[#71717A]">
            Cleared transactions less active chargebacks. Matches Profit tab.
          </p>
        </div>

        <div className="min-w-[260px] flex-1 snap-start md:min-w-0 rounded-2xl border border-slate-200 dark:border-white/8 bg-white dark:bg-[#121215] p-4 flex flex-col justify-between gap-2">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-slate-500 dark:text-[#A1A1AA]">
                Total Merchant Pending Payable (Live)
              </p>
              <p className="mt-1.5 font-mono text-xl font-bold tracking-[-0.02em] text-slate-900 dark:text-[#FAFAFA] tabular-nums" data-testid="kpi-payable-usdt">
                {formatMoney(data.kpis.total_pending_payable_usdt, 6, "USDT")}
              </p>
            </div>
            <div className="w-20 shrink-0">
              <KpiSparkline values={payableSeries} tone="cyan" idSuffix="payable" />
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {data.kpis.pending_payable_by_currency
              .filter((c) => Number(c.amount) !== 0)
              .map((c) => (
                <span
                  key={c.currency_code}
                  className="rounded-md bg-slate-100 dark:bg-[#18181B] px-2 py-0.5 font-mono text-[11px] font-medium text-slate-700 dark:text-[#A1A1AA] tabular-nums"
                >
                  {formatMoney(c.amount, c.decimal_scale, c.currency_code)}
                </span>
              ))}
          </div>
        </div>

        <div className="min-w-[260px] flex-1 snap-start md:min-w-0 rounded-2xl border border-slate-200 dark:border-white/8 bg-white dark:bg-[#121215] p-4 flex flex-col justify-between gap-2">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-slate-500 dark:text-[#A1A1AA]">
                Chargeback &amp; Penalty Loss (Period)
              </p>
              <p className="mt-1.5 font-mono text-xl font-bold tracking-[-0.02em] text-red-600 dark:text-red-400 tabular-nums" data-testid="kpi-chargeback-usdt">
                {formatMoney(data.kpis.total_chargeback_loss_usdt, 6, "USDT")}
              </p>
            </div>
            <div className="w-20 shrink-0">
              <KpiSparkline values={cbSeries} tone="coral" idSuffix="cb" />
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {data.kpis.chargeback_loss_by_currency
              .filter((c) => Number(c.amount) !== 0)
              .map((c) => (
                <span
                  key={c.currency_code}
                  className="rounded-md bg-red-500/12 border border-red-500/20 px-2 py-0.5 font-mono text-[11px] font-medium text-red-700 dark:text-red-300 tabular-nums"
                >
                  {formatMoney(c.amount, c.decimal_scale, c.currency_code)}
                </span>
              ))}
          </div>
        </div>
      </section>

      {/* Alerts Bar */}
      {(data.alerts.missing_today_fx.length > 0 ||
        data.alerts.low_balance_accounts.length > 0 ||
        data.alerts.shortfall_accounts.length > 0 ||
        data.alerts.stuck_pending_24h.length > 0) ? (
        <section aria-label="Operational Alerts" className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {data.alerts.missing_today_fx.length > 0 ? (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950">
              <div className="flex items-center gap-2 font-semibold">
                <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
                Missing Today&apos;s Daily FX Rate ({data.business_today})
              </div>
              <p className="mt-1 text-amber-900">
                Missing exact rates for:{" "}
                <span className="font-semibold">
                  {data.alerts.missing_today_fx.map((m) => m.currency_code).join(", ")}
                </span>
                . Transactions will fall back to prior rates (or block if none exist).
              </p>
            </div>
          ) : null}

          {data.alerts.low_balance_accounts.length > 0 || data.alerts.shortfall_accounts.length > 0 ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-950">
              <div className="flex items-center gap-2 font-semibold">
                <AlertTriangle className="h-4 w-4 text-rose-700 shrink-0" />
                Low Bank Balance & Shortfall Alerts
              </div>
              <ul className="mt-1.5 space-y-1">
                {data.alerts.low_balance_accounts.map((acc) => (
                  <li key={acc.id} className="tabular-nums">
                    <span className="font-semibold">{acc.name}</span> ({acc.currency_code}):{" "}
                    {acc.live_balance} (threshold {acc.low_balance_threshold})
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {data.alerts.stuck_pending_24h.length > 0 ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950 md:col-span-2">
              <div className="flex items-center gap-2 font-semibold">
                <Clock className="h-4 w-4 text-amber-700 shrink-0" />
                Transactions Stuck in Pending &gt; 24 Hours ({data.alerts.stuck_pending_24h.length})
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                {data.alerts.stuck_pending_24h.map((tx) => (
                  <span
                    key={tx.id}
                    className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 font-medium tabular-nums"
                  >
                    {tx.utr} · {tx.merchant_name} · {tx.gross_amount} {tx.currency_code}
                  </span>
                ))}
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Real-Time Multi-Currency Volume & Net Profit SVG Analytics Chart */}
      <CurrencyAnalyticsChart items={data.currency_cards} />

      {/* Bento 2-Column Interactive Modules: Settlement Spread Simulator + Currency Mix Allocation */}
      <section aria-label="Bento Treasury Modules" className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <InteractiveSpreadSimulatorBento currencies={data.currency_cards} />
        <CurrencyAllocationBento items={data.currency_cards} />
      </section>

      {/* AI Risk & Suspicious Transaction Monitor */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-800">
            <ShieldAlert className="h-4 w-4 text-amber-600" />
            AI Anomaly &amp; Suspicious Transaction Monitor
          </h2>
          <span className="text-[11px] text-slate-500 tabular-nums">
            Scanned {anomalyScanned} cleared transactions ·{" "}
            <strong className={anomalies.length > 0 ? "text-amber-700" : "text-emerald-700"}>
              {anomalies.length} flagged
            </strong>
          </span>
        </div>
        {anomalies.length === 0 ? (
          <p className="text-xs text-slate-500">
            No statistical outliers, negative-spread deposits, fallback FX exposures, or velocity bursts detected.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
            {anomalies.slice(0, 6).map((a) => (
              <div
                key={a.txId}
                className={`rounded-lg border p-3 text-xs ${
                  a.severity === "high"
                    ? "border-rose-200 bg-rose-50/70"
                    : "border-amber-200 bg-amber-50/70"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-bold text-slate-900">
                    UTR {a.utr} · {a.gross_amount} {a.currency_code} · {a.merchant_name}
                  </span>
                  <span
                    className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                      a.severity === "high"
                        ? "bg-rose-700 text-white"
                        : "bg-amber-600 text-white"
                    }`}
                  >
                    {a.severity} risk ({a.riskScore})
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-slate-700">{a.reasons.join(" · ")}</p>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Currency-Wise Summary Cards */}
      <section aria-label="Currency Summary Cards">
        <h2 className="text-sm font-bold text-slate-900 mb-3">
          Currency-Wise Summary (Never Summed Across Distinct Local Units)
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {data.currency_cards.map((card) => (
            <div
              key={card.currency_code}
              className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
            >
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                <div>
                  <span className="text-sm font-bold text-slate-900">{card.currency_code}</span>
                  <span className="ml-2 text-xs text-slate-500">{card.currency_name}</span>
                </div>
                {card.missing_today_fx ? (
                  card.fx_is_fallback ? (
                    <StatusBadge
                      value="fallback"
                      label={`Fallback ${card.fx_source_date}`}
                    />
                  ) : (
                    <StatusBadge value="chargeback" label="No FX Rate" />
                  )
                ) : (
                  <StatusBadge value="active" label="FX Active" />
                )}
              </div>

              <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                <div>
                  <dt className="text-slate-500">Active FX (1 USDT)</dt>
                  <dd className="font-semibold text-slate-900 tabular-nums">
                    {card.active_fx_rate
                      ? `${formatFxRate(card.active_fx_rate)} ${card.currency_code}`
                      : "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Local Gross</dt>
                  <dd className="font-semibold text-slate-900 tabular-nums">
                    {formatMoney(card.local_gross, card.decimal_scale, card.currency_code)}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Merchant Payable (Period)</dt>
                  <dd className="font-medium text-slate-800 tabular-nums">
                    {formatMoney(card.merchant_payable_period, card.decimal_scale)}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Trader Cost (Period)</dt>
                  <dd className="font-medium text-slate-800 tabular-nums">
                    {formatMoney(card.trader_cost_period, card.decimal_scale)}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Local Net Profit</dt>
                  <dd className="font-bold text-teal-700 tabular-nums">
                    {formatMoney(card.local_net_profit, card.decimal_scale, card.currency_code)}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">USDT Net Profit</dt>
                  <dd className="font-bold text-teal-700 tabular-nums">
                    {formatMoney(card.usdt_net_profit, 6, "USDT")}
                  </dd>
                </div>
              </dl>
            </div>
          ))}
        </div>
      </section>

      {/* Merchant & Trader Settlement Ledgers */}
      <section id="settlement-tables" className="rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setLedgerTab("merchant")}
              className={`min-h-[40px] rounded-lg px-3.5 text-xs font-semibold transition-colors ${
                ledgerTab === "merchant"
                  ? "bg-slate-900 text-white"
                  : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
            >
              Merchant Settlements ({data.merchant_settlements.length})
            </button>
            <button
              type="button"
              onClick={() => setLedgerTab("trader")}
              className={`min-h-[40px] rounded-lg px-3.5 text-xs font-semibold transition-colors ${
                ledgerTab === "trader"
                  ? "bg-slate-900 text-white"
                  : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
            >
              Trader Settlements ({data.trader_settlements.length})
            </button>
          </div>
          <p className="text-[11px] text-slate-500">
            Net Pending Payable reflects all live ledger balances; period columns reflect filter range.
          </p>
        </div>

        {ledgerTab === "merchant" ? (
          data.merchant_settlements.length === 0 ? (
            <div className="p-4">
              <EmptyState
                title="No Merchants Configured"
                description="Add merchants in the Bank tab under Entities & Rate Master."
              />
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="w-8 px-3 py-3">Sel</th>
                      <th className="px-4 py-3">Merchant</th>
                      <th className="px-3 py-3">Ccy</th>
                      <th className="px-3 py-3 text-right">Gross</th>
                      <th className="px-3 py-3 text-right">Commission</th>
                      <th className="px-3 py-3 text-right">Chargebacks</th>
                      <th className="px-3 py-3 text-right">Paid Out</th>
                      <th className="px-3 py-3 text-right">Indicative Reserve</th>
                      <th className="px-3 py-3 text-right">Net Pending Payable</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.merchant_settlements.map((m) => {
                      const isNeg = Number(m.live_net_pending_payable) < 0;
                      const copied = copiedKey === `merchant:${m.entity_id}`;
                      const selKey = `merchant:${m.entity_id}`;
                      return (
                        <tr key={m.entity_id} className="hover:bg-slate-50/80">
                          <td className="px-3 py-3">
                            <input
                              type="checkbox"
                              aria-label={`Select merchant ${m.entity_name} for bulk settlement`}
                              checked={Boolean(selectedBulk[selKey])}
                              onChange={(e) =>
                                setSelectedBulk((prev) => ({ ...prev, [selKey]: e.target.checked }))
                              }
                            />
                          </td>
                          <td className="px-4 py-3 font-semibold text-slate-900">
                            {m.entity_name}
                          </td>
                          <td className="px-3 py-3 font-medium text-slate-600">{m.currency_code}</td>
                          <td className="px-3 py-3 text-right tabular-nums">
                            {formatMoney(m.period_gross, m.decimal_scale)}
                          </td>
                          <td className="px-3 py-3 text-right tabular-nums">
                            {formatMoney(m.period_commission, m.decimal_scale)}
                          </td>
                          <td className="px-3 py-3 text-right text-rose-700 tabular-nums">
                            {formatMoney(m.period_chargebacks_penalties, m.decimal_scale)}
                          </td>
                          <td className="px-3 py-3 text-right tabular-nums">
                            {formatMoney(m.period_paid_out, m.decimal_scale)}
                          </td>
                          <td className="px-3 py-3 text-right text-slate-500 tabular-nums">
                            {Number(m.rolling_reserve_pct) > 0
                              ? `${formatMoney(m.indicative_reserve_period, m.decimal_scale)} (${m.rolling_reserve_pct}%)`
                              : "—"}
                          </td>
                          <td className="px-3 py-3 text-right font-bold tabular-nums">
                            <span className={isNeg ? "text-rose-700" : "text-slate-900"}>
                              {formatMoney(m.live_net_pending_payable, m.decimal_scale, m.currency_code)}
                            </span>
                            {isNeg ? (
                              <span className="ml-1.5">
                                <StatusBadge value="recoverable" />
                              </span>
                            ) : null}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openDrilldown(m.entity_id)}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                              >
                                <Eye className="h-3.5 w-3.5" />
                                Drill
                              </button>
                              <button
                                type="button"
                                onClick={() => openPayoutModal("merchant", m.entity_id)}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-teal-600 px-2.5 text-[11px] font-semibold text-white hover:bg-teal-700"
                              >
                                Pay
                              </button>
                              <button
                                type="button"
                                onClick={() => handleCopyWhatsApp("merchant", m)}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                              >
                                {copied ? (
                                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                                {copied ? "Copied" : "WhatsApp"}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Cards (<768px) */}
              <div className="md:hidden divide-y divide-slate-200">
                {data.merchant_settlements.map((m) => {
                  const isNeg = Number(m.live_net_pending_payable) < 0;
                  const copied = copiedKey === `merchant:${m.entity_id}`;
                  return (
                    <div key={m.entity_id} className="p-4 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <p className="text-sm font-bold text-slate-900">{m.entity_name}</p>
                          <p className="text-xs text-slate-500">{m.currency_code}</p>
                        </div>
                        <div className="text-right">
                          <p className={`text-sm font-bold tabular-nums ${isNeg ? "text-rose-700" : "text-slate-900"}`}>
                            {formatMoney(m.live_net_pending_payable, m.decimal_scale, m.currency_code)}
                          </p>
                          {isNeg ? <StatusBadge value="recoverable" /> : null}
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-xs text-slate-600 tabular-nums">
                        <div>Gross: {formatMoney(m.period_gross, m.decimal_scale)}</div>
                        <div>Comm: {formatMoney(m.period_commission, m.decimal_scale)}</div>
                        <div>CB/Pen: {formatMoney(m.period_chargebacks_penalties, m.decimal_scale)}</div>
                        <div>Paid: {formatMoney(m.period_paid_out, m.decimal_scale)}</div>
                      </div>
                      <div className="flex flex-wrap gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => openPayoutModal("merchant", m.entity_id)}
                          className="min-h-[40px] flex-1 rounded-lg bg-teal-600 px-3 text-xs font-semibold text-white"
                        >
                          Record Payout
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCopyWhatsApp("merchant", m)}
                          className="min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs font-medium text-slate-700"
                        >
                          {copied ? "Copied!" : "Copy WhatsApp"}
                        </button>
                        <button
                          type="button"
                          onClick={() => openDrilldown(m.entity_id)}
                          className="min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs font-medium text-slate-700"
                        >
                          Details
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )
        ) : data.trader_settlements.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="No Traders Configured"
              description="Add Traders / PSPs in the Bank tab."
            />
          </div>
        ) : (
          <>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="w-8 px-3 py-3">Sel</th>
                    <th className="px-4 py-3">Trader / PSP</th>
                    <th className="px-3 py-3">Ccy</th>
                    <th className="px-3 py-3 text-right">Gross Handled</th>
                    <th className="px-3 py-3 text-right">Trader Cost Accrued</th>
                    <th className="px-3 py-3 text-right">Paid Out</th>
                    <th className="px-3 py-3 text-right">Net Pending Payable</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.trader_settlements.map((t) => {
                    const copied = copiedKey === `trader:${t.entity_id}`;
                    const selKey = `trader:${t.entity_id}`;
                    return (
                      <tr key={t.entity_id} className="hover:bg-slate-50/80">
                        <td className="px-3 py-3">
                          <input
                            type="checkbox"
                            aria-label={`Select trader ${t.entity_name} for bulk settlement`}
                            checked={Boolean(selectedBulk[selKey])}
                            onChange={(e) =>
                              setSelectedBulk((prev) => ({ ...prev, [selKey]: e.target.checked }))
                            }
                          />
                        </td>
                        <td className="px-4 py-3 font-semibold text-slate-900">{t.entity_name}</td>
                        <td className="px-3 py-3 font-medium text-slate-600">{t.currency_code}</td>
                        <td className="px-3 py-3 text-right tabular-nums">
                          {formatMoney(t.period_gross, t.decimal_scale)}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">
                          {formatMoney(t.period_trader_cost, t.decimal_scale)}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">
                          {formatMoney(t.period_paid_out, t.decimal_scale)}
                        </td>
                        <td className="px-3 py-3 text-right font-bold text-slate-900 tabular-nums">
                          {formatMoney(t.live_net_pending_payable, t.decimal_scale, t.currency_code)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openDrilldown(t.entity_id)}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              Drill
                            </button>
                            <button
                              type="button"
                              onClick={() => openPayoutModal("trader", t.entity_id)}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-teal-600 px-2.5 text-[11px] font-semibold text-white hover:bg-teal-700"
                            >
                              Pay
                            </button>
                            <button
                              type="button"
                              onClick={() => handleCopyWhatsApp("trader", t)}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                            >
                              {copied ? "Copied" : "WhatsApp"}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="md:hidden divide-y divide-slate-200">
              {data.trader_settlements.map((t) => (
                <div key={t.entity_id} className="p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-bold text-slate-900">{t.entity_name}</p>
                    <p className="text-sm font-bold tabular-nums">
                      {formatMoney(t.live_net_pending_payable, t.decimal_scale, t.currency_code)}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => openPayoutModal("trader", t.entity_id)}
                      className="min-h-[40px] flex-1 rounded-lg bg-teal-600 px-3 text-xs font-semibold text-white"
                    >
                      Record Payout
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopyWhatsApp("trader", t)}
                      className="min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs font-medium text-slate-700"
                    >
                      WhatsApp
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </section>

      {/* Latest 10 Live Transactions */}
      <section className="rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <h2 className="text-sm font-bold text-slate-900">Latest 10 Live Transactions</h2>
          <a
            href="/data-entry"
            className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline"
          >
            Open Ledger
            <ArrowUpRight className="h-3.5 w-3.5" />
          </a>
        </div>
        {data.latest_transactions.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="No Transactions Yet"
              description="Entries created in Data Entry appear here live across connected sessions."
            />
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {data.latest_transactions.map((tx) => {
              const cardScale =
                data.currency_cards.find((c) => c.currency_code === tx.currency_code)
                  ?.decimal_scale ?? (tx.currency_code === "USDT" ? 6 : 2);
              return (
              <div
                key={tx.id}
                className="flex flex-col gap-1.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-slate-900">{tx.utr}</span>
                    <StatusBadge value={tx.status} />
                    <StatusBadge value={tx.reconciliation_tag} />
                    {tx.fx_is_fallback ? <StatusBadge value="fallback" /> : null}
                  </div>
                  <p className="mt-0.5 text-xs text-slate-600">
                    {tx.merchant_name} → {tx.trader_name} · {tx.account_name} ·{" "}
                    {formatDisplayDateTime(tx.occurred_at, data.business_timezone || "Asia/Kolkata")}
                  </p>
                </div>
                <div className="text-left sm:text-right tabular-nums">
                  <p className="text-sm font-bold text-slate-900">
                    {formatMoney(tx.gross_amount, cardScale, tx.currency_code)}
                  </p>
                  <p className="text-xs font-medium text-teal-700">
                    Profit: {formatMoney(tx.usdt_net_profit, 6, "USDT")}
                  </p>
                </div>
              </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Settlement Approval Workflow Queue (Maker-Checker Bulk Settlement Requests) */}
      <section className="rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Settlement Approval Workflow ({payoutRequests.length})
            </h2>
            <p className="text-[11px] text-slate-500">
              Queue bulk payout batches for approval, then Approve (posts payout ledger), Reject, Cancel, Archive, Recover, or Delete.
            </p>
          </div>
          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={showArchivedReqs}
              onChange={(e) => setShowArchivedReqs(e.target.checked)}
            />
            Show Archived
          </label>
        </div>

        {reqMsg ? (
          <div className="mx-4 mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
            {reqMsg}
          </div>
        ) : null}

        {payoutRequests.length === 0 ? (
          <div className="p-4 text-xs text-slate-500">
            No queued settlement requests. Select entities in the table above and click Bulk Settlement to create a batch.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {payoutRequests.map((reqRow) => (
              <div
                key={reqRow.id}
                className="flex flex-col gap-2 px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-slate-900">{reqRow.entity_name}</span>
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-700">
                      {reqRow.recipient_role}
                    </span>
                    <span
                      className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                        reqRow.status === "approved"
                          ? "bg-emerald-100 text-emerald-800"
                          : reqRow.status === "pending_approval"
                          ? "bg-amber-100 text-amber-800"
                          : "bg-rose-100 text-rose-800"
                      }`}
                    >
                      {reqRow.status.replace("_", " ")}
                    </span>
                    {reqRow.archived_at ? (
                      <span className="rounded bg-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                        Archived
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-600 tabular-nums">
                    <strong>{formatMoney(reqRow.amount, reqRow.decimal_scale, reqRow.currency_code)}</strong> from{" "}
                    {reqRow.account_name} · Ref <span className="font-mono">{reqRow.reference}</span> · By{" "}
                    {reqRow.requested_by_email}
                    {reqRow.rejected_reason ? ` · Note: ${reqRow.rejected_reason}` : ""}
                  </p>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {reqRow.status === "pending_approval" && !reqRow.archived_at ? (
                    <>
                      <button
                        type="button"
                        disabled={reqBusyId === reqRow.id}
                        onClick={async () => {
                          setReqBusyId(reqRow.id);
                          setReqMsg(null);
                          try {
                            const r = await adminFetch(`/api/settlements/${reqRow.id}/action`, {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ action: "approve" }),
                            });
                            const j = (await r.json()) as { error?: string };
                            if (!r.ok) throw new Error(j.error || "Approve failed");
                            setReqMsg(`Approved & posted payout ${reqRow.reference}`);
                            await Promise.all([loadDashboard(), loadPayoutHistory(), loadEnterpriseFeeds()]);
                          } catch (err) {
                            setError(err instanceof Error ? err.message : "Approve failed");
                          } finally {
                            setReqBusyId(null);
                          }
                        }}
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-[11px] font-semibold text-white hover:bg-emerald-700"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Approve &amp; Post
                      </button>
                      <button
                        type="button"
                        disabled={reqBusyId === reqRow.id}
                        onClick={async () => {
                          setReqBusyId(reqRow.id);
                          try {
                            const r = await adminFetch(`/api/settlements/${reqRow.id}/action`, {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ action: "reject", reason: "Rejected by reviewer" }),
                            });
                            const j = (await r.json()) as { error?: string };
                            if (!r.ok) throw new Error(j.error || "Reject failed");
                            await loadEnterpriseFeeds();
                          } catch (err) {
                            setError(err instanceof Error ? err.message : "Reject failed");
                          } finally {
                            setReqBusyId(null);
                          }
                        }}
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-2.5 text-[11px] font-semibold text-rose-800"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Reject
                      </button>
                    </>
                  ) : null}

                  {!reqRow.archived_at ? (
                    <button
                      type="button"
                      disabled={reqBusyId === reqRow.id}
                      onClick={async () => {
                        setReqBusyId(reqRow.id);
                        await adminFetch(`/api/settlements/${reqRow.id}/action`, {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "archive" }),
                        });
                        setReqBusyId(null);
                        await loadEnterpriseFeeds();
                      }}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 text-[11px] font-semibold text-amber-800"
                    >
                      <Archive className="h-3 w-3" />
                      Archive
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={reqBusyId === reqRow.id}
                      onClick={async () => {
                        setReqBusyId(reqRow.id);
                        await adminFetch(`/api/settlements/${reqRow.id}/action`, {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "recover" }),
                        });
                        setReqBusyId(null);
                        await loadEnterpriseFeeds();
                      }}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-teal-300 bg-teal-50 px-2.5 text-[11px] font-semibold text-teal-800"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Recover
                    </button>
                  )}

                  {reqRow.status !== "approved" ? (
                    <button
                      type="button"
                      disabled={reqBusyId === reqRow.id}
                      onClick={async () => {
                        setReqBusyId(reqRow.id);
                        await adminFetch(`/api/settlements/${reqRow.id}/action`, {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "delete" }),
                        });
                        setReqBusyId(null);
                        await loadEnterpriseFeeds();
                      }}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-[11px] font-semibold text-rose-700"
                    >
                      <Trash2 className="h-3 w-3" />
                      Delete
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Recorded Payouts History */}
      <section className="rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="flex flex-col gap-2 border-b border-slate-200 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Recorded Settlement Payouts ({payoutTotal})
            </h2>
            <p className="text-[11px] text-slate-500">
              Full internal audit log of Merchant and Trader payouts recorded by Admin.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={showRemovedPayouts}
                onChange={(e) => {
                  setPayoutPage(1);
                  setShowRemovedPayouts(e.target.checked);
                }}
              />
              Show Reversed/Removed
            </label>
            <input
              type="search"
              value={payoutSearch}
              onChange={(e) => {
                setPayoutPage(1);
                setPayoutSearch(e.target.value);
              }}
              placeholder="Search reference, party, or bank..."
              className="min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs sm:w-64"
            />
          </div>
        </div>
        {payoutRows.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="No Payouts Recorded Yet"
              description="Click Record Payout on any party row to settle internal balances."
            />
          </div>
        ) : (
          <>
            <div className="divide-y divide-slate-100">
              {payoutRows.map((p) => (
                <div
                  key={p.id}
                  className="flex flex-col gap-1 px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-slate-900">{p.entity_name}</span>
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-700">
                        {p.recipient_role}
                      </span>
                      <span className="font-mono text-slate-500">{p.reference}</span>
                      {p.is_reversed ? (
                        <span className="rounded bg-rose-100 px-2 py-0.5 text-[10px] font-bold uppercase text-rose-800">
                          Reversed
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      From {p.account_name} · {p.business_date} ({formatDisplayDateTime(p.paid_at, data.business_timezone || "Asia/Kolkata")})
                      {p.notes ? ` · ${p.notes}` : ""}
                      {p.reversal_reason ? ` · Reversed: ${p.reversal_reason}` : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <p className={`text-sm font-bold tabular-nums ${p.is_reversed ? "line-through text-slate-400" : "text-slate-900"}`}>
                      -{formatMoney(p.amount, p.decimal_scale, p.currency_code)}
                    </p>
                    {!p.is_reversed ? (
                      <button
                        type="button"
                        disabled={payoutActionBusyId === p.id}
                        onClick={async () => {
                          setPayoutActionBusyId(p.id);
                          setError(null);
                          try {
                            const r = await adminFetch(`/api/payouts/${encodeURIComponent(p.id)}/reverse`, {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ action: "reverse", archive: true }),
                            });
                            const j = (await r.json()) as { error?: string };
                            if (!r.ok) throw new Error(j.error || "Reverse failed");
                            setReqMsg(`Reversed payout ${p.reference} and restored balances.`);
                            await Promise.all([loadDashboard(), loadPayoutHistory(), loadEnterpriseFeeds()]);
                          } catch (err) {
                            setError(err instanceof Error ? err.message : "Payout reverse failed");
                          } finally {
                            setPayoutActionBusyId(null);
                          }
                        }}
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                      >
                        <Trash2 className="h-3 w-3" />
                        Reverse &amp; Delete
                      </button>
                    ) : p.archived_at ? (
                      <button
                        type="button"
                        disabled={payoutActionBusyId === p.id}
                        onClick={async () => {
                          setPayoutActionBusyId(p.id);
                          await adminFetch(`/api/payouts/${encodeURIComponent(p.id)}/reverse`, {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ action: "recover" }),
                          });
                          setPayoutActionBusyId(null);
                          await loadPayoutHistory();
                        }}
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-teal-300 bg-teal-50 px-2.5 text-[11px] font-semibold text-teal-800"
                      >
                        <RotateCcw className="h-3 w-3" />
                        Recover View
                      </button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between border-t border-slate-200 px-4 py-2.5 text-xs">
              <span className="text-slate-500 tabular-nums">
                Page {payoutPage} · {payoutTotal} total payouts
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={payoutPage <= 1}
                  onClick={() => setPayoutPage((p) => p - 1)}
                  className="min-h-[34px] rounded-lg border border-slate-300 px-3 font-medium disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={payoutPage * 10 >= payoutTotal}
                  onClick={() => setPayoutPage((p) => p + 1)}
                  className="min-h-[34px] rounded-lg border border-slate-300 px-3 font-medium disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          </>
        )}
      </section>

      {/* Bulk Settlement Modal */}
      {bulkOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Bulk Settlement Batch"
        >
          <div className="w-full max-w-2xl rounded-2xl bg-white p-5 shadow-2xl max-h-[90vh] overflow-y-auto space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Bulk Settlement &amp; Approval Batch
                </h2>
                <p className="text-xs text-slate-500">
                  Settle multiple merchants/traders atomically or queue for maker-checker approval.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBulkOpen(false)}
                className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {bulkError ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                {bulkError}
              </div>
            ) : null}

            <div className="space-y-2.5 max-h-80 overflow-y-auto">
              {[
                ...data.merchant_settlements.map((m) => ({
                  key: `merchant:${m.entity_id}`,
                  role: "merchant" as const,
                  entity_id: m.entity_id,
                  name: m.entity_name,
                  currency_code: m.currency_code,
                  pending: m.live_net_pending_payable,
                })),
                ...data.trader_settlements.map((t) => ({
                  key: `trader:${t.entity_id}`,
                  role: "trader" as const,
                  entity_id: t.entity_id,
                  name: t.entity_name,
                  currency_code: t.currency_code,
                  pending: t.live_net_pending_payable,
                })),
              ].map((item) => {
                const checked = Boolean(selectedBulk[item.key]);
                const compatAccs = data.accounts.filter(
                  (a) => a.is_active && a.currency_code === item.currency_code
                );
                return (
                  <div
                    key={item.key}
                    className={`rounded-xl border p-3 text-xs space-y-2 ${
                      checked ? "border-teal-400 bg-teal-50/40" : "border-slate-200 bg-slate-50/50"
                    }`}
                  >
                    <label className="flex items-center justify-between gap-2 cursor-pointer">
                      <span className="inline-flex items-center gap-2 font-bold text-slate-900">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const on = e.target.checked;
                            setSelectedBulk((prev) => ({ ...prev, [item.key]: on }));
                            if (on && !bulkAmounts[item.key]) {
                              setBulkAccounts((prev) => ({
                                ...prev,
                                [item.key]: prev[item.key] || compatAccs[0]?.id || "",
                              }));
                              setBulkAmounts((prev) => ({
                                ...prev,
                                [item.key]: Number(item.pending) > 0 ? item.pending : "",
                              }));
                              setBulkRefs((prev) => ({
                                ...prev,
                                [item.key]:
                                  prev[item.key] ||
                                  `BULK-${data.business_today.replaceAll("-", "")}-${item.currency_code}`,
                              }));
                            }
                          }}
                        />
                        {item.name} ({item.role.toUpperCase()} · {item.currency_code})
                      </span>
                      <span className="tabular-nums text-slate-600">
                        Pending: <strong>{item.pending} {item.currency_code}</strong>
                      </span>
                    </label>

                    {checked ? (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 pt-1">
                        <select
                          aria-label={`Source bank for ${item.name}`}
                          value={bulkAccounts[item.key] ?? ""}
                          onChange={(e) =>
                            setBulkAccounts((prev) => ({ ...prev, [item.key]: e.target.value }))
                          }
                          className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-2 text-xs"
                        >
                          <option value="">Select Bank</option>
                          {compatAccs.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name} ({a.live_balance})
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          inputMode="decimal"
                          placeholder="Amount"
                          value={bulkAmounts[item.key] ?? ""}
                          onChange={(e) =>
                            setBulkAmounts((prev) => ({ ...prev, [item.key]: e.target.value }))
                          }
                          className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs tabular-nums"
                        />
                        <input
                          type="text"
                          placeholder="Reference"
                          value={bulkRefs[item.key] ?? ""}
                          onChange={(e) =>
                            setBulkRefs((prev) => ({ ...prev, [item.key]: e.target.value }))
                          }
                          className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-mono"
                        />
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 items-center">
              <input
                type="text"
                placeholder="Batch notes"
                value={bulkNotes}
                onChange={(e) => setBulkNotes(e.target.value)}
                className="min-h-[40px] rounded-xl border border-slate-300 px-3 text-xs"
              />
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={bulkAutoApprove}
                  onChange={(e) => setBulkAutoApprove(e.target.checked)}
                />
                Instant Approve &amp; Post Immediately (skip pending queue)
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setBulkOpen(false)}
                className="min-h-[42px] rounded-xl border border-slate-300 px-4 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={async () => {
                  setBulkBusy(true);
                  setBulkError(null);
                  try {
                    const paidAtIso = new Date().toISOString();
                    const chosen = Object.entries(selectedBulk)
                      .filter(([, on]) => on)
                      .map(([k]) => {
                        const [rolePart, entityId] = k.split(":");
                        const ent =
                          rolePart === "merchant"
                            ? data.merchant_settlements.find((m) => m.entity_id === entityId)
                            : data.trader_settlements.find((t) => t.entity_id === entityId);
                        return {
                          recipientRole: rolePart as "merchant" | "trader",
                          entityId,
                          currencyCode: ent?.currency_code ?? "INR",
                          accountId: bulkAccounts[k] ?? "",
                          amount: (bulkAmounts[k] ?? "").trim(),
                          reference: (bulkRefs[k] ?? "").trim(),
                          paidAt: paidAtIso,
                          notes: bulkNotes.trim() || "Bulk settlement batch",
                        };
                      });

                    if (chosen.length === 0) throw new Error("Select at least one entity.");
                    for (const item of chosen) {
                      if (!item.accountId || !item.amount || !item.reference) {
                        throw new Error("Every selected item requires a bank account, amount, and reference.");
                      }
                    }

                    const res = await fetch("/api/settlements", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ items: chosen, autoApprove: bulkAutoApprove }),
                    });
                    const j = (await res.json()) as { error?: string };
                    if (!res.ok) throw new Error(j.error || "Bulk submission failed");

                    setBulkOpen(false);
                    setSelectedBulk({});
                    setReqMsg(
                      bulkAutoApprove
                        ? `Bulk posted ${chosen.length} payout(s) immediately.`
                        : `Queued ${chosen.length} settlement request(s) for approval.`
                    );
                    await Promise.all([loadDashboard(), loadPayoutHistory(), loadEnterpriseFeeds()]);
                  } catch (err) {
                    setBulkError(err instanceof Error ? err.message : "Bulk settlement failed");
                  } finally {
                    setBulkBusy(false);
                  }
                }}
                className="min-h-[42px] rounded-xl bg-teal-600 px-5 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
              >
                {bulkBusy
                  ? "Submitting..."
                  : bulkAutoApprove
                  ? "Instant Post Selected"
                  : "Queue for Approval"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Record Payout Modal */}
      {payoutOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Record Payout"
        >
          <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-base font-bold text-slate-900">
                Record Internal Settlement Payout
              </h2>
              <button
                type="button"
                onClick={() => setPayoutOpen(false)}
                className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
              Internal record-keeping ledger entry only — never initiates an external bank API or crypto transfer.
            </p>

            {payoutError ? (
              <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                {payoutError}
              </div>
            ) : null}

            <form onSubmit={submitPayout} className="mt-4 space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="pay-role" className="block text-xs font-semibold text-slate-700">
                    Recipient Role
                  </label>
                  <select
                    id="pay-role"
                    value={payoutRole}
                    onChange={(e) => {
                      const nextRole = e.target.value as "merchant" | "trader";
                      setPayoutRole(nextRole);
                      const list =
                        nextRole === "merchant"
                          ? data.merchant_settlements
                          : data.trader_settlements;
                      const first = list[0];
                      setPayoutEntityId(first?.entity_id ?? "");
                      const bank = data.accounts.find(
                        (a) => a.is_active && a.currency_code === first?.currency_code
                      );
                      setPayoutAccountId(bank?.id ?? "");
                    }}
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                  >
                    <option value="merchant">Merchant</option>
                    <option value="trader">Trader / PSP</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="pay-entity" className="block text-xs font-semibold text-slate-700">
                    Entity
                  </label>
                  <select
                    id="pay-entity"
                    value={payoutEntityId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setPayoutEntityId(nextId);
                      const list =
                        payoutRole === "merchant"
                          ? data.merchant_settlements
                          : data.trader_settlements;
                      const ent = list.find((item) => item.entity_id === nextId);
                      const bank = data.accounts.find(
                        (a) => a.is_active && a.currency_code === ent?.currency_code
                      );
                      setPayoutAccountId(bank?.id ?? "");
                    }}
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                  >
                    {(payoutRole === "merchant"
                      ? data.merchant_settlements
                      : data.trader_settlements
                    ).map((ent) => (
                      <option key={ent.entity_id} value={ent.entity_id}>
                        {ent.entity_name} ({ent.currency_code})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="pay-bank" className="block text-xs font-semibold text-slate-700">
                  Source Bank / Wallet ({selectedPayoutEntity?.currency_code || "—"})
                </label>
                <select
                  id="pay-bank"
                  required
                  value={payoutAccountId}
                  onChange={(e) => setPayoutAccountId(e.target.value)}
                  className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                >
                  {compatiblePayoutAccounts.length === 0 ? (
                    <option value="">No active bank/wallet in this currency</option>
                  ) : null}
                  {compatiblePayoutAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} — Bal: {a.live_balance} {a.currency_code}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="pay-amount" className="block text-xs font-semibold text-slate-700">
                    Payout Amount ({selectedPayoutEntity?.currency_code})
                  </label>
                  <input
                    id="pay-amount"
                    type="text"
                    inputMode="decimal"
                    required
                    value={payoutAmount}
                    onChange={(e) => setPayoutAmount(e.target.value)}
                    placeholder="4000.00"
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="pay-ref" className="block text-xs font-semibold text-slate-700">
                    Reference
                  </label>
                  <input
                    id="pay-ref"
                    type="text"
                    required
                    value={payoutRef}
                    onChange={(e) => setPayoutRef(e.target.value)}
                    placeholder="SETTLE-001"
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="pay-time" className="block text-xs font-semibold text-slate-700">
                  Payout Date & Time
                </label>
                <input
                  id="pay-time"
                  type="datetime-local"
                  required
                  value={payoutPaidAt}
                  onChange={(e) => setPayoutPaidAt(e.target.value)}
                  className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>

              <div>
                <label htmlFor="pay-notes" className="block text-xs font-semibold text-slate-700">
                  Notes (Optional)
                </label>
                <input
                  id="pay-notes"
                  type="text"
                  value={payoutNotes}
                  onChange={(e) => setPayoutNotes(e.target.value)}
                  className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>

              {selectedPayoutEntity ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-1 tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-slate-600">Current Pending Payable:</span>
                    <span className="font-semibold">
                      {formatMoney(
                        selectedPayoutEntity.live_net_pending_payable,
                        selectedPayoutEntity.decimal_scale,
                        selectedPayoutEntity.currency_code
                      )}
                    </span>
                  </div>
                  {selectedPayoutAccount ? (
                    <div className="flex justify-between">
                      <span className="text-slate-600">Current Bank Balance:</span>
                      <span className="font-semibold">
                        {formatMoney(
                          selectedPayoutAccount.live_balance,
                          selectedPayoutEntity.decimal_scale,
                          selectedPayoutAccount.currency_code
                        )}
                      </span>
                    </div>
                  ) : null}
                  {payoutPreview ? (
                    <>
                      <div className="border-t border-slate-200 pt-1 flex justify-between">
                        <span className="text-slate-700 font-semibold">Remaining Payable After:</span>
                        <span
                          className={`font-bold ${payoutPreview.overPayable ? "text-rose-700" : "text-teal-700"}`}
                        >
                          {payoutPreview.remainingPayable} {selectedPayoutEntity.currency_code}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-700 font-semibold">Remaining Bank Balance:</span>
                        <span
                          className={`font-bold ${payoutPreview.overBank ? "text-rose-700" : "text-teal-700"}`}
                        >
                          {payoutPreview.remainingBank} {selectedPayoutEntity.currency_code}
                        </span>
                      </div>
                    </>
                  ) : null}
                </div>
              ) : null}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPayoutOpen(false)}
                  className="min-h-[44px] rounded-xl border border-slate-300 px-4 text-xs font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={payoutBusy || !payoutAccountId}
                  className="min-h-[44px] rounded-xl bg-teal-600 px-5 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
                >
                  {payoutBusy ? "Recording..." : "Confirm Payout"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Drilldown Modal */}
      {(drillLoading || drilldown) ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Entity Settlement Drilldown"
        >
          <div className="w-full max-w-3xl rounded-2xl bg-white p-5 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-base font-bold text-slate-900">
                {drilldown ? `${drilldown.entity.name} (${drilldown.entity.currency_code}) — Source Ledger` : "Loading Drilldown..."}
              </h2>
              <button
                type="button"
                onClick={() => setDrilldown(null)}
                className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {drillLoading ? (
              <div className="py-8">
                <LoadingPanel label="Loading entity source records..." />
              </div>
            ) : drilldown ? (
              <div className="mt-4 space-y-5 text-xs">
                <div>
                  <h3 className="font-bold text-slate-900 mb-2">
                    Transactions ({drilldown.transactions.length})
                  </h3>
                  <div className="overflow-x-auto rounded-lg border border-slate-200">
                    <table className="w-full text-left">
                      <thead className="bg-slate-50 border-b border-slate-200">
                        <tr>
                          <th className="px-3 py-2">Date</th>
                          <th className="px-3 py-2">UTR</th>
                          <th className="px-3 py-2 text-right">Gross</th>
                          <th className="px-3 py-2 text-right">Net Settle</th>
                          <th className="px-3 py-2 text-right">USDT Profit</th>
                          <th className="px-3 py-2">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {drilldown.transactions.map((t) => (
                          <tr key={t.id}>
                            <td className="px-3 py-2 tabular-nums">{t.business_date}</td>
                            <td className="px-3 py-2 font-mono font-semibold">{t.utr}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{t.gross_amount}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{t.net_merchant_settlement}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{t.usdt_net_profit}</td>
                            <td className="px-3 py-2"><StatusBadge value={t.status} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div>
                  <h3 className="font-bold text-slate-900 mb-2">
                    Payouts ({drilldown.payouts.length})
                  </h3>
                  <div className="space-y-1.5">
                    {drilldown.payouts.map((p) => (
                      <div
                        key={p.id}
                        className="flex justify-between rounded-lg border border-slate-200 px-3 py-2 tabular-nums"
                      >
                        <span>
                          {p.business_date} · <span className="font-semibold">{p.reference}</span> · {p.account_name}
                        </span>
                        <span className="font-bold">
                          {p.amount} {p.currency_code}
                        </span>
                      </div>
                    ))}
                    {drilldown.payouts.length === 0 ? (
                      <p className="text-slate-500">No payouts recorded for this period.</p>
                    ) : null}
                  </div>
                </div>

                <div>
                  <h3 className="font-bold text-slate-900 mb-2">
                    Disputes ({drilldown.disputes.length})
                  </h3>
                  <div className="space-y-1.5">
                    {drilldown.disputes.map((d) => (
                      <div
                        key={d.id}
                        className="flex justify-between rounded-lg border border-slate-200 px-3 py-2 tabular-nums"
                      >
                        <span>
                          {d.original_utr} · <StatusBadge value={d.dispute_type} />{" "}
                          <StatusBadge value={d.status} />
                        </span>
                        <span className="font-bold text-rose-700">
                          {d.total_deduction} (Principal {d.amount} + Fee {d.penalty_fee})
                        </span>
                      </div>
                    ))}
                    {drilldown.disputes.length === 0 ? (
                      <p className="text-slate-500">No disputes recorded.</p>
                    ) : null}
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
