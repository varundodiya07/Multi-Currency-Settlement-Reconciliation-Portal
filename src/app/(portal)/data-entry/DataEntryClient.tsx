"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Ban,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  Eye,
  FileUp,
  Paperclip,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  Users,
  Wand2,
  X,
} from "lucide-react";
import { adminFetch } from "@/lib/client/admin-approval";
import { readFastCache, writeFastCache } from "@/lib/client/fast-cache";
import {
  calculateTransactionMetrics,
  formatFxRate,
  formatMoney,
} from "@/lib/domain/decimal";
import {
  businessDateFromInput,
  formatDisplayDateTime,
  localDateTimeInputValue,
} from "@/lib/domain/time";
import { prepareUploadFile } from "@/lib/client/image-compress";
import type {
  AccountView,
  AdminTransactionRow,
  CurrencyConfig,
  EntityAdmin,
  EntityOperational,
  StaffTransactionRow,
  UserRole,
} from "@/lib/types";
import { DocumentViewerModal } from "@/components/DocumentViewerModal";
import { DataEntrySkeleton } from "@/components/Skeletons";
import { EmptyState, ErrorBanner, LoadingPanel } from "@/components/StateViews";
import { StatusBadge } from "@/components/StatusBadge";

interface BootstrapPayload {
  role: UserRole;
  business_today: string;
  timezone: string;
  currencies: CurrencyConfig[];
  accounts: AccountView[];
  entities: Array<EntityOperational | EntityAdmin>;
}

interface FxResolution {
  has_rate: boolean;
  rate_to_usdt: string | null;
  source_date: string | null;
  is_fallback: boolean;
}

interface PreviewResponse {
  has_rate: boolean;
  error?: string;
  applied_fx_rate?: string;
  fx_source_date?: string | null;
  fx_is_fallback?: boolean;
  fx_is_manual_override?: boolean;
  merchant_fee?: string;
  trader_cost?: string;
  local_net_profit?: string;
  net_merchant_settlement?: string;
  usdt_gross?: string;
  usdt_net_profit?: string;
  effective_spread_pct?: string;
}

interface AdminTxDetailsPayload {
  transaction: Record<string, string | boolean | null>;
  fxHistory: Array<{
    id: string;
    previous_fx_rate: string | null;
    new_fx_rate: string;
    previous_usdt_profit: string | null;
    new_usdt_profit: string;
    trigger_source: string;
    changed_at: string;
    changed_by_email: string | null;
  }>;
  ledgerPostings: Array<{
    id: string;
    operation_id: string;
    source_type: string;
    currency_code: string;
    bucket: string;
    signed_amount: string;
    account_name: string | null;
    entity_name: string | null;
    created_at: string;
  }>;
  disputes: Array<{
    id: string;
    dispute_type: string;
    amount: string;
    penalty_fee: string;
    total_deduction: string;
    proof_file_id: string | null;
    response_deadline: string | null;
    notes: string;
    status: string;
    created_at: string;
  }>;
  auditEvents: Array<{
    id: string;
    actor_email: string;
    action: string;
    created_at: string;
  }>;
}

type LedgerRow = StaffTransactionRow | AdminTransactionRow;

export function DataEntryClient({
  role,
  initialBoot = null,
  initialLedger = null,
}: {
  role: UserRole;
  initialBoot?: BootstrapPayload | null;
  initialLedger?: { rows?: LedgerRow[]; total_count?: number } | null;
}) {
  const isAdmin = role === "admin";

  const [entryWorkspace, setEntryWorkspace] = useState<"entry" | "commissions">("entry");
  const [commissionRoleTab, setCommissionRoleTab] = useState<"merchant" | "trader">("merchant");
  const [commModalOpen, setCommModalOpen] = useState(false);
  const [editingCommEntity, setEditingCommEntity] = useState<EntityAdmin | null>(null);
  const [commName, setCommName] = useState("");
  const [commRole, setCommRole] = useState<"merchant" | "trader">("merchant");
  const [commCurrency, setCommCurrency] = useState("INR");
  const [commPct, setCommPct] = useState("3.00");
  const [commFlat, setCommFlat] = useState("0");
  const [commReserve, setCommReserve] = useState("0");
  const [commActive, setCommActive] = useState(true);
  const [commNotes, setCommNotes] = useState("");
  const [commSaving, setCommSaving] = useState(false);
  const [commError, setCommError] = useState<string | null>(null);

  const [boot, setBoot] = useState<BootstrapPayload | null>(initialBoot);
  const [bootError, setBootError] = useState<string | null>(null);

  // Form fields
  const [occurredAtInput, setOccurredAtInput] = useState(() => localDateTimeInputValue());
  const [currencyCode, setCurrencyCode] = useState("INR");
  const [accountId, setAccountId] = useState("");
  const [keepStickyBank, setKeepStickyBank] = useState(true);
  const [merchantId, setMerchantId] = useState("");
  const [traderId, setTraderId] = useState("");

  // Admin-only fee & FX overrides
  const [merchantPct, setMerchantPct] = useState("");
  const [merchantFlat, setMerchantFlat] = useState("");
  const [traderPct, setTraderPct] = useState("");
  const [traderFlat, setTraderFlat] = useState("");
  const [useFxOverride, setUseFxOverride] = useState(false);
  const [fxOverrideRate, setFxOverrideRate] = useState("");
  const [fxOverrideReason, setFxOverrideReason] = useState("");

  const [senderName, setSenderName] = useState("");
  const [receiverName, setReceiverName] = useState("");
  const [utr, setUtr] = useState("");
  const [grossAmount, setGrossAmount] = useState("");
  const [status, setStatus] = useState<"cleared" | "pending" | "chargeback">("cleared");
  const [reconciliationTag, setReconciliationTag] = useState<"matched" | "unmatched">("unmatched");

  // Direct chargeback extra fields
  const [cbAmount, setCbAmount] = useState("");
  const [cbPenalty, setCbPenalty] = useState("0");
  const [cbDeadline, setCbDeadline] = useState("");
  const [cbNotes, setCbNotes] = useState("");
  const [cbProofFileId, setCbProofFileId] = useState<string | null>(null);
  const [cbProofLabel, setCbProofLabel] = useState<string | null>(null);
  const [uploadingCbProof, setUploadingCbProof] = useState(false);

  // Receipt upload
  const [receiptFileId, setReceiptFileId] = useState<string | null>(null);
  const [receiptLabel, setReceiptLabel] = useState<string | null>(null);
  const [uploadingReceipt, setUploadingReceipt] = useState(false);

  // Live FX & UTR duplicate check & calculation preview
  const [fxState, setFxState] = useState<FxResolution | null>(null);
  const [utrCheck, setUtrCheck] = useState<{
    exists: boolean;
    normalizedUtr: string;
    existingStatus?: string | null;
  } | null>(null);
  const [serverPreview, setServerPreview] = useState<PreviewResponse | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);
  const [idempKey, setIdempKey] = useState(() => crypto.randomUUID());

  // Searchable Ledger state
  const [rows, setRows] = useState<LedgerRow[]>(initialLedger?.rows ?? []);
  const [totalCount, setTotalCount] = useState(initialLedger?.total_count ?? 0);
  const [page, setPage] = useState(1);
  const [searchQ, setSearchQ] = useState("");
  const [debouncedSearchQ, setDebouncedSearchQ] = useState("");
  const [filterCurrency, setFilterCurrency] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [filterTag, setFilterTag] = useState("");
  const [filterFrom, setFilterFrom] = useState("");
  const [filterTo, setFilterTo] = useState("");
  const [ledgerLoading, setLedgerLoading] = useState(!initialLedger);
  const [ledgerError, setLedgerError] = useState<string | null>(null);

  // Modals: Void, Mark Chargeback, Detail, Viewer
  const [voidTarget, setVoidTarget] = useState<LedgerRow | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [voidAndRemove, setVoidAndRemove] = useState(false);
  const [voidError, setVoidError] = useState<string | null>(null);
  const [voidBusy, setVoidBusy] = useState(false);
  const [showRemovedTx, setShowRemovedTx] = useState(false);
  const [txLifecycleBusyId, setTxLifecycleBusyId] = useState<string | null>(null);

  const [cbTarget, setCbTarget] = useState<LedgerRow | null>(null);
  const [cbModalAmt, setCbModalAmt] = useState("");
  const [cbModalPenalty, setCbModalPenalty] = useState("0");
  const [cbModalDeadline, setCbModalDeadline] = useState("");
  const [cbModalNotes, setCbModalNotes] = useState("");
  const [cbModalProofFileId, setCbModalProofFileId] = useState<string | null>(null);
  const [cbModalProofLabel, setCbModalProofLabel] = useState<string | null>(null);
  const [uploadingCbModalProof, setUploadingCbModalProof] = useState(false);
  const [cbModalError, setCbModalError] = useState<string | null>(null);
  const [cbModalBusy, setCbModalBusy] = useState(false);

  const [detailRow, setDetailRow] = useState<LedgerRow | null>(null);
  const [adminDetails, setAdminDetails] = useState<AdminTxDetailsPayload | null>(null);
  const [adminDetailsLoading, setAdminDetailsLoading] = useState(false);
  const [viewerFileId, setViewerFileId] = useState<string | null>(null);
  const [copiedUtr, setCopiedUtr] = useState<string | null>(null);
  const queryPrefillAppliedRef = useRef(false);

  // AI Anomaly Strip & Auto-Reconcile Statement Modal
  const [anomalies, setAnomalies] = useState<
    Array<{
      txId: string;
      utr: string;
      currency_code: string;
      gross_amount: string;
      merchant_name: string;
      riskScore: number;
      severity: "medium" | "high";
      reasons: string[];
    }>
  >([]);
  const [reconcileOpen, setReconcileOpen] = useState(false);
  const [statementText, setStatementText] = useState("");
  const [applyMatches, setApplyMatches] = useState(true);
  const [reconcileBusy, setReconcileBusy] = useState(false);
  const [reconcileError, setReconcileError] = useState<string | null>(null);
  const [reconcileResult, setReconcileResult] = useState<{
    inputLines: number;
    exactMatched: number;
    appliedCount: number;
    mismatchCount: number;
    unrecordedCount: number;
    suggestionCount: number;
    exactMatches: Array<{ txId: string; utr: string; amount: string; currency: string }>;
    mismatches: Array<{
      statementUtr: string;
      statementAmount: string;
      txId: string;
      txUtr: string;
      ledgerAmount: string;
      currency: string;
    }>;
    unrecordedInPortal: Array<{ utr: string; amount: string; currency?: string }>;
    smartSuggestions: Array<{
      statementUtr: string;
      statementAmount: string;
      txId: string;
      txUtr: string;
      txAmount: string;
      currency: string;
      confidence: number;
      reason: string;
    }>;
  } | null>(null);

  const loadAnomalies = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/anomalies", { cache: "no-store" });
      if (!res.ok) return;
      const j = (await res.json()) as { alerts?: typeof anomalies };
      setAnomalies(j.alerts ?? []);
    } catch {
      // Non-blocking
    }
  }, []);

  const stickyRef = useRef({ keepStickyBank, accountId, currencyCode });
  stickyRef.current = { keepStickyBank, accountId, currencyCode };
  const latestBootRef = useRef(boot);
  latestBootRef.current = boot;
  const latestRowsCountRef = useRef(rows.length);
  latestRowsCountRef.current = rows.length;
  const skipInitialBootRef = useRef(Boolean(initialBoot));
  const skipInitialLedgerRef = useRef(Boolean(initialLedger));

  const loadBootstrap = useCallback(async () => {
    setBootError(null);
    const cached = readFastCache<BootstrapPayload>("data-entry:boot");
    if (cached && !latestBootRef.current) {
      setBoot(cached);
    }
    try {
      const res = await fetch("/api/data-entry/bootstrap", { cache: "no-store" });
      const json = (await res.json()) as BootstrapPayload & { error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to load form metadata");
      setBoot(json);
      writeFastCache("data-entry:boot", json);
    } catch (err) {
      setBootError(err instanceof Error ? err.message : "Failed to load setup");
    }
  }, []);

  const loadLedger = useCallback(async () => {
    setLedgerError(null);
    const qs = new URLSearchParams({ page: String(page), pageSize: "15" });
    if (debouncedSearchQ.trim()) qs.set("q", debouncedSearchQ.trim());
    if (filterCurrency) qs.set("currency", filterCurrency);
    if (filterStatus) qs.set("status", filterStatus);
    if (filterTag) qs.set("reconciliationTag", filterTag);
    if (filterFrom) qs.set("dateFrom", filterFrom);
    if (filterTo) qs.set("dateTo", filterTo);
    if (isAdmin && showRemovedTx) qs.set("includeArchived", "1");

    const cacheKey = `data-entry:ledger:${qs.toString()}`;
    const cached = readFastCache<{ rows: LedgerRow[]; total_count: number }>(cacheKey);
    if (cached && latestRowsCountRef.current === 0) {
      setRows(cached.rows ?? []);
      setTotalCount(cached.total_count ?? 0);
      setLedgerLoading(false);
    }

    try {
      const res = await fetch(`/api/transactions?${qs.toString()}`, { cache: "no-store" });
      const json = (await res.json()) as {
        rows?: LedgerRow[];
        total_count?: number;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || "Failed to load ledger");
      const nextRows = json.rows ?? [];
      const nextTotal = json.total_count ?? 0;
      setRows(nextRows);
      setTotalCount(nextTotal);
      writeFastCache(cacheKey, { rows: nextRows, total_count: nextTotal });
    } catch (err) {
      setLedgerError(err instanceof Error ? err.message : "Failed to load ledger");
    } finally {
      setLedgerLoading(false);
    }
  }, [page, debouncedSearchQ, filterCurrency, filterStatus, filterTag, filterFrom, filterTo, isAdmin, showRemovedTx]);

  useEffect(() => {
    if (initialBoot) writeFastCache("data-entry:boot", initialBoot);
    if (initialLedger) {
      writeFastCache("data-entry:ledger:page=1&pageSize=15", {
        rows: initialLedger.rows ?? [],
        total_count: initialLedger.total_count ?? 0,
      });
    }
  }, [initialBoot, initialLedger]);

  useEffect(() => {
    if (skipInitialBootRef.current) {
      skipInitialBootRef.current = false;
      return;
    }
    void loadBootstrap();
  }, [loadBootstrap]);

  // Pre-fill currency & bank/wallet when opened via ?currency=...&accountId=... shortcut
  useEffect(() => {
    if (!boot || queryPrefillAppliedRef.current || typeof window === "undefined") return;
    queryPrefillAppliedRef.current = true;
    const sp = new URLSearchParams(window.location.search);
    const qCurr = sp.get("currency")?.toUpperCase();
    const qAcc = sp.get("accountId");
    if (qCurr && boot.currencies.some((c) => c.code === qCurr)) {
      setCurrencyCode(qCurr);
      if (qAcc && boot.accounts.some((a) => a.id === qAcc && a.currency_code === qCurr && a.is_active)) {
        setAccountId(qAcc);
      }
    }
    if (sp.get("action") === "reconcile") {
      setReconcileOpen(true);
    }
  }, [boot]);

  useEffect(() => {
    const onDeepLink = (ev: Event) => {
      const detail = (ev as CustomEvent<{ pathname?: string; search?: string; hash?: string }>).detail;
      if (detail?.pathname !== "/data-entry") return;
      const sp = new URLSearchParams(detail.search ?? "");
      if (sp.get("action") === "reconcile") {
        setReconcileOpen(true);
      }
      if (detail.hash) {
        requestAnimationFrame(() => {
          document.getElementById(detail.hash!.replace(/^#/, ""))?.scrollIntoView({ behavior: "smooth" });
        });
      }
    };
    window.addEventListener("portal:deep-link", onDeepLink);
    return () => window.removeEventListener("portal:deep-link", onDeepLink);
  }, []);

  useEffect(() => {
    const trimmed = searchQ.trim();
    if (!trimmed) {
      setDebouncedSearchQ("");
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedSearchQ(searchQ);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [searchQ]);

  useEffect(() => {
    void loadAnomalies();
    if (
      skipInitialLedgerRef.current &&
      page === 1 &&
      !debouncedSearchQ.trim() &&
      !filterCurrency &&
      !filterStatus &&
      !filterTag &&
      !filterFrom &&
      !filterTo &&
      !showRemovedTx
    ) {
      skipInitialLedgerRef.current = false;
      return;
    }
    void loadLedger();
  }, [
    loadLedger,
    loadAnomalies,
    page,
    debouncedSearchQ,
    filterCurrency,
    filterStatus,
    filterTag,
    filterFrom,
    filterTo,
    showRemovedTx,
  ]);

  useEffect(() => {
    const handler = () => {
      void loadBootstrap();
      void loadLedger();
      void loadAnomalies();
    };
    window.addEventListener("portal:realtime-sync", handler);
    return () => window.removeEventListener("portal:realtime-sync", handler);
  }, [loadBootstrap, loadLedger, loadAnomalies]);

  const recoverVoidedToForm = (row: LedgerRow) => {
    setCurrencyCode(row.currency_code);
    setAccountId(row.account_id);
    setMerchantId(row.merchant_id);
    setTraderId(row.trader_id);
    setSenderName(row.sender_name);
    setReceiverName(row.receiver_name);
    setGrossAmount(row.gross_amount);
    setUtr("");
    setStatus("cleared");
    if (isAdmin) {
      const adm = row as AdminTransactionRow;
      if (adm.merchant_pct) setMerchantPct(adm.merchant_pct);
      if (adm.merchant_flat_fee) setMerchantFlat(adm.merchant_flat_fee);
      if (adm.trader_pct) setTraderPct(adm.trader_pct);
      if (adm.trader_flat_fee) setTraderFlat(adm.trader_flat_fee);
    }
    setSubmitError(null);
    setSubmitSuccess(
      `Recovered details from voided UTR ${row.utr} into form — enter a new unique UTR before saving.`
    );
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const runAutoReconcile = async (e: React.FormEvent) => {
    e.preventDefault();
    setReconcileBusy(true);
    setReconcileError(null);
    try {
      const res = await fetch("/api/transactions/auto-reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ statementText, applyMatches }),
      });
      const json = (await res.json()) as typeof reconcileResult & { error?: string };
      if (!res.ok) throw new Error(json.error || "Auto-reconciliation failed");
      setReconcileResult(json);
      await loadLedger();
    } catch (err) {
      setReconcileError(err instanceof Error ? err.message : "Auto-reconciliation failed");
    } finally {
      setReconcileBusy(false);
    }
  };

  const currentBusinessDate = useMemo(() => {
    try {
      return businessDateFromInput(occurredAtInput, boot?.timezone).businessDate;
    } catch {
      return boot?.business_today || new Date().toISOString().slice(0, 10);
    }
  }, [occurredAtInput, boot?.business_today, boot?.timezone]);

  const scaleMap = useMemo(() => {
    const map: Record<string, number> = {};
    for (const c of boot?.currencies ?? []) {
      map[c.code] = c.decimal_scale;
    }
    return map;
  }, [boot?.currencies]);

  const compatBanks = useMemo(
    () => (boot?.accounts ?? []).filter((a) => a.is_active && a.currency_code === currencyCode),
    [boot?.accounts, currencyCode]
  );

  const compatMerchants = useMemo(
    () =>
      (boot?.entities ?? []).filter(
        (e) => e.is_active && e.role === "merchant" && e.currency_code === currencyCode
      ),
    [boot?.entities, currencyCode]
  );

  const compatTraders = useMemo(
    () =>
      (boot?.entities ?? []).filter(
        (e) => e.is_active && e.role === "trader" && e.currency_code === currencyCode
      ),
    [boot?.entities, currencyCode]
  );

  const selectedBank = useMemo(
    () => compatBanks.find((b) => b.id === accountId) ?? null,
    [compatBanks, accountId]
  );

  const recentEntityPairs = useMemo(() => {
    const seen = new Set<string>();
    const out: Array<{
      merchantId: string;
      traderId: string;
      merchantName: string;
      traderName: string;
    }> = [];
    for (const r of rows) {
      if (r.currency_code !== currencyCode) continue;
      if (
        !compatMerchants.some((m) => m.id === r.merchant_id) ||
        !compatTraders.some((t) => t.id === r.trader_id)
      ) {
        continue;
      }
      const key = `${r.merchant_id}:${r.trader_id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        merchantId: r.merchant_id,
        traderId: r.trader_id,
        merchantName: r.merchant_name,
        traderName: r.trader_name,
      });
      if (out.length >= 4) break;
    }
    return out;
  }, [rows, currencyCode, compatMerchants, compatTraders]);

  // Filter & retain sticky bank only while compatible
  useEffect(() => {
    if (!boot) return;
    const stillValid = compatBanks.some((b) => b.id === accountId);
    if (!stillValid) {
      setAccountId(compatBanks[0]?.id ?? "");
    } else if (!keepStickyBank && !accountId && compatBanks[0]) {
      setAccountId(compatBanks[0].id);
    }

    if (!compatMerchants.some((m) => m.id === merchantId)) {
      setMerchantId(compatMerchants[0]?.id ?? "");
    }
    if (!compatTraders.some((t) => t.id === traderId)) {
      setTraderId(compatTraders[0]?.id ?? "");
    }
  }, [boot, compatBanks, compatMerchants, compatTraders, accountId, merchantId, traderId, keepStickyBank]);

  // Clear incompatible manual FX override whenever date or currency changes
  useEffect(() => {
    setUseFxOverride(false);
    setFxOverrideRate("");
    setFxOverrideReason("");
  }, [currentBusinessDate, currencyCode]);

  // Auto-fill default % and flat fees for Admin when merchant/trader changes
  useEffect(() => {
    if (!isAdmin || !boot) return;
    const m = compatMerchants.find((x) => x.id === merchantId) as EntityAdmin | undefined;
    if (m) {
      setMerchantPct(m.commission_pct);
      setMerchantFlat(m.flat_fee);
    }
  }, [isAdmin, boot, compatMerchants, merchantId]);

  useEffect(() => {
    if (!isAdmin || !boot) return;
    const t = compatTraders.find((x) => x.id === traderId) as EntityAdmin | undefined;
    if (t) {
      setTraderPct(t.commission_pct);
      setTraderFlat(t.flat_fee);
    }
  }, [isAdmin, boot, compatTraders, traderId]);

  // Resolve Daily FX whenever date or currency changes
  useEffect(() => {
    let active = true;
    const fetchFx = async () => {
      try {
        const res = await fetch(
          `/api/fx?date=${encodeURIComponent(currentBusinessDate)}&currency=${encodeURIComponent(currencyCode)}`,
          { cache: "no-store" }
        );
        if (!res.ok) return;
        const json = (await res.json()) as FxResolution;
        if (active) setFxState(json);
      } catch {
        // Ignore transient
      }
    };
    void fetchFx();
    return () => {
      active = false;
    };
  }, [currentBusinessDate, currencyCode]);

  // Real-time duplicate UTR check while typing
  useEffect(() => {
    const trimmed = utr.trim();
    if (!trimmed) {
      setUtrCheck(null);
      return;
    }
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/transactions/check-utr?utr=${encodeURIComponent(trimmed)}`,
          { cache: "no-store" }
        );
        if (!res.ok) return;
        const json = (await res.json()) as {
          exists: boolean;
          normalizedUtr: string;
          existingStatus?: string | null;
        };
        if (active) setUtrCheck(json);
      } catch {
        // Ignore transient
      }
    }, 180);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [utr]);

  const currencyScale = useMemo(() => {
    return boot?.currencies.find((c) => c.code === currencyCode)?.decimal_scale ?? 2;
  }, [boot?.currencies, currencyCode]);

  // Instant local Admin preview (decimal.js) + authoritative server preview for Staff & Admin
  const instantAdminCalc = useMemo(() => {
    if (!isAdmin || !grossAmount.trim()) return null;
    const activeFx =
      useFxOverride && fxOverrideRate.trim()
        ? fxOverrideRate.trim()
        : fxState?.rate_to_usdt || "";
    if (!activeFx) return null;
    try {
      return calculateTransactionMetrics({
        grossAmount: grossAmount.trim(),
        currencyScale,
        merchantPct: merchantPct || "0",
        merchantFlatFee: merchantFlat || "0",
        traderPct: traderPct || "0",
        traderFlatFee: traderFlat || "0",
        appliedFxRate: activeFx,
      });
    } catch {
      return null;
    }
  }, [
    isAdmin,
    grossAmount,
    currencyScale,
    merchantPct,
    merchantFlat,
    traderPct,
    traderFlat,
    useFxOverride,
    fxOverrideRate,
    fxState?.rate_to_usdt,
  ]);

  useEffect(() => {
    if (!merchantId || !traderId || !grossAmount.trim() || Number(grossAmount) <= 0) {
      setServerPreview(null);
      return;
    }
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch("/api/transactions/preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            businessDate: currentBusinessDate,
            currencyCode,
            merchantId,
            traderId,
            grossAmount: grossAmount.trim(),
            ...(isAdmin
              ? {
                  merchantPctOverride: merchantPct || null,
                  merchantFlatOverride: merchantFlat || null,
                  traderPctOverride: traderPct || null,
                  traderFlatOverride: traderFlat || null,
                  fxRateOverride:
                    useFxOverride && fxOverrideRate.trim() ? fxOverrideRate.trim() : null,
                }
              : {}),
          }),
        });
        if (!res.ok) return;
        const json = (await res.json()) as PreviewResponse;
        if (active) setServerPreview(json);
      } catch {
        // Ignore transient
      }
    }, 150);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    currentBusinessDate,
    currencyCode,
    merchantId,
    traderId,
    grossAmount,
    isAdmin,
    merchantPct,
    merchantFlat,
    traderPct,
    traderFlat,
    useFxOverride,
    fxOverrideRate,
  ]);

  const openCommModal = (ent?: EntityAdmin, rolePreset?: "merchant" | "trader") => {
    if (ent) {
      setEditingCommEntity(ent);
      setCommName(ent.name);
      setCommRole(ent.role);
      setCommCurrency(ent.currency_code);
      setCommPct(ent.commission_pct);
      setCommFlat(ent.flat_fee);
      setCommReserve(ent.rolling_reserve_pct);
      setCommActive(ent.is_active);
      setCommNotes(ent.notes ?? "");
    } else {
      setEditingCommEntity(null);
      setCommName("");
      setCommRole(rolePreset ?? commissionRoleTab);
      setCommCurrency(currencyCode || "INR");
      setCommPct((rolePreset ?? commissionRoleTab) === "trader" ? "1.00" : "3.00");
      setCommFlat("0");
      setCommReserve("0");
      setCommActive(true);
      setCommNotes("");
    }
    setCommError(null);
    setCommModalOpen(true);
  };

  const saveCommissionEntity = async (e: React.FormEvent) => {
    e.preventDefault();
    setCommSaving(true);
    setCommError(null);
    try {
      const url = editingCommEntity
        ? `/api/bank/entities/${encodeURIComponent(editingCommEntity.id)}`
        : "/api/bank/entities";
      const res = await adminFetch(url, {
        method: editingCommEntity ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: commName,
          role: commRole,
          currencyCode: commCurrency,
          commissionPct: commPct,
          flatFee: commFlat,
          rollingReservePct: commReserve,
          isActive: commActive,
          notes: commNotes,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to save commission rate");
      setCommModalOpen(false);
      await loadBootstrap();
    } catch (err) {
      setCommError(err instanceof Error ? err.message : "Failed to save commission rate");
    } finally {
      setCommSaving(false);
    }
  };

  const copyUtr = async (utrVal: string) => {
    try {
      await navigator.clipboard.writeText(utrVal);
      setCopiedUtr(utrVal);
      setTimeout(() => setCopiedUtr((prev) => (prev === utrVal ? null : prev)), 1500);
    } catch {
      // Clipboard blocked
    }
  };

  const openDetailModal = async (row: LedgerRow) => {
    setDetailRow(row);
    setAdminDetails(null);
    if (!isAdmin) return;
    setAdminDetailsLoading(true);
    try {
      const res = await fetch(`/api/transactions/${encodeURIComponent(row.id)}/details`, {
        cache: "no-store",
      });
      if (res.ok) {
        const json = (await res.json()) as AdminTxDetailsPayload;
        setAdminDetails(json);
      }
    } catch {
      // Fall back to summary fields if details fetch fails
    } finally {
      setAdminDetailsLoading(false);
    }
  };

  const handleReceiptSelect = async (file: File | null) => {
    if (!file) return;
    setUploadingReceipt(true);
    setSubmitError(null);
    try {
      const prepared = await prepareUploadFile(file);
      const fd = new FormData();
      fd.append("file", prepared.file);
      fd.append("category", "receipt");
      const res = await fetch("/api/files/upload", { method: "POST", body: fd });
      const json = (await res.json()) as {
        file?: { id: string; original_filename: string; size_bytes: number };
        error?: string;
      };
      if (!res.ok || !json.file) {
        throw new Error(json.error || "Receipt upload failed");
      }
      setReceiptFileId(json.file.id);
      setReceiptLabel(
        `${json.file.original_filename} (${(json.file.size_bytes / 1024).toFixed(0)} KB)`
      );
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploadingReceipt(false);
    }
  };

  const handleDisputeProofSelect = async (file: File | null, target: "form" | "modal") => {
    if (!file) return;
    if (target === "form") {
      setUploadingCbProof(true);
      setSubmitError(null);
    } else {
      setUploadingCbModalProof(true);
      setCbModalError(null);
    }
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
      if (!res.ok || !json.file) {
        throw new Error(json.error || "Dispute proof upload failed");
      }
      const label = `${json.file.original_filename} (${(json.file.size_bytes / 1024).toFixed(0)} KB)`;
      if (target === "form") {
        setCbProofFileId(json.file.id);
        setCbProofLabel(label);
      } else {
        setCbModalProofFileId(json.file.id);
        setCbModalProofLabel(label);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Upload failed";
      if (target === "form") setSubmitError(msg);
      else setCbModalError(msg);
    } finally {
      if (target === "form") setUploadingCbProof(false);
      else setUploadingCbModalProof(false);
    }
  };

  const discardDraftFile = async (fileId: string, which: "receipt" | "formProof" | "modalProof") => {
    try {
      await fetch(`/api/files/${encodeURIComponent(fileId)}`, { method: "DELETE" });
    } catch {
      // Best-effort cleanup
    }
    if (which === "receipt") {
      setReceiptFileId(null);
      setReceiptLabel(null);
    } else if (which === "formProof") {
      setCbProofFileId(null);
      setCbProofLabel(null);
    } else {
      setCbModalProofFileId(null);
      setCbModalProofLabel(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setSubmitError(null);
    setSubmitSuccess(null);

    try {
      const payload: Record<string, unknown> = {
        occurredAtInput,
        currencyCode,
        accountId,
        merchantId,
        traderId,
        utr,
        senderName,
        receiverName,
        grossAmount: grossAmount.trim(),
        status,
        reconciliationTag,
        receiptFileId,
        idempotencyKey: idempKey,
      };

      if (isAdmin) {
        payload.merchantPctOverride = merchantPct || null;
        payload.merchantFlatOverride = merchantFlat || null;
        payload.traderPctOverride = traderPct || null;
        payload.traderFlatOverride = traderFlat || null;
        if (useFxOverride && fxOverrideRate.trim()) {
          payload.fxRateOverride = fxOverrideRate.trim();
          payload.fxOverrideReason = fxOverrideReason.trim();
        }
      }

      if (status === "chargeback") {
        payload.disputeAmount = cbAmount.trim() || grossAmount.trim();
        payload.disputePenalty = cbPenalty.trim() || "0";
        payload.disputeDeadline = cbDeadline || null;
        payload.disputeNotes = cbNotes;
        payload.disputeProofFileId = cbProofFileId;
      }

      const res = await fetch("/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as {
        error?: string;
        transaction?: { utr?: string; status?: string };
      };
      if (!res.ok) {
        throw new Error(json.error || "Failed to save transaction");
      }

      // Reset per-transaction details while preserving Sticky Bank & Date/Currency context
      setUtr("");
      setUtrCheck(null);
      setSenderName("");
      setReceiverName("");
      setGrossAmount("");
      setReceiptFileId(null);
      setReceiptLabel(null);
      setCbAmount("");
      setCbPenalty("0");
      setCbNotes("");
      setCbProofFileId(null);
      setCbProofLabel(null);
      setUseFxOverride(false);
      setFxOverrideRate("");
      setFxOverrideReason("");
      if (!keepStickyBank) {
        setAccountId(compatBanks[0]?.id ?? "");
      }
      setIdempKey(crypto.randomUUID());
      setSubmitSuccess(
        `Saved UTR ${json.transaction?.utr ?? ""} (${json.transaction?.status ?? status}).`
      );
      await loadLedger();
    } catch (err) {
      // Preserve form state on error!
      setSubmitError(err instanceof Error ? err.message : "Failed to save transaction");
    } finally {
      setSubmitting(false);
    }
  };

  const handleClearPending = async (txId: string) => {
    setLedgerError(null);
    try {
      const res = await fetch(`/api/transactions/${txId}/clear`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idempotencyKey: crypto.randomUUID() }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Clear failed");
      await loadLedger();
    } catch (err) {
      setLedgerError(err instanceof Error ? err.message : "Clear failed");
    }
  };

  const handleToggleReconcile = async (row: LedgerRow) => {
    setLedgerError(null);
    const nextTag = row.reconciliation_tag === "matched" ? "unmatched" : "matched";
    try {
      const res = await fetch(`/api/transactions/${row.id}/reconcile`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tag: nextTag }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Reconcile failed");
      await loadLedger();
    } catch (err) {
      setLedgerError(err instanceof Error ? err.message : "Reconcile failed");
    }
  };

  const submitVoid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidTarget) return;
    setVoidBusy(true);
    setVoidError(null);
    try {
      if (voidAndRemove) {
        const res = await adminFetch(`/api/transactions/${voidTarget.id}/lifecycle`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "void_and_remove", reason: voidReason }),
        });
        const json = (await res.json()) as { error?: string };
        if (!res.ok) throw new Error(json.error || "Void & remove failed");
      } else {
        const res = await adminFetch(`/api/transactions/${voidTarget.id}/void`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            reason: voidReason,
            idempotencyKey: crypto.randomUUID(),
          }),
        });
        const json = (await res.json()) as { error?: string };
        if (!res.ok) throw new Error(json.error || "Void failed");
      }
      setVoidTarget(null);
      setVoidReason("");
      setVoidAndRemove(false);
      await loadLedger();
    } catch (err) {
      setVoidError(err instanceof Error ? err.message : "Void failed");
    } finally {
      setVoidBusy(false);
    }
  };

  const manageTransactionLifecycle = async (
    txId: string,
    action: "remove" | "void_and_remove" | "restore",
    reason?: string
  ) => {
    setTxLifecycleBusyId(txId);
    setLedgerError(null);
    try {
      const res = await adminFetch(`/api/transactions/${encodeURIComponent(txId)}/lifecycle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, reason }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || `Transaction ${action} failed`);
      await loadLedger();
    } catch (err) {
      setLedgerError(err instanceof Error ? err.message : `Transaction ${action} failed`);
    } finally {
      setTxLifecycleBusyId(null);
    }
  };

  const submitRowChargeback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cbTarget) return;
    setCbModalBusy(true);
    setCbModalError(null);
    try {
      const res = await fetch("/api/disputes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transactionId: cbTarget.id,
          disputeType: "chargeback",
          amount: cbModalAmt.trim(),
          penaltyFee: cbModalPenalty.trim() || "0",
          responseDeadline: cbModalDeadline || null,
          notes: cbModalNotes,
          proofFileId: cbModalProofFileId,
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Chargeback failed");
      setCbTarget(null);
      setCbModalProofFileId(null);
      setCbModalProofLabel(null);
      await loadLedger();
    } catch (err) {
      setCbModalError(err instanceof Error ? err.message : "Chargeback failed");
    } finally {
      setCbModalBusy(false);
    }
  };

  if (bootError) return <ErrorBanner message={bootError} onRetry={loadBootstrap} />;
  if (!boot) return <DataEntrySkeleton />;

  const missingFxBlocked =
    currencyCode !== "USDT" &&
    !useFxOverride &&
    fxState !== null &&
    !fxState.has_rate;

  const duplicateBlocksSubmit =
    Boolean(utrCheck?.exists) &&
    !(status === "chargeback" && utrCheck?.existingStatus === "cleared");

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-teal-700">
            High-Speed Operations · Business Timezone {boot.timezone}
          </p>
          <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">
            Data Entry &amp; Transaction Ledger
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isAdmin ? (
            <div
              role="tablist"
              aria-label="Data Entry Workspace Mode"
              className="inline-flex rounded-xl border border-slate-200 bg-slate-100/80 p-1 gap-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={entryWorkspace === "entry"}
                onClick={() => setEntryWorkspace("entry")}
                className={`min-h-[38px] rounded-lg px-3.5 text-xs font-semibold transition-colors ${
                  entryWorkspace === "entry"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Data Entry &amp; Ledger
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={entryWorkspace === "commissions"}
                onClick={() => setEntryWorkspace("commissions")}
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-colors ${
                  entryWorkspace === "commissions"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Users className="h-3.5 w-3.5 text-teal-700" />
                Commission
              </button>
            </div>
          ) : null}
          {entryWorkspace === "entry" ? (
            <button
              type="button"
              onClick={() => {
                setReconcileError(null);
                setReconcileOpen(true);
              }}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-slate-900 px-4 text-xs font-semibold text-white shadow-xs hover:bg-slate-800"
            >
              <Wand2 className="h-4 w-4 text-teal-300" />
              Auto-Reconcile Statement
            </button>
          ) : null}
        </div>
      </div>

      {isAdmin && entryWorkspace === "commissions" ? (
        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Commission Schedules (Merchant &amp; Trader)
              </h2>
              <p className="text-xs text-slate-500">
                Manage default fee schedules for each currency directly inside Data Entry. Two separate tabs isolate Merchant vs Trader commissions cleanly.
              </p>
            </div>
            <button
              type="button"
              onClick={() => openCommModal(undefined, commissionRoleTab)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-teal-600 px-4 text-xs font-semibold text-white hover:bg-teal-700"
            >
              <Plus className="h-4 w-4" />
              {commissionRoleTab === "merchant" ? "Add Merchant Commission" : "Add Trader Commission"}
            </button>
          </div>

          <div
            role="tablist"
            aria-label="Data Entry Commission Tabs"
            className="inline-flex rounded-xl border border-slate-200 bg-slate-100/80 p-1 gap-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={commissionRoleTab === "merchant"}
              onClick={() => setCommissionRoleTab("merchant")}
              className={`min-h-[38px] rounded-lg px-4 text-xs font-semibold transition-colors ${
                commissionRoleTab === "merchant"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Merchant Commission (
              {(boot.entities as EntityAdmin[]).filter((e) => e.role === "merchant").length}
              )
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={commissionRoleTab === "trader"}
              onClick={() => setCommissionRoleTab("trader")}
              className={`min-h-[38px] rounded-lg px-4 text-xs font-semibold transition-colors ${
                commissionRoleTab === "trader"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Trader / Commission (
              {(boot.entities as EntityAdmin[]).filter((e) => e.role === "trader").length}
              )
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {(boot.entities as EntityAdmin[])
              .filter((e) => e.role === commissionRoleTab)
              .map((ent) => (
                <div
                  key={ent.id}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-bold text-slate-900">{ent.name}</p>
                      <div className="mt-1 flex items-center gap-1.5">
                        <span className="rounded bg-teal-50 px-2 py-0.5 text-[10px] font-bold text-teal-800">
                          {ent.currency_code}
                        </span>
                        <StatusBadge value={ent.is_active ? "active" : "inactive"} />
                      </div>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs tabular-nums">
                    <div>
                      <p className="text-[10px] text-slate-500 uppercase">Rate %</p>
                      <p className="font-bold text-slate-900">{ent.commission_pct}%</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-slate-500 uppercase">Flat Fee</p>
                      <p className="font-bold text-slate-900">
                        {ent.flat_fee} {ent.currency_code}
                      </p>
                    </div>
                    {ent.role === "merchant" ? (
                      <div className="col-span-2 border-t border-slate-100 pt-1.5 flex items-center justify-between text-[11px]">
                        <span className="text-slate-500">Rolling Reserve:</span>
                        <strong className="text-slate-800">{ent.rolling_reserve_pct}%</strong>
                      </div>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => openCommModal(ent)}
                      className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      Edit Rate
                    </button>
                    {ent.is_active ? (
                      <button
                        type="button"
                        onClick={() => {
                          setCurrencyCode(ent.currency_code);
                          if (ent.role === "merchant") setMerchantId(ent.id);
                          else setTraderId(ent.id);
                          setEntryWorkspace("entry");
                        }}
                        className="inline-flex min-h-[34px] items-center rounded-lg bg-teal-600 px-3 text-xs font-semibold text-white hover:bg-teal-700"
                      >
                        Use in Quick Entry
                      </button>
                    ) : null}
                  </div>
                </div>
              ))}
          </div>
        </section>
      ) : null}

      {entryWorkspace === "entry" ? (
        <>

      {anomalies.length > 0 ? (
        <section className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-bold text-amber-950">
              <Sparkles className="h-4 w-4 text-amber-700" />
              AI Fraud &amp; Duplicate Velocity Alerts ({anomalies.length})
            </span>
            <span className="text-[11px] text-amber-900">
              Click any UTR to filter ledger
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {anomalies.slice(0, 5).map((a) => (
              <button
                key={a.txId}
                type="button"
                onClick={() => {
                  setPage(1);
                  setSearchQ(a.utr);
                }}
                className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-amber-100/60"
              >
                <strong className="font-mono">{a.utr}</strong> ({a.gross_amount} {a.currency_code}) ·{" "}
                <span className={a.severity === "high" ? "text-rose-700 font-bold" : "text-amber-800"}>
                  {a.reasons[0]}
                </span>
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {/* Quick Entry Form + Live Calculation Preview */}
      <section id="quick-entry-form" className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <form
          onSubmit={handleSubmit}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !submitting) {
              e.currentTarget.requestSubmit();
            }
          }}
          className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-4 sm:p-5 xl:col-span-8"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <h2 className="text-sm font-bold text-slate-900">Quick Entry Form</h2>
            <span className="text-xs text-slate-500 tabular-nums">
              Resolved Business Date: <strong>{currentBusinessDate}</strong> · Ctrl+Enter to save
            </span>
          </div>

          {submitError ? (
            <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
              {submitError}
            </div>
          ) : null}
          {submitSuccess ? (
            <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-900">
              {submitSuccess}
            </div>
          ) : null}

          {/* Date, Currency, Applied FX */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="tx-datetime" className="block text-xs font-semibold text-slate-700">
                Date & Time ({boot.timezone})
              </label>
              <input
                id="tx-datetime"
                type="datetime-local"
                required
                value={occurredAtInput}
                onChange={(e) => setOccurredAtInput(e.target.value)}
                className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>

            <div>
              <label htmlFor="tx-currency" className="block text-xs font-semibold text-slate-700">
                Currency
              </label>
              <select
                id="tx-currency"
                value={currencyCode}
                onChange={(e) => setCurrencyCode(e.target.value)}
                className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm font-semibold"
              >
                {boot.currencies.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} — {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700">
                  Daily FX (1 USDT = X {currencyCode})
                </span>
                {isAdmin && currencyCode !== "USDT" ? (
                  <label className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useFxOverride}
                      onChange={(e) => setUseFxOverride(e.target.checked)}
                    />
                    Override
                  </label>
                ) : null}
              </div>

              {useFxOverride && isAdmin ? (
                <div className="mt-1 space-y-1.5">
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    aria-label="Manual FX Override Rate"
                    value={fxOverrideRate}
                    onChange={(e) => setFxOverrideRate(e.target.value)}
                    placeholder="Manual rate"
                    className="w-full min-h-[44px] rounded-xl border border-indigo-300 bg-indigo-50/40 px-3 text-sm tabular-nums"
                  />
                  <input
                    type="text"
                    required
                    aria-label="Manual FX Override Reason"
                    value={fxOverrideReason}
                    onChange={(e) => setFxOverrideReason(e.target.value)}
                    placeholder="Override reason (required)"
                    className="w-full min-h-[38px] rounded-lg border border-indigo-300 px-3 text-xs"
                  />
                </div>
              ) : (
                <div className="mt-1 flex min-h-[44px] items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm tabular-nums">
                  {fxState?.has_rate ? (
                    <>
                      <span className="font-bold text-slate-900">
                        {formatFxRate(fxState.rate_to_usdt)} {currencyCode}
                      </span>
                      {fxState.is_fallback ? (
                        <StatusBadge
                          value="fallback"
                          label={`Fallback (${fxState.source_date})`}
                        />
                      ) : (
                        <span className="text-[11px] font-medium text-emerald-700">Exact</span>
                      )}
                    </>
                  ) : (
                    <span className="text-xs font-semibold text-rose-700">
                      Missing FX rate for {currencyCode}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          {missingFxBlocked ? (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-900"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
              No daily FX rate or prior fallback exists for {currencyCode} on or before {currentBusinessDate}. Posting is blocked until an Admin sets a rate in Bank &rarr; Daily FX Manager.
            </div>
          ) : null}

          {fxState?.is_fallback && !useFxOverride ? (
            <div className="flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs text-amber-950">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
              Today&apos;s exact FX rate for {currencyCode} ({currentBusinessDate}) is missing. Falling back to {fxState.source_date} rate ({formatFxRate(fxState.rate_to_usdt)}). Records will be flagged until today&apos;s rate is added.
            </div>
          ) : null}

          {selectedBank ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-slate-700">Active Bank:</span>
                <span className="font-bold text-slate-900">
                  {selectedBank.bank_name || selectedBank.name}
                </span>
                <span className="rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-bold text-teal-800">
                  {selectedBank.currency_code}
                </span>
                {selectedBank.ifsc_code ? (
                  <span className="font-mono text-[11px] text-slate-500">
                    IFSC: {selectedBank.ifsc_code}
                  </span>
                ) : null}
              </div>
              <div className="tabular-nums text-[11px] font-semibold text-slate-700">
                Balance: {formatMoney(selectedBank.live_balance, currencyScale, selectedBank.currency_code)}
                {Number(selectedBank.daily_limit ?? "0") > 0
                  ? ` · Daily Used: ${formatMoney(
                      selectedBank.daily_used_today ?? "0",
                      currencyScale,
                      selectedBank.currency_code
                    )} / ${formatMoney(
                      selectedBank.daily_limit ?? "0",
                      currencyScale,
                      selectedBank.currency_code
                    )}`
                  : " · Daily Limit: Unlimited"}
              </div>
            </div>
          ) : null}

          {recentEntityPairs.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold text-slate-500">Quick Pairs:</span>
              {recentEntityPairs.map((p) => (
                <button
                  key={`${p.merchantId}:${p.traderId}`}
                  type="button"
                  onClick={() => {
                    setMerchantId(p.merchantId);
                    setTraderId(p.traderId);
                  }}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    merchantId === p.merchantId && traderId === p.traderId
                      ? "border-teal-500 bg-teal-50 text-teal-900 font-semibold"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {p.merchantName} &harr; {p.traderName}
                </button>
              ))}
            </div>
          ) : null}

          {/* Bank (with Keep Sticky), Merchant, Trader */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <div className="flex items-center justify-between">
                <label htmlFor="tx-bank" className="text-xs font-semibold text-slate-700">
                  Bank / Wallet ({currencyCode})
                </label>
                <label className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={keepStickyBank}
                    onChange={(e) => setKeepStickyBank(e.target.checked)}
                  />
                  Keep Sticky
                </label>
              </div>
              <select
                id="tx-bank"
                required
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
              >
                {compatBanks.length === 0 ? (
                  <option value="">No active {currencyCode} account</option>
                ) : null}
                {compatBanks.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.live_balance})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="tx-merchant" className="block text-xs font-semibold text-slate-700">
                Merchant ({currencyCode})
              </label>
              <select
                id="tx-merchant"
                required
                value={merchantId}
                onChange={(e) => setMerchantId(e.target.value)}
                className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
              >
                {compatMerchants.length === 0 ? (
                  <option value="">No active {currencyCode} merchant</option>
                ) : null}
                {compatMerchants.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="tx-trader" className="block text-xs font-semibold text-slate-700">
                Trader / PSP ({currencyCode})
              </label>
              <select
                id="tx-trader"
                required
                value={traderId}
                onChange={(e) => setTraderId(e.target.value)}
                className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
              >
                {compatTraders.length === 0 ? (
                  <option value="">No active {currencyCode} trader</option>
                ) : null}
                {compatTraders.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Admin-only Fee Overrides */}
          {isAdmin ? (
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-4">
              <div>
                <label htmlFor="tx-m-pct" className="block text-[11px] font-semibold text-slate-600">
                  Merchant %
                </label>
                <input
                  id="tx-m-pct"
                  type="text"
                  inputMode="decimal"
                  value={merchantPct}
                  onChange={(e) => setMerchantPct(e.target.value)}
                  className="mt-1 w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="tx-m-flat" className="block text-[11px] font-semibold text-slate-600">
                  Merchant Flat
                </label>
                <input
                  id="tx-m-flat"
                  type="text"
                  inputMode="decimal"
                  value={merchantFlat}
                  onChange={(e) => setMerchantFlat(e.target.value)}
                  className="mt-1 w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="tx-t-pct" className="block text-[11px] font-semibold text-slate-600">
                  Trader %
                </label>
                <input
                  id="tx-t-pct"
                  type="text"
                  inputMode="decimal"
                  value={traderPct}
                  onChange={(e) => setTraderPct(e.target.value)}
                  className="mt-1 w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="tx-t-flat" className="block text-[11px] font-semibold text-slate-600">
                  Trader Flat
                </label>
                <input
                  id="tx-t-flat"
                  type="text"
                  inputMode="decimal"
                  value={traderFlat}
                  onChange={(e) => setTraderFlat(e.target.value)}
                  className="mt-1 w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs tabular-nums"
                />
              </div>
            </div>
          ) : null}

          {/* Sender, Receiver, UTR, Gross Amount */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="tx-utr" className="block text-xs font-semibold text-slate-700">
                UTR / Reference No. (Leading zeros preserved)
              </label>
              <input
                id="tx-utr"
                type="text"
                required
                value={utr}
                onChange={(e) => setUtr(e.target.value)}
                placeholder="000125"
                className={`mt-1 w-full min-h-[44px] rounded-xl border px-3 text-sm font-mono ${
                  duplicateBlocksSubmit ? "border-rose-400 bg-rose-50" : "border-slate-300"
                }`}
              />
              {utrCheck?.exists ? (
                <p
                  data-testid="utr-duplicate-warning"
                  className={`mt-1 text-[11px] font-semibold ${
                    status === "chargeback" && utrCheck.existingStatus === "cleared"
                      ? "text-amber-700"
                      : "text-rose-700"
                  }`}
                >
                  {status === "chargeback" && utrCheck.existingStatus === "cleared"
                    ? `UTR ${utrCheck.normalizedUtr} exists as Cleared — submitting will link the chargeback directly.`
                    : `Duplicate UTR detected: ${utrCheck.normalizedUtr} already exists (${utrCheck.existingStatus}).`}
                </p>
              ) : null}
            </div>

            <div>
              <label htmlFor="tx-gross" className="block text-xs font-semibold text-slate-700">
                Gross Amount ({currencyCode})
              </label>
              <input
                id="tx-gross"
                type="text"
                inputMode="decimal"
                required
                value={grossAmount}
                onChange={(e) => setGrossAmount(e.target.value)}
                placeholder="10000"
                className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm font-semibold tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="tx-sender" className="block text-xs font-semibold text-slate-700">
                Sender Name
              </label>
              <input
                id="tx-sender"
                type="text"
                required
                value={senderName}
                onChange={(e) => setSenderName(e.target.value)}
                placeholder="Sender legal / payer name"
                className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>

            <div>
              <label htmlFor="tx-receiver" className="block text-xs font-semibold text-slate-700">
                Receiver Name
              </label>
              <input
                id="tx-receiver"
                type="text"
                required
                value={receiverName}
                onChange={(e) => setReceiverName(e.target.value)}
                placeholder="Beneficiary / account holder"
                className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
          </div>

          {/* Status, Reconciliation Tag, Optional Receipt */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="tx-status" className="block text-xs font-semibold text-slate-700">
                Status
              </label>
              <select
                id="tx-status"
                value={status}
                onChange={(e) =>
                  setStatus(e.target.value as "cleared" | "pending" | "chargeback")
                }
                className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
              >
                <option value="cleared">Cleared (Posts immediately)</option>
                <option value="pending">Pending (No balance impact)</option>
                <option value="chargeback">Chargeback (Links or Posts+Reverses)</option>
              </select>
            </div>

            <div>
              <label htmlFor="tx-tag" className="block text-xs font-semibold text-slate-700">
                Reconciliation Tag
              </label>
              <select
                id="tx-tag"
                value={reconciliationTag}
                onChange={(e) =>
                  setReconciliationTag(e.target.value as "matched" | "unmatched")
                }
                className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
              >
                <option value="unmatched">Unmatched</option>
                <option value="matched">Matched</option>
              </select>
            </div>

            <div>
              <span className="block text-xs font-semibold text-slate-700">
                Receipt / ID Proof (Private)
              </span>
              <div className="mt-1 flex items-center gap-1.5">
                <label className="flex flex-1 min-w-0 min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100">
                  <FileUp className="h-4 w-4 text-teal-700 shrink-0" />
                  <span className="truncate">
                    {uploadingReceipt
                      ? "Compressing..."
                      : receiptLabel || "Attach JPEG/PNG/WebP/PDF"}
                  </span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,application/pdf"
                    onChange={(e) => handleReceiptSelect(e.target.files?.[0] ?? null)}
                    className="hidden"
                  />
                </label>
                {receiptFileId ? (
                  <button
                    type="button"
                    onClick={() => discardDraftFile(receiptFileId, "receipt")}
                    aria-label="Remove receipt attachment"
                    className="min-h-[44px] rounded-xl border border-slate-300 px-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                  >
                    <X className="h-4 w-4" />
                  </button>
                ) : null}
              </div>
            </div>
          </div>

          {status === "chargeback" ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3.5 space-y-3">
              <p className="text-xs font-bold text-rose-900">
                Direct Chargeback Details (Links existing Cleared UTR or atomically clears + reverses new UTR)
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-[11px] font-semibold text-rose-900">
                    Dispute Amount (defaults to Gross)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={cbAmount}
                    onChange={(e) => setCbAmount(e.target.value)}
                    placeholder={grossAmount || "1000"}
                    className="mt-1 w-full min-h-[40px] rounded-lg border border-rose-200 bg-white px-2.5 text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-rose-900">
                    Penalty Fee
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={cbPenalty}
                    onChange={(e) => setCbPenalty(e.target.value)}
                    className="mt-1 w-full min-h-[40px] rounded-lg border border-rose-200 bg-white px-2.5 text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-rose-900">
                    Response Deadline
                  </label>
                  <input
                    type="date"
                    value={cbDeadline}
                    onChange={(e) => setCbDeadline(e.target.value)}
                    className="mt-1 w-full min-h-[40px] rounded-lg border border-rose-200 bg-white px-2.5 text-xs"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  value={cbNotes}
                  onChange={(e) => setCbNotes(e.target.value)}
                  placeholder="Dispute reason / notes"
                  className="w-full min-h-[40px] rounded-lg border border-rose-200 bg-white px-3 text-xs"
                />
                <div className="flex items-center gap-1.5">
                  <label className="flex flex-1 min-w-0 min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-rose-300 bg-white px-3 text-xs font-medium text-rose-900 hover:bg-rose-50">
                    <FileUp className="h-4 w-4 shrink-0" />
                    <span className="truncate">
                      {uploadingCbProof ? "Uploading..." : cbProofLabel || "Attach Dispute Proof (Optional)"}
                    </span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,application/pdf"
                      onChange={(e) => handleDisputeProofSelect(e.target.files?.[0] ?? null, "form")}
                      className="hidden"
                    />
                  </label>
                  {cbProofFileId ? (
                    <button
                      type="button"
                      onClick={() => discardDraftFile(cbProofFileId, "formProof")}
                      aria-label="Remove dispute proof"
                      className="min-h-[40px] rounded-lg border border-rose-300 bg-white px-2.5 text-rose-700 hover:bg-rose-100"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}

          <div className="pt-1 flex justify-end">
            <button
              type="submit"
              disabled={
                submitting ||
                uploadingReceipt ||
                uploadingCbProof ||
                missingFxBlocked ||
                !accountId ||
                !merchantId ||
                !traderId
              }
              className="w-full sm:w-auto min-h-[48px] rounded-xl bg-teal-600 px-6 text-sm font-semibold text-white shadow-xs hover:bg-teal-700 disabled:opacity-50"
            >
              {submitting ? "Saving Transaction..." : "Save Transaction"}
            </button>
          </div>
        </form>

        {/* Live Calculation Preview Panel (Role-Restricted) */}
        <aside className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5 xl:col-span-4 space-y-4">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-sm font-bold text-slate-900">
              Live Calculation Preview
            </h2>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {isAdmin
                ? "Admin Full Breakdown (Round Half Up at posting precision)"
                : "Operator Settlement Preview (Margins & Trader Costs restricted)"}
            </p>
          </div>

          {isAdmin ? (
            instantAdminCalc ? (
              <dl className="space-y-2.5 text-xs tabular-nums" data-testid="calc-preview">
                <div className="flex justify-between">
                  <dt className="text-slate-600">Gross Amount</dt>
                  <dd className="font-semibold text-slate-900">
                    {formatMoney(instantAdminCalc.grossAmount, currencyScale, currencyCode)}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-600">Merchant Fee</dt>
                  <dd className="font-semibold text-slate-900" data-testid="preview-merchant-fee">
                    {formatMoney(instantAdminCalc.merchantFee, currencyScale, currencyCode)}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-600">Trader Cost</dt>
                  <dd className="font-semibold text-slate-900" data-testid="preview-trader-cost">
                    {formatMoney(instantAdminCalc.traderCost, currencyScale, currencyCode)}
                  </dd>
                </div>
                <div className="flex justify-between border-t border-slate-100 pt-2">
                  <dt className="font-semibold text-slate-700">Local Net Profit</dt>
                  <dd
                    data-testid="preview-local-profit"
                    className={`font-bold ${
                      Number(instantAdminCalc.localNetProfit) < 0
                        ? "text-rose-700"
                        : "text-teal-700"
                    }`}
                  >
                    {formatMoney(instantAdminCalc.localNetProfit, currencyScale, currencyCode)}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="font-semibold text-slate-700">Net Merchant Settlement</dt>
                  <dd className="font-bold text-slate-900" data-testid="preview-net-settlement">
                    {formatMoney(
                      instantAdminCalc.netMerchantSettlement,
                      currencyScale,
                      currencyCode
                    )}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-600">Effective Spread %</dt>
                  <dd className="font-semibold text-slate-900" data-testid="preview-spread">
                    {instantAdminCalc.effectiveSpreadPct}%
                  </dd>
                </div>
                <div className="flex justify-between border-t border-slate-100 pt-2">
                  <dt className="font-semibold text-slate-700">USDT Net Profit</dt>
                  <dd className="font-bold text-teal-700" data-testid="preview-usdt-profit">
                    {formatMoney(instantAdminCalc.usdtNetProfit, 6, "USDT")}
                  </dd>
                </div>
                {serverPreview?.has_rate ? (
                  <p className="text-[11px] text-slate-400 pt-1">
                    Server verified: Net {serverPreview.net_merchant_settlement} · Profit{" "}
                    {serverPreview.usdt_net_profit} USDT
                  </p>
                ) : null}
              </dl>
            ) : (
              <p className="text-xs text-slate-500">
                Enter a valid Gross Amount and ensure an FX rate exists to preview fees and profit.
              </p>
            )
          ) : serverPreview?.has_rate ? (
            <dl className="space-y-2.5 text-xs tabular-nums" data-testid="staff-calc-preview">
              <div className="flex justify-between">
                <dt className="text-slate-600">Applied Daily FX</dt>
                <dd className="font-semibold text-slate-900">
                  {formatFxRate(serverPreview.applied_fx_rate)} {currencyCode}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">USDT Gross Equivalent</dt>
                <dd className="font-semibold text-slate-900">
                  {formatMoney(serverPreview.usdt_gross, 6, "USDT")}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">Merchant Fee</dt>
                <dd className="font-semibold text-slate-900">
                  {formatMoney(serverPreview.merchant_fee, currencyScale, currencyCode)}
                </dd>
              </div>
              <div className="flex justify-between border-t border-slate-100 pt-2">
                <dt className="font-semibold text-slate-700">Net Merchant Settlement</dt>
                <dd className="font-bold text-slate-900">
                  {formatMoney(
                    serverPreview.net_merchant_settlement,
                    currencyScale,
                    currencyCode
                  )}
                </dd>
              </div>
            </dl>
          ) : (
            <p className="text-xs text-slate-500">
              {serverPreview?.error ||
                "Enter Gross Amount to preview Merchant settlement via server fee defaults."}
            </p>
          )}
        </aside>
      </section>

      {/* Searchable Transaction Ledger */}
      <section id="ledger-feed" className="rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="sticky top-0 z-10 border-b border-slate-200 bg-white/95 backdrop-blur p-4 space-y-3 rounded-t-xl">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900">
              Searchable Transaction Ledger ({totalCount})
            </h2>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setPage(1);
                  setFilterStatus((s) => (s === "pending" ? "" : "pending"));
                }}
                className={`min-h-[32px] rounded-lg px-2.5 text-[11px] font-semibold transition-colors ${
                  filterStatus === "pending"
                    ? "bg-amber-600 text-white"
                    : "border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
                }`}
              >
                Pending Queue
              </button>
              <button
                type="button"
                onClick={() => {
                  setPage(1);
                  setFilterTag((t) => (t === "unmatched" ? "" : "unmatched"));
                }}
                className={`min-h-[32px] rounded-lg px-2.5 text-[11px] font-semibold transition-colors ${
                  filterTag === "unmatched"
                    ? "bg-slate-900 text-white"
                    : "border border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100"
                }`}
              >
                Unmatched Queue
              </button>
              {(searchQ || filterCurrency || filterStatus || filterTag || filterFrom || filterTo) ? (
                <button
                  type="button"
                  onClick={() => {
                    setPage(1);
                    setSearchQ("");
                    setFilterCurrency("");
                    setFilterStatus("");
                    setFilterTag("");
                    setFilterFrom("");
                    setFilterTo("");
                  }}
                  className="min-h-[32px] rounded-lg border border-slate-300 px-2.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                >
                  Clear Filters
                </button>
              ) : null}
              {isAdmin ? (
                <label className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showRemovedTx}
                    onChange={(e) => {
                      setPage(1);
                      setShowRemovedTx(e.target.checked);
                    }}
                  />
                  Show Removed
                </label>
              ) : null}
              <button
                type="button"
                onClick={() => void loadLedger()}
                title="Refresh ledger"
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-300 px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
              >
                <RefreshCw className="h-3 w-3" />
                Refresh
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-6">
            <div className="relative lg:col-span-2">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-3" />
              <input
                type="search"
                value={searchQ}
                onChange={(e) => {
                  setPage(1);
                  setSearchQ(e.target.value);
                }}
                placeholder="Search UTR, sender, receiver, amount, merchant..."
                className="w-full min-h-[42px] rounded-xl border border-slate-300 pl-9 pr-3 text-xs"
              />
            </div>

            <select
              value={filterCurrency}
              onChange={(e) => {
                setPage(1);
                setFilterCurrency(e.target.value);
              }}
              className="min-h-[42px] rounded-xl border border-slate-300 px-3 text-xs"
            >
              <option value="">All Currencies</option>
              {boot.currencies.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code}
                </option>
              ))}
            </select>

            <select
              value={filterStatus}
              onChange={(e) => {
                setPage(1);
                setFilterStatus(e.target.value);
              }}
              className="min-h-[42px] rounded-xl border border-slate-300 px-3 text-xs"
            >
              <option value="">All Statuses</option>
              <option value="cleared">Cleared</option>
              <option value="pending">Pending</option>
              <option value="chargeback">Chargeback</option>
              <option value="voided">Voided</option>
            </select>

            <select
              value={filterTag}
              onChange={(e) => {
                setPage(1);
                setFilterTag(e.target.value);
              }}
              className="min-h-[42px] rounded-xl border border-slate-300 px-3 text-xs"
            >
              <option value="">All Recon Tags</option>
              <option value="matched">Matched</option>
              <option value="unmatched">Unmatched</option>
            </select>

            <div className="flex gap-1.5">
              <input
                type="date"
                aria-label="Filter Date From"
                value={filterFrom}
                onChange={(e) => {
                  setPage(1);
                  setFilterFrom(e.target.value);
                }}
                className="w-1/2 min-h-[42px] rounded-xl border border-slate-300 px-2 text-[11px]"
              />
              <input
                type="date"
                aria-label="Filter Date To"
                value={filterTo}
                onChange={(e) => {
                  setPage(1);
                  setFilterTo(e.target.value);
                }}
                className="w-1/2 min-h-[42px] rounded-xl border border-slate-300 px-2 text-[11px]"
              />
            </div>
          </div>
        </div>

        {ledgerError ? (
          <div className="p-4">
            <ErrorBanner message={ledgerError} onRetry={loadLedger} />
          </div>
        ) : null}

        {ledgerLoading && rows.length === 0 ? (
          <div className="p-4">
            <LoadingPanel label="Searching transactions..." />
          </div>
        ) : rows.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="No Transactions Found"
              description="Submit a transaction above or clear active filters."
            />
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                  <tr>
                    <th className="px-4 py-3">Date & UTR</th>
                    <th className="px-3 py-3">Parties & Bank</th>
                    <th className="px-3 py-3 text-right">Gross</th>
                    <th className="px-3 py-3 text-right">Net Settle</th>
                    {isAdmin ? <th className="px-3 py-3 text-right">Profit (USDT)</th> : null}
                    <th className="px-3 py-3">Status & FX</th>
                    <th className="px-4 py-3 text-right">Row Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((r) => {
                    const adminRow = isAdmin ? (r as AdminTransactionRow) : null;
                    const rowScale = scaleMap[r.currency_code] ?? 2;
                    return (
                      <tr key={r.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-bold text-slate-900">{r.utr}</span>
                            <button
                              type="button"
                              onClick={() => copyUtr(r.utr)}
                              aria-label={`Copy UTR ${r.utr}`}
                              title="Copy UTR"
                              className="inline-flex h-5 w-5 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                            >
                              {copiedUtr === r.utr ? (
                                <Check className="h-3 w-3 text-emerald-600" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                            </button>
                            {r.receipt_file_id ? (
                              <span title={r.receipt_can_view ? "Private receipt attached" : "Receipt uploaded by another team member"}>
                                <Paperclip className={`h-3 w-3 ${r.receipt_can_view ? "text-teal-700" : "text-slate-400"}`} />
                              </span>
                            ) : null}
                          </div>
                          <p className="text-[11px] text-slate-500 tabular-nums">
                            {r.business_date}
                          </p>
                        </td>
                        <td className="px-3 py-3">
                          <p className="font-semibold text-slate-800">
                            {r.merchant_name} &larr; {r.sender_name}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {r.trader_name} · {r.account_name} · To: {r.receiver_name}
                          </p>
                        </td>
                        <td className="px-3 py-3 text-right font-bold tabular-nums">
                          {formatMoney(r.gross_amount, rowScale, r.currency_code)}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">
                          {formatMoney(r.net_merchant_settlement, rowScale, r.currency_code)}
                        </td>
                        {isAdmin && adminRow ? (
                          <td className="px-3 py-3 text-right font-semibold text-teal-700 tabular-nums">
                            {formatMoney(adminRow.usdt_net_profit, 6, "USDT")}
                            <div className="text-[10px] text-slate-500">
                              Local {formatMoney(adminRow.local_net_profit, rowScale, r.currency_code)}
                            </div>
                          </td>
                        ) : null}
                        <td className="px-3 py-3">
                          <div className="flex flex-wrap gap-1">
                            <StatusBadge value={r.status} />
                            <button
                              type="button"
                              onClick={() => handleToggleReconcile(r)}
                              title="Click to toggle Matched / Unmatched"
                              className="cursor-pointer"
                            >
                              <StatusBadge value={r.reconciliation_tag} />
                            </button>
                            {r.fx_is_fallback ? (
                              <StatusBadge
                                value="fallback"
                                label={`Fallback ${r.fx_source_date}`}
                              />
                            ) : null}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex flex-wrap justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openDetailModal(r)}
                              className="min-h-[34px] rounded-lg border border-slate-200 px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                            >
                              Details
                            </button>
                            {r.status === "pending" ? (
                              <button
                                type="button"
                                onClick={() => handleClearPending(r.id)}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-[11px] font-semibold text-white hover:bg-emerald-700"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Clear
                              </button>
                            ) : null}
                            {r.status === "cleared" ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setCbTarget(r);
                                  setCbModalAmt(r.gross_amount);
                                  setCbModalPenalty("0");
                                  setCbModalDeadline("");
                                  setCbModalNotes("");
                                  setCbModalProofFileId(null);
                                  setCbModalProofLabel(null);
                                  setCbModalError(null);
                                }}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-2.5 text-[11px] font-semibold text-rose-800 hover:bg-rose-100"
                              >
                                <ShieldAlert className="h-3.5 w-3.5" />
                                Chargeback
                              </button>
                            ) : null}
                            {isAdmin && r.status !== "voided" ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setVoidTarget(r);
                                  setVoidReason("");
                                  setVoidError(null);
                                }}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                              >
                                <Ban className="h-3.5 w-3.5" />
                                Void
                              </button>
                            ) : null}
                            {isAdmin && r.status === "pending" && !adminRow?.archived_at ? (
                              <button
                                type="button"
                                disabled={txLifecycleBusyId === r.id}
                                onClick={() =>
                                  manageTransactionLifecycle(
                                    r.id,
                                    "void_and_remove",
                                    "Deleted pending entry by Admin"
                                  )
                                }
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                Delete
                              </button>
                            ) : null}
                            {isAdmin && r.status === "voided" ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => recoverVoidedToForm(r)}
                                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-teal-300 bg-teal-50 px-2.5 text-[11px] font-semibold text-teal-800 hover:bg-teal-100"
                                >
                                  <RotateCcw className="h-3.5 w-3.5" />
                                  Recover
                                </button>
                                {!adminRow?.archived_at ? (
                                  <button
                                    type="button"
                                    disabled={txLifecycleBusyId === r.id}
                                    onClick={() => manageTransactionLifecycle(r.id, "remove")}
                                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                    Remove
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={txLifecycleBusyId === r.id}
                                    onClick={() => manageTransactionLifecycle(r.id, "restore")}
                                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 text-[11px] font-semibold text-emerald-800"
                                  >
                                    Restore View
                                  </button>
                                )}
                              </>
                            ) : null}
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
              {rows.map((r) => (
                <div key={r.id} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-sm font-bold text-slate-900">{r.utr}</span>
                        <button
                          type="button"
                          onClick={() => copyUtr(r.utr)}
                          aria-label={`Copy UTR ${r.utr}`}
                          className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-slate-100"
                        >
                          {copiedUtr === r.utr ? (
                            <Check className="h-3.5 w-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                      <p className="text-xs text-slate-500 tabular-nums">
                        {r.business_date} · {r.merchant_name}
                      </p>
                    </div>
                    <div className="text-right tabular-nums">
                      <p className="text-sm font-bold text-slate-900">
                        {formatMoney(r.gross_amount, scaleMap[r.currency_code] ?? 2, r.currency_code)}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Settle: {formatMoney(r.net_merchant_settlement, scaleMap[r.currency_code] ?? 2)}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <StatusBadge value={r.status} />
                    <button type="button" onClick={() => handleToggleReconcile(r)}>
                      <StatusBadge value={r.reconciliation_tag} />
                    </button>
                    {r.fx_is_fallback ? <StatusBadge value="fallback" /> : null}
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => openDetailModal(r)}
                      className="min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs font-medium text-slate-700"
                    >
                      Details
                    </button>
                    {r.status === "pending" ? (
                      <button
                        type="button"
                        onClick={() => handleClearPending(r.id)}
                        className="min-h-[40px] flex-1 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white"
                      >
                        Clear Pending
                      </button>
                    ) : null}
                    {r.status === "cleared" ? (
                      <button
                        type="button"
                        onClick={() => {
                          setCbTarget(r);
                          setCbModalAmt(r.gross_amount);
                          setCbModalPenalty("0");
                          setCbModalDeadline("");
                          setCbModalNotes("");
                          setCbModalProofFileId(null);
                          setCbModalProofLabel(null);
                          setCbModalError(null);
                        }}
                        className="min-h-[40px] flex-1 rounded-lg border border-rose-300 bg-rose-50 px-3 text-xs font-semibold text-rose-800"
                      >
                        Mark Chargeback
                      </button>
                    ) : null}
                    {isAdmin && r.status !== "voided" ? (
                      <button
                        type="button"
                        onClick={() => {
                          setVoidTarget(r);
                          setVoidReason("");
                          setVoidError(null);
                        }}
                        className="min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs font-medium text-slate-700"
                      >
                        Void
                      </button>
                    ) : null}
                    {isAdmin && r.status === "pending" && !(r as AdminTransactionRow).archived_at ? (
                      <button
                        type="button"
                        disabled={txLifecycleBusyId === r.id}
                        onClick={() =>
                          manageTransactionLifecycle(
                            r.id,
                            "void_and_remove",
                            "Deleted pending entry by Admin"
                          )
                        }
                        className="min-h-[40px] rounded-lg border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700"
                      >
                        Delete
                      </button>
                    ) : null}
                    {isAdmin && r.status === "voided" ? (
                      <>
                        <button
                          type="button"
                          onClick={() => recoverVoidedToForm(r)}
                          className="min-h-[40px] rounded-lg border border-teal-300 bg-teal-50 px-3 text-xs font-semibold text-teal-800"
                        >
                          Recover
                        </button>
                        {!(r as AdminTransactionRow).archived_at ? (
                          <button
                            type="button"
                            disabled={txLifecycleBusyId === r.id}
                            onClick={() => manageTransactionLifecycle(r.id, "remove")}
                            className="min-h-[40px] rounded-lg border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700"
                          >
                            Remove
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={txLifecycleBusyId === r.id}
                            onClick={() => manageTransactionLifecycle(r.id, "restore")}
                            className="min-h-[40px] rounded-lg border border-emerald-300 bg-emerald-50 px-3 text-xs font-semibold text-emerald-800"
                          >
                            Restore View
                          </button>
                        )}
                      </>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs">
              <span className="text-slate-600 tabular-nums">
                Page {page} · Showing {rows.length} of {totalCount}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                  className="min-h-[38px] rounded-lg border border-slate-300 px-3 font-medium disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={page * 15 >= totalCount}
                  onClick={() => setPage((p) => p + 1)}
                  className="min-h-[38px] rounded-lg border border-slate-300 px-3 font-medium disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          </>
        )}
      </section>
      </>
      ) : null}

      {/* Admin Quick Commission Add/Edit Modal inside Data Entry */}
      {isAdmin && commModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-base font-bold text-slate-900">
                {editingCommEntity
                  ? `Edit ${commRole === "merchant" ? "Merchant" : "Trader"} Commission`
                  : `Add ${commRole === "merchant" ? "Merchant" : "Trader"} Commission`}
              </h2>
              <button type="button" onClick={() => setCommModalOpen(false)} aria-label="Close commission modal">
                <X className="h-4 w-4" />
              </button>
            </div>
            {commError ? (
              <div className="mt-3 rounded-lg bg-rose-50 p-2.5 text-xs text-rose-800">{commError}</div>
            ) : null}
            <form onSubmit={saveCommissionEntity} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700">Entity Name</label>
                <input
                  type="text"
                  required
                  value={commName}
                  onChange={(e) => setCommName(e.target.value)}
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
              {!editingCommEntity ? (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">Role</label>
                    <select
                      value={commRole}
                      onChange={(e) => setCommRole(e.target.value as "merchant" | "trader")}
                      className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
                    >
                      <option value="merchant">Merchant</option>
                      <option value="trader">Trader / PSP</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">Currency</label>
                    <select
                      value={commCurrency}
                      onChange={(e) => setCommCurrency(e.target.value)}
                      className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
                    >
                      {boot.currencies.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.code}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ) : null}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Commission %</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={commPct}
                    onChange={(e) => setCommPct(e.target.value)}
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Flat Fee ({commCurrency})
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={commFlat}
                    onChange={(e) => setCommFlat(e.target.value)}
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                  />
                </div>
              </div>
              {commRole === "merchant" ? (
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Rolling Reserve % (Indicative)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={commReserve}
                    onChange={(e) => setCommReserve(e.target.value)}
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                  />
                </div>
              ) : null}
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={commActive}
                  onChange={(e) => setCommActive(e.target.checked)}
                />
                Active
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCommModalOpen(false)}
                  className="min-h-[40px] rounded-xl border border-slate-300 px-4 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={commSaving}
                  className="min-h-[40px] rounded-xl bg-teal-600 px-5 text-xs font-semibold text-white"
                >
                  {commSaving ? "Saving..." : "Save Commission"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Void Modal (Admin) */}
      {voidTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-base font-bold text-slate-900">
                Void Transaction {voidTarget.utr}
              </h3>
              <button type="button" onClick={() => setVoidTarget(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            {voidError ? (
              <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800">
                {voidError}
              </div>
            ) : null}
            <form onSubmit={submitVoid} className="mt-4 space-y-3">
              <p className="text-xs text-slate-600">
                Financial records are never hard-deleted. Voiding creates compensating reversal postings and requires an audit reason.
              </p>
              <div>
                <label className="block text-xs font-semibold text-slate-700">Void Reason</label>
                <textarea
                  required
                  minLength={3}
                  rows={3}
                  value={voidReason}
                  onChange={(e) => setVoidReason(e.target.value)}
                  placeholder="Duplicate bank slip / reversed before settlement"
                  className="mt-1 w-full rounded-xl border border-slate-300 p-3 text-sm"
                />
              </div>
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={voidAndRemove}
                  onChange={(e) => setVoidAndRemove(e.target.checked)}
                />
                Also remove entry from active ledger list (recoverable via Show Removed)
              </label>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setVoidTarget(null)}
                  className="min-h-[42px] rounded-xl border border-slate-300 px-4 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={voidBusy}
                  className="min-h-[42px] rounded-xl bg-rose-600 px-5 text-xs font-semibold text-white"
                >
                  {voidBusy ? "Voiding..." : "Confirm Void"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Mark Chargeback Modal */}
      {cbTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-base font-bold text-slate-900">
                Mark Chargeback — {cbTarget.utr}
              </h3>
              <button type="button" onClick={() => setCbTarget(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            {cbModalError ? (
              <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800">
                {cbModalError}
              </div>
            ) : null}
            <form onSubmit={submitRowChargeback} className="mt-4 space-y-3">
              <p className="text-xs text-slate-600">
                Immediately zeroes profit and deducts Principal + Penalty from both Merchant pending payable and {cbTarget.account_name}.
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Principal ({cbTarget.currency_code})
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={cbModalAmt}
                    onChange={(e) => setCbModalAmt(e.target.value)}
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Penalty Fee ({cbTarget.currency_code})
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={cbModalPenalty}
                    onChange={(e) => setCbModalPenalty(e.target.value)}
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Response Deadline
                </label>
                <input
                  type="date"
                  value={cbModalDeadline}
                  onChange={(e) => setCbModalDeadline(e.target.value)}
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">Notes</label>
                <input
                  type="text"
                  value={cbModalNotes}
                  onChange={(e) => setCbModalNotes(e.target.value)}
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
              <div>
                <span className="block text-xs font-semibold text-slate-700">
                  Proof / Screenshot (Private, Optional)
                </span>
                <div className="mt-1 flex items-center gap-1.5">
                  <label className="flex flex-1 min-w-0 min-h-[42px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100">
                    <FileUp className="h-4 w-4 text-teal-700 shrink-0" />
                    <span className="truncate">
                      {uploadingCbModalProof ? "Uploading..." : cbModalProofLabel || "Attach Proof"}
                    </span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,application/pdf"
                      onChange={(e) => handleDisputeProofSelect(e.target.files?.[0] ?? null, "modal")}
                      className="hidden"
                    />
                  </label>
                  {cbModalProofFileId ? (
                    <button
                      type="button"
                      onClick={() => discardDraftFile(cbModalProofFileId, "modalProof")}
                      className="min-h-[42px] rounded-xl border border-slate-300 px-2.5 text-rose-700 hover:bg-rose-50"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  ) : null}
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setCbTarget(null)}
                  className="min-h-[42px] rounded-xl border border-slate-300 px-4 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={cbModalBusy || uploadingCbModalProof}
                  className="min-h-[42px] rounded-xl bg-rose-600 px-5 text-xs font-semibold text-white"
                >
                  {cbModalBusy ? "Applying..." : "Confirm Chargeback"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Row Detail / Admin Forensic Inspector Modal */}
      {detailRow ? (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/70 p-4" role="dialog" aria-modal="true">
          <div className={`w-full ${isAdmin ? "max-w-3xl" : "max-w-lg"} rounded-2xl bg-white p-5 shadow-2xl max-h-[90vh] overflow-y-auto space-y-4`}>
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-slate-900">
                  Transaction {detailRow.utr}
                </h3>
                <button
                  type="button"
                  onClick={() => copyUtr(detailRow.utr)}
                  className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                >
                  {copiedUtr === detailRow.utr ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                  {copiedUtr === detailRow.utr ? "Copied" : "Copy UTR"}
                </button>
              </div>
              <button type="button" onClick={() => setDetailRow(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <dl className="grid grid-cols-2 gap-2.5 text-xs tabular-nums">
              <div>
                <dt className="text-slate-500">Occurred At ({boot.timezone})</dt>
                <dd className="font-semibold">{formatDisplayDateTime(detailRow.occurred_at, boot.timezone)}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Business Date</dt>
                <dd className="font-semibold">{detailRow.business_date}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Sender &rarr; Receiver</dt>
                <dd className="font-semibold">
                  {detailRow.sender_name} &rarr; {detailRow.receiver_name}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Bank / Wallet</dt>
                <dd className="font-semibold">{detailRow.account_name}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Gross Amount</dt>
                <dd className="font-bold">
                  {formatMoney(detailRow.gross_amount, scaleMap[detailRow.currency_code] ?? 2, detailRow.currency_code)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Merchant Settlement</dt>
                <dd className="font-bold">
                  {formatMoney(detailRow.net_merchant_settlement, scaleMap[detailRow.currency_code] ?? 2, detailRow.currency_code)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Applied FX Rate</dt>
                <dd className="font-semibold">
                  {formatFxRate(detailRow.applied_fx_rate)} {detailRow.currency_code}
                  {detailRow.fx_source_date ? ` (src ${detailRow.fx_source_date})` : ""}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">USDT Gross</dt>
                <dd className="font-semibold">{formatMoney(detailRow.usdt_gross, 6, "USDT")}</dd>
              </div>
              {isAdmin ? (
                <>
                  <div>
                    <dt className="text-slate-500">Fee Schedules (M / T / Spread)</dt>
                    <dd className="font-semibold">
                      {(detailRow as AdminTransactionRow).merchant_pct}% (+{(detailRow as AdminTransactionRow).merchant_flat_fee}) /{" "}
                      {(detailRow as AdminTransactionRow).trader_pct}% (+{(detailRow as AdminTransactionRow).trader_flat_fee}) · Spread{" "}
                      {(detailRow as AdminTransactionRow).effective_spread_pct}%
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Trader Cost</dt>
                    <dd className="font-semibold">
                      {formatMoney((detailRow as AdminTransactionRow).trader_cost, scaleMap[detailRow.currency_code] ?? 2, detailRow.currency_code)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Net Profit (Local / USDT)</dt>
                    <dd className="font-bold text-teal-700">
                      {formatMoney((detailRow as AdminTransactionRow).local_net_profit, scaleMap[detailRow.currency_code] ?? 2, detailRow.currency_code)} (
                      {formatMoney((detailRow as AdminTransactionRow).usdt_net_profit, 6, "USDT")})
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Indicative Rolling Reserve</dt>
                    <dd className="font-semibold">
                      {formatMoney((detailRow as AdminTransactionRow).indicative_reserve_amount ?? "0", scaleMap[detailRow.currency_code] ?? 2, detailRow.currency_code)}
                    </dd>
                  </div>
                  {(detailRow as AdminTransactionRow).fx_is_manual_override ? (
                    <div className="col-span-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-amber-950">
                      FX Manual Override Reason: <strong>{(detailRow as AdminTransactionRow).fx_override_reason}</strong>
                    </div>
                  ) : null}
                </>
              ) : null}
            </dl>
            {detailRow.void_reason ? (
              <div className="rounded-lg bg-slate-100 p-2.5 text-xs text-slate-700">
                Void Reason: <strong>{detailRow.void_reason}</strong>
              </div>
            ) : null}
            {detailRow.receipt_file_id ? (
              detailRow.receipt_can_view ? (
                <button
                  type="button"
                  onClick={() => setViewerFileId(detailRow.receipt_file_id)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-teal-600 px-4 text-xs font-semibold text-white"
                >
                  <Eye className="h-4 w-4" />
                  View Private Receipt
                </button>
              ) : (
                <p className="text-xs text-slate-500">
                  A private receipt file is attached (accessible to Admin or original uploader).
                </p>
              )
            ) : null}

            {isAdmin ? (
              <div className="border-t border-slate-200 pt-3 space-y-3 text-xs">
                {adminDetailsLoading ? (
                  <LoadingPanel label="Loading ledger postings, FX history, and audit trail..." />
                ) : adminDetails ? (
                  <>
                    <div className="flex flex-wrap gap-3 text-[11px] text-slate-500">
                      <span>
                        Entered by: <strong>{String(adminDetails.transaction.created_by_email || "System")}</strong>
                      </span>
                      {adminDetails.transaction.voided_by_email ? (
                        <span>
                          Voided by: <strong>{String(adminDetails.transaction.voided_by_email)}</strong>
                        </span>
                      ) : null}
                    </div>

                    {adminDetails.disputes.length > 0 ? (
                      <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-3 space-y-2">
                        <p className="font-bold text-rose-900">
                          Linked Disputes ({adminDetails.disputes.length})
                        </p>
                        {adminDetails.disputes.map((d) => (
                          <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 bg-white rounded-lg p-2 border border-rose-100">
                            <div>
                              <span className="font-semibold uppercase">{d.dispute_type}</span> ·{" "}
                              <StatusBadge value={d.status} /> · Deducted{" "}
                              <strong>{formatMoney(d.total_deduction, scaleMap[detailRow.currency_code] ?? 2, detailRow.currency_code)}</strong>
                              {d.notes ? <p className="text-[11px] text-slate-500">{d.notes}</p> : null}
                            </div>
                            {d.proof_file_id ? (
                              <button
                                type="button"
                                onClick={() => setViewerFileId(d.proof_file_id)}
                                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-rose-300 px-2.5 text-[11px] font-semibold text-rose-800 hover:bg-rose-50"
                              >
                                <Eye className="h-3.5 w-3.5" />
                                View Proof
                              </button>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    ) : null}

                    <div>
                      <p className="font-bold text-slate-800 mb-1.5">
                        Double-Entry Ledger Postings ({adminDetails.ledgerPostings.length})
                      </p>
                      {adminDetails.ledgerPostings.length === 0 ? (
                        <p className="text-[11px] text-slate-500">
                          No ledger postings yet (Pending entries have zero accounting impact).
                        </p>
                      ) : (
                        <div className="space-y-1 max-h-40 overflow-y-auto">
                          {adminDetails.ledgerPostings.map((lp) => (
                            <div key={lp.id} className="flex justify-between rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] tabular-nums">
                              <span>
                                <strong className="uppercase">{lp.source_type}</strong> · {lp.bucket} (
                                {lp.account_name || lp.entity_name || "Ledger"})
                              </span>
                              <span className={`font-bold ${Number(lp.signed_amount) < 0 ? "text-rose-700" : "text-emerald-700"}`}>
                                {Number(lp.signed_amount) > 0 ? "+" : ""}
                                {formatMoney(lp.signed_amount, scaleMap[lp.currency_code] ?? 2, lp.currency_code)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div>
                      <p className="font-bold text-slate-800 mb-1.5">
                        FX Rate Revision Trail ({adminDetails.fxHistory.length})
                      </p>
                      <div className="space-y-1 max-h-36 overflow-y-auto">
                        {adminDetails.fxHistory.map((h) => (
                          <div key={h.id} className="flex flex-wrap justify-between rounded border border-slate-200 px-2.5 py-1.5 text-[11px] tabular-nums">
                            <span>
                              <strong className="uppercase">{h.trigger_source}</strong> ·{" "}
                              {h.previous_fx_rate ? `${formatFxRate(h.previous_fx_rate)} → ` : ""}
                              {formatFxRate(h.new_fx_rate)} · By {h.changed_by_email || "System"}
                            </span>
                            <span className="font-semibold text-teal-700">
                              Profit {formatMoney(h.new_usdt_profit, 6, "USDT")}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    {adminDetails.auditEvents.length > 0 ? (
                      <div>
                        <p className="font-bold text-slate-800 mb-1">
                          Row Audit Trail ({adminDetails.auditEvents.length})
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {adminDetails.auditEvents.map((ae) => (
                            <span key={ae.id} className="rounded bg-slate-900 px-2 py-0.5 text-[10px] font-mono text-teal-300">
                              {ae.action} · {ae.actor_email}
                            </span>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Auto-Reconcile Bank Statement Modal */}
      {reconcileOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Auto-Reconcile Bank Statement"
        >
          <div className="w-full max-w-2xl rounded-2xl bg-white p-5 shadow-2xl max-h-[90vh] overflow-y-auto space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Automated Statement Reconciliation &amp; Smart Matching
                </h2>
                <p className="text-xs text-slate-500">
                  Paste or upload bank statement CSV lines (UTR, Amount, Optional Currency) to auto-match, catch amount mismatches, and view AI fuzzy matches.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReconcileOpen(false)}
                className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {reconcileError ? (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                {reconcileError}
              </div>
            ) : null}

            <form onSubmit={runAutoReconcile} className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border border-dashed border-teal-500 bg-teal-50/40 px-3 text-xs font-semibold text-teal-800 hover:bg-teal-50">
                  <FileUp className="h-3.5 w-3.5" />
                  Load CSV / Text File
                  <input
                    type="file"
                    accept=".csv,.txt,text/csv,text/plain"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (f) setStatementText(await f.text());
                      e.target.value = "";
                    }}
                    className="hidden"
                  />
                </label>
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={applyMatches}
                    onChange={(e) => setApplyMatches(e.target.checked)}
                  />
                  Automatically tag exact matches as Matched
                </label>
              </div>

              <textarea
                rows={5}
                required
                value={statementText}
                onChange={(e) => setStatementText(e.target.value)}
                placeholder={"UTR,Amount,Currency\n000125,10000,INR\n125,10000,INR"}
                className="w-full rounded-xl border border-slate-300 p-3 font-mono text-xs"
              />

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setReconcileOpen(false)}
                  className="min-h-[40px] rounded-xl border border-slate-300 px-4 text-xs font-semibold text-slate-700"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={reconcileBusy}
                  className="min-h-[40px] rounded-xl bg-teal-600 px-5 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
                >
                  {reconcileBusy ? "Matching..." : "Run Auto-Reconcile"}
                </button>
              </div>
            </form>

            {reconcileResult ? (
              <div className="space-y-3 border-t border-slate-200 pt-3 text-xs">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 tabular-nums">
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5">
                    <p className="text-emerald-800">Exact Matches</p>
                    <p className="text-base font-bold text-emerald-950">
                      {reconcileResult.exactMatched} (Applied {reconcileResult.appliedCount})
                    </p>
                  </div>
                  <div className="rounded-lg border border-rose-200 bg-rose-50 p-2.5">
                    <p className="text-rose-800">Mismatches</p>
                    <p className="text-base font-bold text-rose-950">{reconcileResult.mismatchCount}</p>
                  </div>
                  <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-2.5">
                    <p className="text-indigo-800">AI Smart Suggestions</p>
                    <p className="text-base font-bold text-indigo-950">{reconcileResult.suggestionCount}</p>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                    <p className="text-slate-600">Unrecorded Lines</p>
                    <p className="text-base font-bold text-slate-900">{reconcileResult.unrecordedCount}</p>
                  </div>
                </div>

                {reconcileResult.mismatches.length > 0 ? (
                  <div className="space-y-1">
                    <p className="font-bold text-rose-800">Amount Mismatches</p>
                    {reconcileResult.mismatches.map((m) => (
                      <div key={m.txId} className="rounded border border-rose-200 bg-rose-50/50 px-2.5 py-1.5 tabular-nums">
                        UTR <strong className="font-mono">{m.txUtr}</strong>: Statement{" "}
                        <strong>{m.statementAmount}</strong> vs Portal{" "}
                        <strong>{m.ledgerAmount} {m.currency}</strong>
                      </div>
                    ))}
                  </div>
                ) : null}

                {reconcileResult.smartSuggestions.length > 0 ? (
                  <div className="space-y-1.5">
                    <p className="font-bold text-indigo-900">AI Smart Matching Suggestions</p>
                    {reconcileResult.smartSuggestions.map((s) => (
                      <div
                        key={`${s.statementUtr}:${s.txId}`}
                        className="flex flex-wrap items-center justify-between gap-2 rounded border border-indigo-200 bg-indigo-50/50 px-2.5 py-2"
                      >
                        <div className="tabular-nums">
                          <span className="font-mono font-bold">{s.statementUtr}</span> &rarr; Portal UTR{" "}
                          <span className="font-mono font-bold">{s.txUtr}</span> ({s.txAmount} {s.currency}) ·{" "}
                          <span className="text-indigo-800">{s.confidence}% · {s.reason}</span>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            await fetch(`/api/transactions/${encodeURIComponent(s.txId)}/reconcile`, {
                              method: "PATCH",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ tag: "matched" }),
                            });
                            await loadLedger();
                          }}
                          className="min-h-[30px] rounded-lg bg-indigo-700 px-2.5 text-[11px] font-semibold text-white hover:bg-indigo-800"
                        >
                          Confirm &amp; Match
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      <DocumentViewerModal
        fileId={viewerFileId}
        title="Private Transaction Receipt"
        onClose={() => setViewerFileId(null)}
      />
    </div>
  );
}
