"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { adminFetch } from "@/lib/client/admin-approval";
import { readFastCache, writeFastCache } from "@/lib/client/fast-cache";
import {
  Archive,
  ArrowUpRight,
  BookOpen,
  Building2,
  ArrowLeftRight,
  Users,
  Globe2,
  ShieldCheck,
  Plus,
  Edit3,
  Trash2,
  Eye,
  EyeOff,
  RefreshCw,
  RotateCcw,
  Upload,
  CheckCircle2,
  AlertTriangle,
  X,
} from "lucide-react";
import { calculateTransferPreview, formatFxRate, formatMoney } from "@/lib/domain/decimal";
import { formatDisplayDateTime, localDateTimeInputValue } from "@/lib/domain/time";
import { prepareUploadFile } from "@/lib/client/image-compress";
import type {
  AccountView,
  CurrencyConfig,
  DailyFxRateRow,
  EntityAdmin,
  UserRole,
} from "@/lib/types";
import { DocumentViewerModal } from "@/components/DocumentViewerModal";
import { FxHistorySparkChart } from "@/components/FintechCharts";
import { BankSkeleton } from "@/components/Skeletons";
import { EmptyState, ErrorBanner, LoadingPanel } from "@/components/StateViews";
import { StatusBadge } from "@/components/StatusBadge";

interface TransferRow {
  id: string;
  from_account_name: string;
  to_account_name: string;
  from_currency: string;
  to_currency: string;
  amount_sent: string;
  conversion_fee: string;
  exchange_rate: string;
  rate_unit_label: string;
  amount_received: string;
  reference: string;
  transferred_at: string;
  notes: string;
  is_reversed?: boolean;
  reversal_reason?: string;
  archived_at?: string | null;
}

interface FxRevisionRow {
  id: string;
  rate_date: string;
  currency_code: string;
  previous_rate: string | null;
  new_rate: string;
  affected_tx_count: number;
  superseded_override_count: number;
  reason: string;
  changed_at: string;
  changed_by_email: string | null;
}

interface ReconcileRow {
  account_id: string;
  account_name: string;
  currency_code: string;
  cached_live_balance: string;
  ledger_sum_balance: string;
  discrepancy: string;
  is_reconciled: boolean;
}

interface KycFileRow {
  id: string;
  original_filename: string;
  mime_type: string;
  size_bytes: number;
  created_at: string;
}

interface KycRecordRow {
  id: string;
  entity_id: string;
  entity_name: string;
  full_legal_name: string;
  id_number_masked: string;
  id_number_full?: string;
  archived_at?: string | null;
  document_type: string;
  kyc_status: "pending" | "verified" | "rejected" | "expired";
  notes: string;
  created_at: string;
  files: KycFileRow[];
}

interface AdminLedgerRow {
  id: string;
  operation_id: string;
  source_type: string;
  currency_code: string;
  decimal_scale: number;
  bucket: string;
  signed_amount: string;
  account_name: string | null;
  entity_name: string | null;
  created_by_email: string | null;
  created_at: string;
}

interface DailyLimitHistoryRow {
  id: string;
  account_id: string;
  limit_date: string;
  previous_limit: string;
  new_limit: string;
  reason: string;
  created_at: string;
}

interface BankOverviewPayload {
  role: UserRole;
  business_today: string;
  currencies: CurrencyConfig[];
  accounts: AccountView[];
  dailyFx: DailyFxRateRow[];
  entities?: EntityAdmin[];
  transfers?: TransferRow[];
  dailyFxRevisions?: FxRevisionRow[];
  reconciliation?: ReconcileRow[];
  accountLimitHistory?: DailyLimitHistoryRow[];
}

const ACCOUNT_CATEGORY_LABELS: Record<
  "current" | "savings" | "corporate" | "escrow" | "crypto_wallet" | "other",
  string
> = {
  current: "Current Account",
  savings: "Savings Account",
  corporate: "Corporate / Settlement",
  escrow: "Escrow Account",
  crypto_wallet: "Crypto Wallet",
  other: "Other",
};

export function BankClient({
  role,
  initialData = null,
}: {
  role: UserRole;
  initialData?: BankOverviewPayload | null;
}) {
  const isAdmin = role === "admin";
  const [subTab, setSubTab] = useState<"accounts" | "transfers" | "entities" | "fx">("accounts");
  const [commissionTab, setCommissionTab] = useState<"merchant" | "trader">("merchant");
  const [data, setData] = useState<BankOverviewPayload | null>(initialData);
  const [loading, setLoading] = useState(!initialData);
  const [error, setError] = useState<string | null>(null);

  // FX Filter
  const [fxFilterCurrency, setFxFilterCurrency] = useState("");
  const [fxFilterFrom, setFxFilterFrom] = useState("");
  const [fxFilterTo, setFxFilterTo] = useState("");

  // Account Form Modal
  const [accModalOpen, setAccModalOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<AccountView | null>(null);
  const [accHolderName, setAccHolderName] = useState("");
  const [accBankName, setAccBankName] = useState("");
  const [accIfsc, setAccIfsc] = useState("");
  const [accCategory, setAccCategory] = useState<
    "current" | "savings" | "corporate" | "escrow" | "crypto_wallet" | "other"
  >("current");
  const [accDailyLimit, setAccDailyLimit] = useState("0");
  const [accType, setAccType] = useState<"bank" | "wallet">("bank");
  const [accIdent, setAccIdent] = useState("");
  const [accCurrency, setAccCurrency] = useState("INR");
  const [accActive, setAccActive] = useState(true);
  const [accNotes, setAccNotes] = useState("");
  const [accSaving, setAccSaving] = useState(false);
  const [accError, setAccError] = useState<string | null>(null);

  // Day-by-Day Account Daily Limit Modal
  const [limitModalAcc, setLimitModalAcc] = useState<AccountView | null>(null);
  const [limitDateInput, setLimitDateInput] = useState("");
  const [limitAmountInput, setLimitAmountInput] = useState("0");
  const [limitReasonInput, setLimitReasonInput] = useState("");
  const [limitHistoryRows, setLimitHistoryRows] = useState<DailyLimitHistoryRow[]>([]);
  const [limitLoadingHistory, setLimitLoadingHistory] = useState(false);
  const [limitSaving, setLimitSaving] = useState(false);
  const [limitError, setLimitError] = useState<string | null>(null);

  // Transfer Form
  const [fromAccId, setFromAccId] = useState("");
  const [toAccId, setToAccId] = useState("");
  const [amountSent, setAmountSent] = useState("");
  const [convFee, setConvFee] = useState("0");
  const [xferRate, setXferRate] = useState("");
  const [quoteMode, setQuoteMode] = useState<"src_per_dst" | "dst_per_src">("src_per_dst");
  const [xferRef, setXferRef] = useState("");
  const [xferAt, setXferAt] = useState(() => localDateTimeInputValue());
  const [xferNotes, setXferNotes] = useState("");
  const [xferSaving, setXferSaving] = useState(false);
  const [xferError, setXferError] = useState<string | null>(null);

  // Entity Form Modal
  const [entModalOpen, setEntModalOpen] = useState(false);
  const [editingEntity, setEditingEntity] = useState<EntityAdmin | null>(null);
  const [entName, setEntName] = useState("");
  const [entRole, setEntRole] = useState<"merchant" | "trader">("merchant");
  const [entCurrency, setEntCurrency] = useState("INR");
  const [entPct, setEntPct] = useState("3.00");
  const [entFlat, setEntFlat] = useState("0");
  const [entReserve, setEntReserve] = useState("0");
  const [entActive, setEntActive] = useState(true);
  const [entNotes, setEntNotes] = useState("");
  const [entSaving, setEntSaving] = useState(false);
  const [entError, setEntError] = useState<string | null>(null);

  // KYC Drawer / Modal
  const [kycEntity, setKycEntity] = useState<EntityAdmin | null>(null);
  const [kycRecords, setKycRecords] = useState<KycRecordRow[]>([]);
  const [kycLoading, setKycLoading] = useState(false);
  const [kycLegalName, setKycLegalName] = useState("");
  const [kycIdNumber, setKycIdNumber] = useState("");
  const [kycDocType, setKycDocType] = useState("Passport / Business License");
  const [kycStatus, setKycStatus] = useState<"pending" | "verified" | "rejected" | "expired">("pending");
  const [kycNotes, setKycNotes] = useState("");
  const [kycUploadedFiles, setKycUploadedFiles] = useState<
    Array<{ id: string; original_filename: string; size_bytes: number; compressionNote?: string }>
  >([]);
  const [kycUploading, setKycUploading] = useState(false);
  const [kycSaving, setKycSaving] = useState(false);
  const [kycUpdatingId, setKycUpdatingId] = useState<string | null>(null);
  const [kycError, setKycError] = useState<string | null>(null);
  const [revealedKycIds, setRevealedKycIds] = useState<Record<string, string>>({});
  const [kycDraftNotes, setKycDraftNotes] = useState<Record<string, string>>({});
  const [viewerFileId, setViewerFileId] = useState<string | null>(null);

  // Account & Transfer Filters + Admin Full Visibility / Archive & Recover + Live FX Reference
  const [accStatusFilter, setAccStatusFilter] = useState<"all" | "active" | "inactive">("all");
  const [accCurrencyFilter, setAccCurrencyFilter] = useState("");
  const [showArchivedAccounts, setShowArchivedAccounts] = useState(false);
  const [showArchivedEntities, setShowArchivedEntities] = useState(false);
  const [showArchivedKyc, setShowArchivedKyc] = useState(false);
  const [showArchivedTransfers, setShowArchivedTransfers] = useState(false);
  const [maskSensitive, setMaskSensitive] = useState(false);
  const [lifecycleBusyId, setLifecycleBusyId] = useState<string | null>(null);
  const [lifecycleMsg, setLifecycleMsg] = useState<string | null>(null);
  const [xferSearch, setXferSearch] = useState("");
  const [xferCurrencyFilter, setXferCurrencyFilter] = useState("");
  const [revealedAccIdents, setRevealedAccIdents] = useState<Record<string, string>>({});
  const [revealingAccId, setRevealingAccId] = useState<string | null>(null);
  const [liveFxFeed, setLiveFxFeed] = useState<{
    isLiveFeed: boolean;
    source: string;
    fetchedAt: string;
    rates: Record<string, string>;
  } | null>(null);
  const [liveFxLoading, setLiveFxLoading] = useState(false);

  // Admin Double-Entry Ledger Postings Explorer
  const [ledgerOpen, setLedgerOpen] = useState(false);
  const [ledgerRows, setLedgerRows] = useState<AdminLedgerRow[]>([]);
  const [ledgerTotal, setLedgerTotal] = useState(0);
  const [ledgerPage, setLedgerPage] = useState(1);
  const [ledgerBucket, setLedgerBucket] = useState("");
  const [ledgerSourceType, setLedgerSourceType] = useState("");
  const [ledgerCurrency, setLedgerCurrency] = useState("");
  const [ledgerAccountId, setLedgerAccountId] = useState("");
  const [ledgerBusy, setLedgerBusy] = useState(false);

  // Daily FX Form & Preview
  const [fxDate, setFxDate] = useState(initialData?.business_today ?? "");
  const [fxCurrency, setFxCurrency] = useState("INR");
  const [fxRate, setFxRate] = useState("");
  const [fxReason, setFxReason] = useState("");
  const [fxImpact, setFxImpact] = useState<{
    affected_tx_count: number;
    fallback_tx_count: number;
    superseded_override_count: number;
    chargeback_tx_count: number;
  } | null>(null);
  const [fxSaving, setFxSaving] = useState(false);
  const [fxError, setFxError] = useState<string | null>(null);
  const [fxSuccess, setFxSuccess] = useState<string | null>(null);

  const skipInitialBankFetchRef = useRef(Boolean(initialData));
  const latestBankRef = useRef(data);
  latestBankRef.current = data;

  const loadOverview = useCallback(async () => {
    setError(null);
    const cacheKey = `bank:${fxFilterCurrency}:${fxFilterFrom}:${fxFilterTo}:${isAdmin && showArchivedTransfers ? "1" : "0"}`;
    const cached = readFastCache<BankOverviewPayload>(cacheKey);
    if (cached && !latestBankRef.current) {
      setData(cached);
      setFxDate((prev) => prev || cached.business_today);
      setLoading(false);
    }
    try {
      const qs = new URLSearchParams();
      if (fxFilterCurrency) qs.set("fxCurrency", fxFilterCurrency);
      if (fxFilterFrom) qs.set("fxDateFrom", fxFilterFrom);
      if (fxFilterTo) qs.set("fxDateTo", fxFilterTo);
      if (isAdmin && showArchivedTransfers) qs.set("includeArchived", "1");
      const res = await fetch(`/api/bank/overview?${qs.toString()}`, { cache: "no-store" });
      const json = (await res.json()) as BankOverviewPayload & { error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to load Bank overview");
      setData(json);
      setFxDate((prev) => prev || json.business_today);
      writeFastCache(cacheKey, json);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Bank workspace");
    } finally {
      setLoading(false);
    }
  }, [fxFilterCurrency, fxFilterFrom, fxFilterTo, isAdmin, showArchivedTransfers]);

  useEffect(() => {
    if (initialData) {
      writeFastCache("bank::::0", initialData);
    }
  }, [initialData]);

  useEffect(() => {
    if (
      skipInitialBankFetchRef.current &&
      !fxFilterCurrency &&
      !fxFilterFrom &&
      !fxFilterTo &&
      !showArchivedTransfers
    ) {
      skipInitialBankFetchRef.current = false;
      return;
    }
    void loadOverview();
  }, [loadOverview, fxFilterCurrency, fxFilterFrom, fxFilterTo, showArchivedTransfers]);

  // Sync Dynamic Island ?tab=... and hash anchor navigation on /bank
  useEffect(() => {
    if (typeof window === "undefined") return;
    const applyDeepLink = (searchStr: string, hashStr: string) => {
      const sp = new URLSearchParams(searchStr);
      const tab = sp.get("tab");
      if (tab === "accounts" || tab === "fx") {
        setSubTab(tab);
      } else if ((tab === "transfers" || tab === "entities") && isAdmin) {
        setSubTab(tab);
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
      if (detail?.pathname === "/bank") {
        applyDeepLink(detail.search ?? "", detail.hash ?? "");
      }
    };
    window.addEventListener("portal:deep-link", onDeepLink);
    return () => window.removeEventListener("portal:deep-link", onDeepLink);
  }, [isAdmin]);

  const loadAdminLedger = useCallback(async () => {
    if (!isAdmin || !ledgerOpen) return;
    setLedgerBusy(true);
    try {
      const qs = new URLSearchParams({ page: String(ledgerPage), pageSize: "20" });
      if (ledgerBucket) qs.set("bucket", ledgerBucket);
      if (ledgerSourceType) qs.set("sourceType", ledgerSourceType);
      if (ledgerCurrency) qs.set("currency", ledgerCurrency);
      if (ledgerAccountId) qs.set("accountId", ledgerAccountId);
      const res = await fetch(`/api/admin/ledger?${qs.toString()}`, { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as {
        rows?: AdminLedgerRow[];
        total_count?: number;
      };
      setLedgerRows(json.rows ?? []);
      setLedgerTotal(json.total_count ?? 0);
    } catch {
      // Non-blocking
    } finally {
      setLedgerBusy(false);
    }
  }, [isAdmin, ledgerOpen, ledgerPage, ledgerBucket, ledgerSourceType, ledgerCurrency, ledgerAccountId]);

  useEffect(() => {
    void loadAdminLedger();
  }, [loadAdminLedger]);

  useEffect(() => {
    const handler = () => {
      void loadOverview();
    };
    window.addEventListener("portal:realtime-sync", handler);
    return () => window.removeEventListener("portal:realtime-sync", handler);
  }, [loadOverview]);

  const scaleMap = useMemo(() => {
    const m: Record<string, number> = {};
    for (const c of data?.currencies ?? []) m[c.code] = c.decimal_scale;
    return m;
  }, [data?.currencies]);

  const activeAccounts = useMemo(
    () => (data?.accounts ?? []).filter((a) => a.is_active),
    [data?.accounts]
  );

  // Sync default quoteMode when transfer accounts change
  const fromAcc = activeAccounts.find((a) => a.id === fromAccId) ?? null;
  const toAcc = activeAccounts.find((a) => a.id === toAccId) ?? null;

  useEffect(() => {
    if (toAcc?.currency_code === "USDT") setQuoteMode("src_per_dst");
    else if (fromAcc && toAcc && fromAcc.currency_code !== toAcc.currency_code) {
      setQuoteMode("dst_per_src");
    }
  }, [fromAcc, toAcc]);

  const transferPreview = useMemo(() => {
    if (!fromAcc || !toAcc || fromAcc.id === toAcc.id || !amountSent.trim()) return null;
    try {
      return calculateTransferPreview({
        fromCurrency: fromAcc.currency_code,
        toCurrency: toAcc.currency_code,
        fromScale: scaleMap[fromAcc.currency_code] ?? 2,
        toScale: scaleMap[toAcc.currency_code] ?? 2,
        amountSent: amountSent.trim(),
        conversionFee: convFee.trim() || "0",
        exchangeRate: fromAcc.currency_code === toAcc.currency_code ? "1" : xferRate.trim(),
        quoteMode: fromAcc.currency_code === toAcc.currency_code ? "same_currency" : quoteMode,
      });
    } catch {
      return null;
    }
  }, [fromAcc, toAcc, amountSent, convFee, xferRate, quoteMode, scaleMap]);

  const openAccountModal = (acc?: AccountView) => {
    if (acc) {
      setEditingAccount(acc);
      setAccHolderName(acc.account_holder_name ?? "");
      setAccBankName(acc.bank_name || acc.name);
      setAccIfsc(acc.ifsc_code ?? "");
      setAccCategory(acc.account_category ?? (acc.account_type === "wallet" ? "crypto_wallet" : "current"));
      setAccDailyLimit(acc.daily_limit ?? "0");
      setAccType(acc.account_type);
      setAccIdent(isAdmin ? acc.account_identifier ?? "" : "");
      setAccCurrency(acc.currency_code);
      setAccActive(acc.is_active);
      setAccNotes(acc.notes ?? "");
    } else {
      setEditingAccount(null);
      setAccHolderName("");
      setAccBankName("");
      setAccIfsc("");
      setAccCategory("current");
      setAccDailyLimit("0");
      setAccType("bank");
      setAccIdent("");
      setAccCurrency(data?.currencies[0]?.code ?? "INR");
      setAccActive(true);
      setAccNotes("");
    }
    setAccError(null);
    setAccModalOpen(true);
  };

  const openDailyLimitModal = async (acc: AccountView) => {
    setLimitModalAcc(acc);
    setLimitDateInput(data?.business_today || "");
    setLimitAmountInput(acc.daily_limit ?? "0");
    setLimitReasonInput("");
    setLimitError(null);
    setLimitLoadingHistory(true);
    try {
      const res = await fetch(`/api/bank/accounts/${encodeURIComponent(acc.id)}/daily-limit`, {
        cache: "no-store",
      });
      const json = (await res.json()) as { history?: DailyLimitHistoryRow[] };
      setLimitHistoryRows(json.history ?? []);
    } catch {
      setLimitHistoryRows(
        (data?.accountLimitHistory ?? []).filter((h) => h.account_id === acc.id)
      );
    } finally {
      setLimitLoadingHistory(false);
    }
  };

  const saveDailyLimit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!limitModalAcc) return;
    setLimitSaving(true);
    setLimitError(null);
    try {
      const res = await adminFetch(
        `/api/bank/accounts/${encodeURIComponent(limitModalAcc.id)}/daily-limit`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            dailyLimit: limitAmountInput.trim() || "0",
            limitDate: limitDateInput,
            reason: limitReasonInput.trim(),
          }),
        }
      );
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to update daily limit");
      setLifecycleMsg(
        `Daily account limit updated for ${limitModalAcc.bank_name || limitModalAcc.name} on ${limitDateInput}.`
      );
      setLimitModalAcc(null);
      await loadOverview();
    } catch (err) {
      setLimitError(err instanceof Error ? err.message : "Failed to update daily limit");
    } finally {
      setLimitSaving(false);
    }
  };

  const saveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setAccSaving(true);
    setAccError(null);
    try {
      const holder = accHolderName.trim();
      const bank = accBankName.trim();
      const displayName = bank || holder;
      const url = editingAccount
        ? `/api/bank/accounts/${editingAccount.id}`
        : "/api/bank/accounts";
      const method = editingAccount ? "PATCH" : "POST";
      const res = await adminFetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          editingAccount
            ? {
                name: displayName,
                accountHolderName: holder,
                bankName: bank || displayName,
                ifscCode: accIfsc.trim().toUpperCase(),
                accountCategory: accCategory,
                dailyLimit: accDailyLimit.trim() || "0",
                accountIdentifier: accIdent,
                lowBalanceThreshold: editingAccount.low_balance_threshold || "0",
                isActive: accActive,
                notes: accNotes,
              }
            : {
                name: displayName,
                accountHolderName: holder,
                bankName: bank || displayName,
                ifscCode: accIfsc.trim().toUpperCase(),
                accountCategory: accCategory,
                accountType: accType,
                accountIdentifier: accIdent,
                currencyCode: accCurrency,
                openingBalance: "0",
                lowBalanceThreshold: "0",
                dailyLimit: accDailyLimit.trim() || "0",
                isActive: accActive,
                notes: accNotes,
              }
        ),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to save account");
      setAccModalOpen(false);
      await loadOverview();
    } catch (err) {
      setAccError(err instanceof Error ? err.message : "Save failed");
    } finally {
      setAccSaving(false);
    }
  };

  const submitTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fromAcc || !toAcc) return;
    setXferSaving(true);
    setXferError(null);
    try {
      const res = await adminFetch("/api/bank/transfers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fromAccountId: fromAcc.id,
          toAccountId: toAcc.id,
          amountSent: amountSent.trim(),
          conversionFee: convFee.trim() || "0",
          exchangeRate: fromAcc.currency_code === toAcc.currency_code ? "1" : xferRate.trim(),
          quoteMode: fromAcc.currency_code === toAcc.currency_code ? "same_currency" : quoteMode,
          reference: xferRef.trim(),
          transferredAt: xferAt,
          notes: xferNotes,
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Transfer failed");
      setAmountSent("");
      setConvFee("0");
      setXferRate("");
      setXferRef("");
      setXferNotes("");
      await loadOverview();
    } catch (err) {
      setXferError(err instanceof Error ? err.message : "Transfer failed");
    } finally {
      setXferSaving(false);
    }
  };

  const openEntityModal = (ent?: EntityAdmin, defaultRole?: "merchant" | "trader") => {
    if (ent) {
      setEditingEntity(ent);
      setEntName(ent.name);
      setEntRole(ent.role);
      setEntCurrency(ent.currency_code);
      setEntPct(ent.commission_pct);
      setEntFlat(ent.flat_fee);
      setEntReserve(ent.rolling_reserve_pct);
      setEntActive(ent.is_active);
      setEntNotes(ent.notes ?? "");
    } else {
      setEditingEntity(null);
      setEntName("");
      setEntRole(defaultRole ?? "merchant");
      setEntCurrency("INR");
      setEntPct(defaultRole === "trader" ? "1.00" : "3.00");
      setEntFlat("0");
      setEntReserve("0");
      setEntActive(true);
      setEntNotes("");
    }
    setEntError(null);
    setEntModalOpen(true);
  };

  const saveEntity = async (e: React.FormEvent) => {
    e.preventDefault();
    setEntSaving(true);
    setEntError(null);
    try {
      const url = editingEntity
        ? `/api/bank/entities/${editingEntity.id}`
        : "/api/bank/entities";
      const res = await adminFetch(url, {
        method: editingEntity ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: entName,
          role: entRole,
          currencyCode: entCurrency,
          commissionPct: entPct,
          flatFee: entFlat,
          rollingReservePct: entReserve,
          isActive: entActive,
          notes: entNotes,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to save entity");
      setEntModalOpen(false);
      await loadOverview();
    } catch (err) {
      setEntError(err instanceof Error ? err.message : "Failed to save entity");
    } finally {
      setEntSaving(false);
    }
  };

  const toggleRevealAccountIdentifier = async (accId: string) => {
    if (revealedAccIdents[accId]) {
      setRevealedAccIdents((prev) => {
        const next = { ...prev };
        delete next[accId];
        return next;
      });
      return;
    }
    setRevealingAccId(accId);
    setError(null);
    try {
      const res = await adminFetch(`/api/bank/accounts/${encodeURIComponent(accId)}/reveal`, {
        method: "POST",
      });
      const json = (await res.json()) as { accountIdentifier?: string; error?: string };
      if (!res.ok || !json.accountIdentifier) {
        throw new Error(json.error || "Unable to reveal account identifier");
      }
      setRevealedAccIdents((prev) => ({ ...prev, [accId]: json.accountIdentifier! }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Reveal failed");
    } finally {
      setRevealingAccId(null);
    }
  };

  const manageAccountLifecycle = async (
    accId: string,
    action: "archive" | "recover" | "delete"
  ) => {
    setLifecycleBusyId(accId);
    setLifecycleMsg(null);
    setError(null);
    try {
      const res = await adminFetch(`/api/bank/accounts/${encodeURIComponent(accId)}/lifecycle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || `Failed to ${action} account`);
      setLifecycleMsg(`Account ${action}d successfully.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Account ${action} failed`);
    } finally {
      setLifecycleBusyId(null);
    }
  };

  const manageEntityLifecycle = async (
    entityId: string,
    action: "archive" | "recover" | "delete"
  ) => {
    setLifecycleBusyId(entityId);
    setLifecycleMsg(null);
    setError(null);
    try {
      const res = await adminFetch(`/api/bank/entities/${encodeURIComponent(entityId)}/lifecycle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || `Failed to ${action} entity`);
      setLifecycleMsg(`Entity ${action}d successfully.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Entity ${action} failed`);
    } finally {
      setLifecycleBusyId(null);
    }
  };

  const manageKycLifecycle = async (
    kycId: string,
    action: "archive" | "recover" | "delete"
  ) => {
    if (!kycEntity) return;
    setKycUpdatingId(kycId);
    setKycError(null);
    try {
      const res = await adminFetch(`/api/kyc/${encodeURIComponent(kycId)}/lifecycle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || `KYC ${action} failed`);
      await openKycDrawer(kycEntity, showArchivedKyc);
    } catch (err) {
      setKycError(err instanceof Error ? err.message : `KYC ${action} failed`);
    } finally {
      setKycUpdatingId(null);
    }
  };

  const fetchLiveMarketFx = async () => {
    setLiveFxLoading(true);
    setFxError(null);
    try {
      const res = await fetch("/api/fx/live", { cache: "no-store" });
      const json = (await res.json()) as {
        isLiveFeed?: boolean;
        source?: string;
        fetchedAt?: string;
        rates?: Record<string, string>;
        error?: string;
      };
      if (!res.ok || !json.rates) throw new Error(json.error || "Live FX fetch failed");
      setLiveFxFeed({
        isLiveFeed: Boolean(json.isLiveFeed),
        source: json.source || "FX feed",
        fetchedAt: json.fetchedAt || new Date().toISOString(),
        rates: json.rates,
      });
    } catch (err) {
      setFxError(err instanceof Error ? err.message : "Live FX fetch failed");
    } finally {
      setLiveFxLoading(false);
    }
  };

  const manageTransferLifecycle = async (
    transferId: string,
    action: "reverse" | "archive" | "recover"
  ) => {
    setLifecycleBusyId(transferId);
    setLifecycleMsg(null);
    setError(null);
    try {
      const res = await adminFetch(`/api/bank/transfers/${encodeURIComponent(transferId)}/reverse`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, archive: true }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || `Failed to ${action} transfer`);
      setLifecycleMsg(
        action === "reverse"
          ? "Transfer reversed (both bank balances restored) and removed from active list."
          : `Transfer ${action}d.`
      );
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Transfer ${action} failed`);
    } finally {
      setLifecycleBusyId(null);
    }
  };

  const deleteDailyFx = async (fxId: string) => {
    setFxError(null);
    setFxSuccess(null);
    setLifecycleBusyId(fxId);
    try {
      const res = await adminFetch(`/api/fx/${encodeURIComponent(fxId)}`, { method: "DELETE" });
      const json = (await res.json()) as { recalculated_tx_count?: number; error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to delete Daily FX entry");
      setFxSuccess(
        `Daily FX rate deleted${
          json.recalculated_tx_count
            ? ` (recalculated ${json.recalculated_tx_count} transaction(s) to fallback rate)`
            : ""
        }.`
      );
      await loadOverview();
    } catch (err) {
      setFxError(err instanceof Error ? err.message : "Delete FX entry failed");
    } finally {
      setLifecycleBusyId(null);
    }
  };

  const openKycDrawer = async (ent: EntityAdmin, includeArchOverride?: boolean) => {
    setKycEntity(ent);
    setKycLegalName("");
    setKycIdNumber("");
    setKycNotes("");
    setKycUploadedFiles([]);
    setRevealedKycIds({});
    setKycError(null);
    setKycLoading(true);
    const incArch = includeArchOverride ?? showArchivedKyc;
    try {
      const res = await fetch(
        `/api/kyc?entityId=${encodeURIComponent(ent.id)}${incArch ? "&includeArchived=1" : ""}`,
        { cache: "no-store" }
      );
      const json = (await res.json()) as { records?: KycRecordRow[]; error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to load KYC records");
      const recs = json.records ?? [];
      setKycRecords(recs);
      setKycDraftNotes(Object.fromEntries(recs.map((r) => [r.id, r.notes || ""])));
    } catch (err) {
      setKycError(err instanceof Error ? err.message : "Failed to load KYC");
    } finally {
      setKycLoading(false);
    }
  };

  const handleKycFilesSelected = async (files: FileList | null) => {
    if (!files || !kycEntity) return;
    setKycUploading(true);
    setKycError(null);
    try {
      for (const rawFile of Array.from(files)) {
        const prepared = await prepareUploadFile(rawFile);
        const fd = new FormData();
        fd.append("file", prepared.file);
        fd.append("category", "kyc");
        fd.append("entityId", kycEntity.id);

        const res = await fetch("/api/files/upload", { method: "POST", body: fd });
        const json = (await res.json()) as {
          file?: { id: string; original_filename: string; size_bytes: number };
          error?: string;
        };
        if (!res.ok || !json.file) {
          throw new Error(json.error || "Upload failed");
        }
        const f = json.file;
        setKycUploadedFiles((prev) => [
          ...prev,
          {
            id: f.id,
            original_filename: f.original_filename,
            size_bytes: f.size_bytes,
            compressionNote: prepared.wasCompressed
              ? `Compressed ${(prepared.originalBytes / 1024).toFixed(0)}KB → ${(prepared.compressedBytes / 1024).toFixed(0)}KB`
              : undefined,
          },
        ]);
      }
    } catch (err) {
      setKycError(err instanceof Error ? err.message : "File upload failed");
    } finally {
      setKycUploading(false);
    }
  };

  const saveKycRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!kycEntity) return;
    setKycSaving(true);
    setKycError(null);
    try {
      const res = await adminFetch("/api/kyc", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entityId: kycEntity.id,
          fullLegalName: kycLegalName,
          idNumber: kycIdNumber,
          documentType: kycDocType,
          kycStatus,
          notes: kycNotes,
          fileIds: kycUploadedFiles.map((f) => f.id),
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to save KYC");
      await openKycDrawer(kycEntity);
    } catch (err) {
      setKycError(err instanceof Error ? err.message : "Failed to save KYC");
    } finally {
      setKycSaving(false);
    }
  };

  const deleteKycRecord = async (kycId: string) => {
    if (!kycEntity) return;
    setKycError(null);
    try {
      const res = await adminFetch(`/api/kyc/${kycId}`, { method: "DELETE" });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Delete failed");
      await openKycDrawer(kycEntity);
    } catch (err) {
      setKycError(err instanceof Error ? err.message : "Delete failed");
    }
  };

  const deleteFileObject = async (fileId: string) => {
    if (!kycEntity) return;
    try {
      const res = await fetch(`/api/files/${fileId}`, { method: "DELETE" });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Delete file failed");
      await openKycDrawer(kycEntity);
    } catch (err) {
      setKycError(err instanceof Error ? err.message : "Delete file failed");
    }
  };

  const removeDraftKycFile = async (fileId: string) => {
    setKycError(null);
    try {
      const res = await fetch(`/api/files/${encodeURIComponent(fileId)}`, { method: "DELETE" });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Remove file failed");
      setKycUploadedFiles((prev) => prev.filter((f) => f.id !== fileId));
    } catch (err) {
      setKycError(err instanceof Error ? err.message : "Remove file failed");
    }
  };

  const updateKycRecord = async (
    kycId: string,
    patch: {
      kycStatus?: "pending" | "verified" | "rejected" | "expired";
      notes?: string;
      addFileIds?: string[];
    }
  ) => {
    if (!kycEntity) return;
    setKycUpdatingId(kycId);
    setKycError(null);
    try {
      const res = await adminFetch(`/api/kyc/${encodeURIComponent(kycId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to update KYC record");
      await openKycDrawer(kycEntity);
    } catch (err) {
      setKycError(err instanceof Error ? err.message : "Failed to update KYC");
    } finally {
      setKycUpdatingId(null);
    }
  };

  const addFileToExistingKyc = async (kycId: string, rawFile: File | null) => {
    if (!rawFile || !kycEntity) return;
    setKycUpdatingId(kycId);
    setKycError(null);
    try {
      const prepared = await prepareUploadFile(rawFile);
      const fd = new FormData();
      fd.append("file", prepared.file);
      fd.append("category", "kyc");
      fd.append("entityId", kycEntity.id);
      fd.append("kycRecordId", kycId);

      const upRes = await fetch("/api/files/upload", { method: "POST", body: fd });
      const upJson = (await upRes.json()) as { file?: { id: string }; error?: string };
      if (!upRes.ok || !upJson.file) throw new Error(upJson.error || "Upload failed");

      await updateKycRecord(kycId, { addFileIds: [upJson.file.id] });
    } catch (err) {
      setKycError(err instanceof Error ? err.message : "Attach file failed");
      setKycUpdatingId(null);
    }
  };

  const toggleRevealKycId = async (kycId: string) => {
    if (revealedKycIds[kycId]) {
      setRevealedKycIds((prev) => {
        const next = { ...prev };
        delete next[kycId];
        return next;
      });
      return;
    }
    setKycUpdatingId(kycId);
    setKycError(null);
    try {
      const res = await adminFetch(`/api/kyc/${encodeURIComponent(kycId)}/reveal`, {
        method: "POST",
      });
      const json = (await res.json()) as { idNumber?: string; error?: string };
      if (!res.ok || !json.idNumber) throw new Error(json.error || "Unable to reveal ID");
      setRevealedKycIds((prev) => ({ ...prev, [kycId]: json.idNumber! }));
    } catch (err) {
      setKycError(err instanceof Error ? err.message : "Reveal ID failed");
    } finally {
      setKycUpdatingId(null);
    }
  };

  const previewFxRecalculation = async () => {
    setFxError(null);
    setFxSuccess(null);
    try {
      const res = await fetch("/api/fx/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rateDate: fxDate,
          currencyCode: fxCurrency,
          newRate: fxRate.trim(),
        }),
      });
      const json = (await res.json()) as {
        affected_tx_count?: number;
        fallback_tx_count?: number;
        superseded_override_count?: number;
        chargeback_tx_count?: number;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || "Preview failed");
      setFxImpact({
        affected_tx_count: json.affected_tx_count ?? 0,
        fallback_tx_count: json.fallback_tx_count ?? 0,
        superseded_override_count: json.superseded_override_count ?? 0,
        chargeback_tx_count: json.chargeback_tx_count ?? 0,
      });
    } catch (err) {
      setFxError(err instanceof Error ? err.message : "Preview failed");
    }
  };

  const submitDailyFx = async (e: React.FormEvent) => {
    e.preventDefault();
    setFxSaving(true);
    setFxError(null);
    setFxSuccess(null);
    try {
      const res = await adminFetch("/api/fx", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rateDate: fxDate,
          currencyCode: fxCurrency,
          rateToUsdt: fxRate.trim(),
          reason: fxReason,
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      const json = (await res.json()) as {
        affected_tx_count?: number;
        superseded_override_count?: number;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || "Failed to update Daily FX");
      setFxSuccess(
        `Saved ${fxCurrency} rate for ${fxDate}. Recalculated ${json.affected_tx_count ?? 0} transaction(s) on ${fxDate} (superseded ${json.superseded_override_count ?? 0} manual overrides).`
      );
      setFxImpact(null);
      await loadOverview();
    } catch (err) {
      setFxError(err instanceof Error ? err.message : "FX update failed");
    } finally {
      setFxSaving(false);
    }
  };

  if (loading && !data) return <BankSkeleton />;
  if (error && !data) return <ErrorBanner message={error} onRetry={loadOverview} />;
  if (!data) return null;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-teal-700">
            Treasury, Entities & Daily FX · Today {data.business_today}
          </p>
          <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">
            {isAdmin ? "Bank, Transfers, Entities & Daily FX" : "Bank Balances & Daily FX Status"}
          </h1>
          {!isAdmin ? (
            <p className="mt-0.5 text-xs text-slate-500">
              Staff view: masked bank balances and read-only Daily FX rates. Adding or editing accounts, transfers, fee schedules, and KYC is restricted to Admin.
            </p>
          ) : null}
        </div>
        {isAdmin ? (
          <button
            type="button"
            onClick={() => {
              setSubTab("accounts");
              openAccountModal();
            }}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-teal-600 px-4 text-xs font-semibold text-white shadow-xs hover:bg-teal-700"
          >
            <Plus className="h-4 w-4" />
            Add Bank / Wallet
          </button>
        ) : null}
      </div>

      {/* Sub-navigation inside Bank module */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        <button
          type="button"
          onClick={() => setSubTab("accounts")}
          className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-xs font-semibold ${
            subTab === "accounts"
              ? "bg-slate-900 text-white"
              : "bg-white border border-slate-200 text-slate-700 hover:bg-slate-100"
          }`}
        >
          <Building2 className="h-4 w-4" />
          Banks & Wallets
        </button>

        {isAdmin ? (
          <>
            <button
              type="button"
              onClick={() => setSubTab("transfers")}
              className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-xs font-semibold ${
                subTab === "transfers"
                  ? "bg-slate-900 text-white"
                  : "bg-white border border-slate-200 text-slate-700 hover:bg-slate-100"
              }`}
            >
              <ArrowLeftRight className="h-4 w-4" />
              Transfers & Conversions
            </button>
            <button
              type="button"
              onClick={() => setSubTab("entities")}
              className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-xs font-semibold ${
                subTab === "entities"
                  ? "bg-slate-900 text-white"
                  : "bg-white border border-slate-200 text-slate-700 hover:bg-slate-100"
              }`}
            >
              <Users className="h-4 w-4" />
              Entities, Rates & KYC
            </button>
          </>
        ) : null}

        <button
          type="button"
          onClick={() => setSubTab("fx")}
          className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-xs font-semibold ${
            subTab === "fx"
              ? "bg-slate-900 text-white"
              : "bg-white border border-slate-200 text-slate-700 hover:bg-slate-100"
          }`}
        >
          <Globe2 className="h-4 w-4" />
          {isAdmin ? "Daily FX Manager" : "Daily FX Rates"}
        </button>
      </div>

      {error ? <ErrorBanner message={error} onRetry={loadOverview} /> : null}
      {lifecycleMsg ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-900">
          {lifecycleMsg}
        </div>
      ) : null}

      {/* SUBTAB 1: ACCOUNTS & BALANCES */}
      {subTab === "accounts" ? (
        <section id="currency-balances" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900">
              Bank Accounts &amp; Crypto Wallets ({data.accounts.filter((a) => isAdmin && showArchivedAccounts ? true : !a.archived_at).length})
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              {isAdmin ? (
                <>
                  <button
                    type="button"
                    onClick={() => setMaskSensitive((m) => !m)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    {maskSensitive ? <Eye className="h-3.5 w-3.5 text-teal-700" /> : <EyeOff className="h-3.5 w-3.5 text-slate-500" />}
                    {maskSensitive ? "Show Unmasked Numbers" : "Mask Sensitive Numbers"}
                  </button>
                  <label className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showArchivedAccounts}
                      onChange={(e) => setShowArchivedAccounts(e.target.checked)}
                    />
                    Show Archived
                  </label>
                </>
              ) : null}
              <select
                aria-label="Filter account status"
                value={accStatusFilter}
                onChange={(e) => setAccStatusFilter(e.target.value as "all" | "active" | "inactive")}
                className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
              >
                <option value="all">All Status</option>
                <option value="active">Active Only</option>
                <option value="inactive">Inactive Only</option>
              </select>
              <select
                aria-label="Filter account currency"
                value={accCurrencyFilter}
                onChange={(e) => setAccCurrencyFilter(e.target.value)}
                className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
              >
                <option value="">All Currencies</option>
                {data.currencies.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {data.accounts.length === 0 ? (
            <EmptyState
              title="No Bank Accounts Configured"
              description="An Admin can add bank accounts or crypto wallets here."
            />
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {data.accounts
                .filter((a) => (isAdmin && showArchivedAccounts ? true : !a.archived_at))
                .filter((a) =>
                  accStatusFilter === "active"
                    ? a.is_active
                    : accStatusFilter === "inactive"
                    ? !a.is_active
                    : true
                )
                .filter((a) => !accCurrencyFilter || a.currency_code === accCurrencyFilter)
                .map((acc) => {
                const scale = scaleMap[acc.currency_code] ?? 2;
                const isNeg = Number(acc.live_balance) < 0;
                const revealedIdent = revealedAccIdents[acc.id];
                const displayIdent = isAdmin
                  ? maskSensitive
                    ? revealedIdent ?? acc.masked_identifier
                    : acc.account_identifier || acc.masked_identifier
                  : acc.masked_identifier;
                return (
                  <div
                    key={acc.id}
                    className={`rounded-xl border bg-white p-4 shadow-xs ${
                      acc.archived_at
                        ? "border-slate-300 opacity-85"
                        : isNeg
                        ? "border-rose-300"
                        : acc.is_low_balance
                        ? "border-amber-300"
                        : "border-slate-200"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-slate-900">
                          {acc.bank_name || acc.name}
                        </p>
                        {acc.account_holder_name ? (
                          <p className="text-xs font-medium text-slate-700 truncate">
                            Holder: {acc.account_holder_name}
                          </p>
                        ) : null}
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-xs text-slate-500">
                          <span className="break-all" data-testid={`account-ident-${acc.name}`}>
                            {displayIdent} · {acc.account_type.toUpperCase()}
                          </span>
                          {acc.ifsc_code ? (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                              IFSC: {acc.ifsc_code}
                            </span>
                          ) : null}
                          <span className="rounded bg-teal-50 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-teal-800">
                            {ACCOUNT_CATEGORY_LABELS[acc.account_category ?? "current"] ??
                              acc.account_category}
                          </span>
                          {isAdmin && maskSensitive ? (
                            <button
                              type="button"
                              disabled={revealingAccId === acc.id}
                              onClick={() => toggleRevealAccountIdentifier(acc.id)}
                              className="font-sans text-[11px] font-semibold text-teal-700 hover:underline disabled:opacity-50"
                            >
                              {revealingAccId === acc.id
                                ? "..."
                                : revealedIdent
                                ? "Hide"
                                : "Reveal"}
                            </button>
                          ) : null}
                        </div>
                        {isAdmin && acc.notes ? (
                          <p className="mt-1 text-[11px] text-slate-500 truncate">{acc.notes}</p>
                        ) : null}
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        <StatusBadge value={acc.is_active ? "active" : "inactive"} />
                        {isNeg ? (
                          <StatusBadge value="chargeback" label="Shortfall" />
                        ) : acc.is_low_balance ? (
                          <StatusBadge value="low_balance" />
                        ) : null}
                      </div>
                    </div>

                    {Number(acc.daily_limit ?? "0") > 0 ? (
                      (() => {
                        const limitNum = Number(acc.daily_limit);
                        const usedNum = Number(acc.daily_used_today ?? "0");
                        const pct = limitNum > 0 ? Math.min(100, Math.round((usedNum / limitNum) * 100)) : 0;
                        return (
                          <div className="mt-2.5 rounded-lg bg-slate-50 px-2.5 py-2 border border-slate-100">
                            <div className="flex items-center justify-between text-[11px] tabular-nums">
                              <span className="font-semibold text-slate-700">
                                Daily Limit (
                                {String(acc.daily_limit_date || data.business_today).slice(0, 10)})
                              </span>
                              <span className="font-semibold text-slate-900">
                                {formatMoney(acc.daily_used_today ?? "0", scale, acc.currency_code)} /{" "}
                                {formatMoney(acc.daily_limit ?? "0", scale, acc.currency_code)}
                              </span>
                            </div>
                            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                              <div
                                className={`h-full rounded-full ${
                                  pct >= 100
                                    ? "bg-rose-600"
                                    : pct >= 80
                                    ? "bg-amber-500"
                                    : "bg-teal-600"
                                }`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })()
                    ) : null}

                    <div className="mt-3 border-t border-slate-100 pt-3 flex items-end justify-between gap-2">
                      <div>
                        <p className="text-[11px] font-medium text-slate-500">Live Balance</p>
                        <p
                          className={`text-lg font-bold tabular-nums ${
                            isNeg ? "text-rose-700" : "text-slate-900"
                          }`}
                        >
                          {formatMoney(acc.live_balance, scale, acc.currency_code)}
                        </p>
                      </div>
                      <div className="text-right text-[11px] text-slate-500 tabular-nums space-y-1">
                        <p>
                          {Number(acc.daily_limit ?? "0") > 0
                            ? `Cap: ${formatMoney(acc.daily_limit ?? "0", scale, acc.currency_code)}`
                            : "Daily Limit: Unlimited"}
                        </p>
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          {acc.is_active ? (
                            <Link
                              href={`/data-entry?currency=${encodeURIComponent(acc.currency_code)}&accountId=${encodeURIComponent(acc.id)}`}
                              className="inline-flex items-center gap-0.5 font-semibold text-slate-700 hover:text-teal-700 hover:underline"
                            >
                              Quick Entry
                              <ArrowUpRight className="h-3 w-3" />
                            </Link>
                          ) : null}
                          {isAdmin ? (
                            <>
                              <button
                                type="button"
                                onClick={() => void openDailyLimitModal(acc)}
                                className="inline-flex items-center gap-1 font-semibold text-indigo-700 hover:underline"
                              >
                                Daily Limit
                              </button>
                              <button
                                type="button"
                                onClick={() => openAccountModal(acc)}
                                className="inline-flex items-center gap-1 font-semibold text-teal-700 hover:underline"
                              >
                                <Edit3 className="h-3 w-3" />
                                Edit
                              </button>
                              {!acc.archived_at ? (
                                <button
                                  type="button"
                                  disabled={lifecycleBusyId === acc.id}
                                  onClick={() => manageAccountLifecycle(acc.id, "archive")}
                                  className="inline-flex items-center gap-0.5 font-semibold text-amber-700 hover:underline disabled:opacity-50"
                                >
                                  <Archive className="h-3 w-3" />
                                  Archive
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={lifecycleBusyId === acc.id}
                                  onClick={() => manageAccountLifecycle(acc.id, "recover")}
                                  className="inline-flex items-center gap-0.5 font-semibold text-emerald-700 hover:underline disabled:opacity-50"
                                >
                                  <RotateCcw className="h-3 w-3" />
                                  Recover
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={lifecycleBusyId === acc.id}
                                onClick={() => manageAccountLifecycle(acc.id, "delete")}
                                className="inline-flex items-center gap-0.5 font-semibold text-rose-700 hover:underline disabled:opacity-50"
                              >
                                <Trash2 className="h-3 w-3" />
                                Delete
                              </button>
                            </>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Ledger Balance Reconciliation Check (Admin) */}
          {isAdmin && data.reconciliation ? (
            <div id="bank-reconciliation" className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                <CheckCircle2 className="h-4 w-4 text-teal-600" />
                Ledger-to-Balance Integrity Verification
              </div>
              <p className="mt-1 text-[11px] text-slate-500">
                Compares each account&apos;s cached live balance against immutable ledger postings.
              </p>
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {data.reconciliation.map((r) => (
                  <div
                    key={r.account_id}
                    className={`rounded-lg border px-3 py-2 text-xs tabular-nums ${
                      r.is_reconciled
                        ? "border-emerald-200 bg-emerald-50/40"
                        : "border-rose-300 bg-rose-50"
                    }`}
                  >
                    <div className="flex justify-between font-semibold">
                      <span>{r.account_name}</span>
                      <span>{r.is_reconciled ? "Reconciled" : `Diff ${r.discrepancy}`}</span>
                    </div>
                    <p className="text-[11px] text-slate-600">
                      Live: {r.cached_live_balance} · Ledger: {r.ledger_sum_balance} {r.currency_code}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {/* Full Double-Entry Ledger Postings Explorer (Admin Only) */}
          {isAdmin ? (
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                    <BookOpen className="h-4 w-4 text-teal-700" />
                    Double-Entry Ledger Postings Explorer ({ledgerOpen ? `${ledgerTotal} postings` : "Admin Full Audit"})
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Inspect every immutable accounting debit and credit across bank balances, payables, and reversals.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setLedgerOpen((v) => !v)}
                  className="min-h-[38px] rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                >
                  {ledgerOpen ? "Hide Ledger Explorer" : "Open Ledger Explorer"}
                </button>
              </div>

              {ledgerOpen ? (
                <div className="space-y-3 border-t border-slate-100 pt-3">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                    <select
                      value={ledgerBucket}
                      onChange={(e) => {
                        setLedgerPage(1);
                        setLedgerBucket(e.target.value);
                      }}
                      className="min-h-[38px] rounded-lg border border-slate-300 px-2.5 text-xs"
                    >
                      <option value="">All Buckets</option>
                      <option value="bank_balance">bank_balance</option>
                      <option value="merchant_payable">merchant_payable</option>
                      <option value="trader_payable">trader_payable</option>
                      <option value="chargeback_loss">chargeback_loss</option>
                      <option value="refund_outflow">refund_outflow</option>
                    </select>
                    <select
                      value={ledgerSourceType}
                      onChange={(e) => {
                        setLedgerPage(1);
                        setLedgerSourceType(e.target.value);
                      }}
                      className="min-h-[38px] rounded-lg border border-slate-300 px-2.5 text-xs"
                    >
                      <option value="">All Operations</option>
                      <option value="opening_balance">opening_balance</option>
                      <option value="transaction_clear">transaction_clear</option>
                      <option value="transaction_void">transaction_void</option>
                      <option value="payout">payout</option>
                      <option value="transfer">transfer</option>
                      <option value="dispute_chargeback">dispute_chargeback</option>
                      <option value="dispute_refund">dispute_refund</option>
                      <option value="dispute_reversal">dispute_reversal</option>
                    </select>
                    <select
                      value={ledgerCurrency}
                      onChange={(e) => {
                        setLedgerPage(1);
                        setLedgerCurrency(e.target.value);
                      }}
                      className="min-h-[38px] rounded-lg border border-slate-300 px-2.5 text-xs"
                    >
                      <option value="">All Currencies</option>
                      {data.currencies.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.code}
                        </option>
                      ))}
                    </select>
                    <select
                      value={ledgerAccountId}
                      onChange={(e) => {
                        setLedgerPage(1);
                        setLedgerAccountId(e.target.value);
                      }}
                      className="min-h-[38px] rounded-lg border border-slate-300 px-2.5 text-xs"
                    >
                      <option value="">All Accounts</option>
                      {data.accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} ({a.currency_code})
                        </option>
                      ))}
                    </select>
                  </div>

                  {ledgerBusy ? (
                    <LoadingPanel label="Loading ledger postings..." />
                  ) : ledgerRows.length === 0 ? (
                    <EmptyState
                      title="No Ledger Postings Found"
                      description="Adjust filters to inspect accounting postings."
                    />
                  ) : (
                    <>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-600">
                            <tr>
                              <th className="px-3 py-2">Time</th>
                              <th className="px-3 py-2">Operation &amp; Bucket</th>
                              <th className="px-3 py-2">Account / Party</th>
                              <th className="px-3 py-2 text-right">Signed Amount</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {ledgerRows.map((lp) => (
                              <tr key={lp.id}>
                                <td className="px-3 py-2 text-[11px] text-slate-500 tabular-nums">
                                  {formatDisplayDateTime(lp.created_at)}
                                </td>
                                <td className="px-3 py-2">
                                  <span className="font-semibold text-slate-900">{lp.source_type}</span>
                                  <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-mono text-slate-700">
                                    {lp.bucket}
                                  </span>
                                </td>
                                <td className="px-3 py-2 text-slate-700">
                                  {lp.account_name || lp.entity_name || "Ledger"}
                                  {lp.created_by_email ? (
                                    <span className="ml-1 text-[10px] text-slate-400">
                                      · {lp.created_by_email}
                                    </span>
                                  ) : null}
                                </td>
                                <td
                                  className={`px-3 py-2 text-right font-bold tabular-nums ${
                                    Number(lp.signed_amount) < 0 ? "text-rose-700" : "text-emerald-700"
                                  }`}
                                >
                                  {Number(lp.signed_amount) > 0 ? "+" : ""}
                                  {formatMoney(lp.signed_amount, lp.decimal_scale, lp.currency_code)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      <div className="flex items-center justify-between text-xs pt-1">
                        <span className="text-slate-500 tabular-nums">
                          Page {ledgerPage} · {ledgerTotal} postings
                        </span>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={ledgerPage <= 1}
                            onClick={() => setLedgerPage((p) => p - 1)}
                            className="min-h-[34px] rounded-lg border border-slate-300 px-3 font-medium disabled:opacity-40"
                          >
                            Previous
                          </button>
                          <button
                            type="button"
                            disabled={ledgerPage * 20 >= ledgerTotal}
                            onClick={() => setLedgerPage((p) => p + 1)}
                            className="min-h-[34px] rounded-lg border border-slate-300 px-3 font-medium disabled:opacity-40"
                          >
                            Next
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}

      {/* SUBTAB 2: TRANSFERS & CONVERSIONS (Admin) */}
      {subTab === "transfers" && isAdmin ? (
        <section className="grid grid-cols-1 gap-5 lg:grid-cols-5">
          <form
            onSubmit={submitTransfer}
            className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-3.5 lg:col-span-2"
          >
            <h2 className="text-sm font-bold text-slate-900">
              Log Internal Transfer / Fiat-to-USDT Conversion
            </h2>
            <p className="text-[11px] text-slate-500">
              Source-currency fee is included in Amount Sent. Credits (Sent &minus; Fee) converted at the actual conversion rate (kept separate from Daily Reporting FX).
            </p>
            {xferError ? (
              <div className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800">
                {xferError}
              </div>
            ) : null}

            <div>
              <label htmlFor="xf-from" className="block text-xs font-semibold text-slate-700">
                From Bank / Wallet
              </label>
              <select
                id="xf-from"
                required
                value={fromAccId}
                onChange={(e) => setFromAccId(e.target.value)}
                className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
              >
                <option value="">Select source account</option>
                {activeAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.currency_code}) — {a.live_balance}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="xf-to" className="block text-xs font-semibold text-slate-700">
                To Bank / Wallet
              </label>
              <select
                id="xf-to"
                required
                value={toAccId}
                onChange={(e) => setToAccId(e.target.value)}
                className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
              >
                <option value="">Select destination account</option>
                {activeAccounts
                  .filter((a) => a.id !== fromAccId)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.currency_code}) — {a.live_balance}
                    </option>
                  ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="xf-sent" className="block text-xs font-semibold text-slate-700">
                  Amount Sent ({fromAcc?.currency_code || "SRC"})
                </label>
                <input
                  id="xf-sent"
                  type="text"
                  inputMode="decimal"
                  required
                  value={amountSent}
                  onChange={(e) => setAmountSent(e.target.value)}
                  placeholder="8480"
                  className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="xf-fee" className="block text-xs font-semibold text-slate-700">
                  Fee Included ({fromAcc?.currency_code || "SRC"})
                </label>
                <input
                  id="xf-fee"
                  type="text"
                  inputMode="decimal"
                  value={convFee}
                  onChange={(e) => setConvFee(e.target.value)}
                  placeholder="80"
                  className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                />
              </div>
            </div>

            {fromAcc && toAcc && fromAcc.currency_code !== toAcc.currency_code ? (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="xf-mode" className="block text-xs font-semibold text-slate-700">
                    Quote Convention
                  </label>
                  <select
                    id="xf-mode"
                    value={quoteMode}
                    onChange={(e) => setQuoteMode(e.target.value as "src_per_dst" | "dst_per_src")}
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-2.5 text-xs"
                  >
                    <option value="src_per_dst">
                      1 {toAcc.currency_code} = X {fromAcc.currency_code} (Divide)
                    </option>
                    <option value="dst_per_src">
                      1 {fromAcc.currency_code} = X {toAcc.currency_code} (Multiply)
                    </option>
                  </select>
                </div>
                <div>
                  <label htmlFor="xf-rate" className="block text-xs font-semibold text-slate-700">
                    Exchange Rate
                  </label>
                  <input
                    id="xf-rate"
                    type="text"
                    inputMode="decimal"
                    required
                    value={xferRate}
                    onChange={(e) => setXferRate(e.target.value)}
                    placeholder="84"
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                  />
                </div>
              </div>
            ) : null}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="xf-ref" className="block text-xs font-semibold text-slate-700">
                  Reference
                </label>
                <input
                  id="xf-ref"
                  type="text"
                  required
                  value={xferRef}
                  onChange={(e) => setXferRef(e.target.value)}
                  placeholder="OTC-CONV-01"
                  className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
              <div>
                <label htmlFor="xf-at" className="block text-xs font-semibold text-slate-700">
                  Timestamp
                </label>
                <input
                  id="xf-at"
                  type="datetime-local"
                  required
                  value={xferAt}
                  onChange={(e) => setXferAt(e.target.value)}
                  className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-2.5 text-xs"
                />
              </div>
            </div>

            {transferPreview ? (
              <div className="rounded-xl border border-teal-200 bg-teal-50 p-3 text-xs space-y-1 tabular-nums">
                <div className="flex justify-between">
                  <span>Debit {fromAcc?.name}:</span>
                  <span className="font-bold text-rose-700">
                    -{transferPreview.amountSent} {fromAcc?.currency_code}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Rate ({transferPreview.rateUnitLabel}):</span>
                  <span className="font-semibold">{formatFxRate(transferPreview.exchangeRate)}</span>
                </div>
                <div className="flex justify-between border-t border-teal-200 pt-1">
                  <span className="font-semibold">Credit {toAcc?.name}:</span>
                  <span className="font-bold text-teal-800" data-testid="transfer-preview-received">
                    +{transferPreview.amountReceived} {toAcc?.currency_code}
                  </span>
                </div>
              </div>
            ) : null}

            <button
              type="submit"
              disabled={xferSaving || !transferPreview}
              className="w-full min-h-[44px] rounded-xl bg-teal-600 px-4 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
            >
              {xferSaving ? "Posting Transfer..." : "Post Internal Transfer"}
            </button>
          </form>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900">
                Recent Transfers & Conversions ({data.transfers?.length ?? 0})
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showArchivedTransfers}
                    onChange={(e) => setShowArchivedTransfers(e.target.checked)}
                  />
                  Show Removed
                </label>
                <input
                  type="search"
                  value={xferSearch}
                  onChange={(e) => setXferSearch(e.target.value)}
                  placeholder="Search reference or account..."
                  className="min-h-[36px] rounded-lg border border-slate-300 px-2.5 text-xs"
                />
                <select
                  value={xferCurrencyFilter}
                  onChange={(e) => setXferCurrencyFilter(e.target.value)}
                  className="min-h-[36px] rounded-lg border border-slate-300 px-2.5 text-xs"
                >
                  <option value="">All Ccy</option>
                  {data.currencies.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {!data.transfers?.length ? (
              <EmptyState
                title="No Transfers Logged"
                description="Bank-to-bank transfers and fiat-to-USDT conversions appear here."
              />
            ) : (
              <div className="divide-y divide-slate-100">
                {data.transfers
                  .filter(
                    (x) =>
                      !xferCurrencyFilter ||
                      x.from_currency === xferCurrencyFilter ||
                      x.to_currency === xferCurrencyFilter
                  )
                  .filter((x) => {
                    if (!xferSearch.trim()) return true;
                    const q = xferSearch.toLowerCase();
                    return (
                      x.reference.toLowerCase().includes(q) ||
                      x.from_account_name.toLowerCase().includes(q) ||
                      x.to_account_name.toLowerCase().includes(q)
                    );
                  })
                  .map((x) => (
                  <div key={x.id} className="py-3 text-xs space-y-1">
                    <div className="flex flex-wrap justify-between gap-2">
                      <span className="font-bold text-slate-900">
                        {x.from_account_name} &rarr; {x.to_account_name}
                        {x.is_reversed ? (
                          <span className="ml-2 rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-rose-800">
                            Reversed
                          </span>
                        ) : null}
                      </span>
                      <span className="font-mono text-slate-500">{x.reference}</span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 tabular-nums">
                      <span className="text-slate-600">
                        Sent {x.amount_sent} {x.from_currency} (Fee {x.conversion_fee}) ·{" "}
                        {x.rate_unit_label}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className={`font-bold ${x.is_reversed ? "line-through text-slate-400" : "text-teal-700"}`}>
                          +{x.amount_received} {x.to_currency}
                        </span>
                        {!x.is_reversed ? (
                          <button
                            type="button"
                            disabled={lifecycleBusyId === x.id}
                            onClick={() => manageTransferLifecycle(x.id, "reverse")}
                            className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                          >
                            <Trash2 className="h-3 w-3" />
                            Reverse &amp; Delete
                          </button>
                        ) : x.archived_at ? (
                          <button
                            type="button"
                            disabled={lifecycleBusyId === x.id}
                            onClick={() => manageTransferLifecycle(x.id, "recover")}
                            className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-teal-300 bg-teal-50 px-2 text-[11px] font-semibold text-teal-800"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Recover View
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      ) : null}

      {/* SUBTAB 3: ENTITIES, COMMISSIONS (MERCHANT & TRADER) & KYC (Admin) */}
      {subTab === "entities" && isAdmin ? (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Commission Master &amp; KYC Governance
              </h2>
              <p className="text-xs text-slate-500">
                Switch between Merchant Commissions and Trader / PSP Commissions. Historical fee snapshots on past transactions stay immutable.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showArchivedEntities}
                  onChange={(e) => setShowArchivedEntities(e.target.checked)}
                />
                Show Archived
              </label>
              <button
                type="button"
                onClick={() => openEntityModal(undefined, commissionTab)}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-teal-600 px-4 text-xs font-semibold text-white hover:bg-teal-700"
              >
                <Plus className="h-4 w-4" />
                {commissionTab === "merchant" ? "Add Merchant" : "Add Trader / PSP"}
              </button>
            </div>
          </div>

          {/* 2 Explicit Commission Tabs: Merchant vs Trader / Commission */}
          <div
            role="tablist"
            aria-label="Commission Role Tabs"
            className="inline-flex rounded-xl border border-slate-200 bg-slate-100/80 p-1 gap-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={commissionTab === "merchant"}
              onClick={() => setCommissionTab("merchant")}
              className={`min-h-[38px] rounded-lg px-4 text-xs font-semibold transition-colors ${
                commissionTab === "merchant"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Merchant Commission (
              {(data.entities ?? []).filter((e) => e.role === "merchant" && (showArchivedEntities || !e.archived_at)).length}
              )
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={commissionTab === "trader"}
              onClick={() => setCommissionTab("trader")}
              className={`min-h-[38px] rounded-lg px-4 text-xs font-semibold transition-colors ${
                commissionTab === "trader"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Trader / Commission (
              {(data.entities ?? []).filter((e) => e.role === "trader" && (showArchivedEntities || !e.archived_at)).length}
              )
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {(data.entities ?? [])
              .filter((ent) => ent.role === commissionTab)
              .filter((ent) => showArchivedEntities || !ent.archived_at)
              .map((ent) => (
              <div
                key={ent.id}
                className={`rounded-xl border bg-white p-4 shadow-xs space-y-3 ${
                  ent.archived_at ? "border-slate-300 opacity-85" : "border-slate-200"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-slate-900">{ent.name}</span>
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-700">
                        {ent.role}
                      </span>
                      <span className="rounded bg-teal-50 px-2 py-0.5 text-[10px] font-bold text-teal-800">
                        {ent.currency_code}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-600 tabular-nums">
                      Commission: <strong>{ent.commission_pct}%</strong> + Flat{" "}
                      <strong>{ent.flat_fee}</strong>
                      {ent.role === "merchant" && Number(ent.rolling_reserve_pct) > 0
                        ? ` · Rolling Reserve (Indicative): ${ent.rolling_reserve_pct}%`
                        : ""}
                    </p>
                  </div>
                  <StatusBadge value={ent.is_active ? "active" : "inactive"} />
                </div>

                <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-2.5">
                  <button
                    type="button"
                    onClick={() => openEntityModal(ent)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    Edit Rate Master
                  </button>
                  <button
                    type="button"
                    onClick={() => openKycDrawer(ent)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    <ShieldCheck className="h-3.5 w-3.5 text-teal-400" />
                    Manage KYC & Files
                  </button>
                  {!ent.archived_at ? (
                    <button
                      type="button"
                      disabled={lifecycleBusyId === ent.id}
                      onClick={() => manageEntityLifecycle(ent.id, "archive")}
                      className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-800"
                    >
                      <Archive className="h-3.5 w-3.5" />
                      Archive
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={lifecycleBusyId === ent.id}
                      onClick={() => manageEntityLifecycle(ent.id, "recover")}
                      className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-3 text-xs font-semibold text-emerald-800"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Recover
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={lifecycleBusyId === ent.id}
                    onClick={() => manageEntityLifecycle(ent.id, "delete")}
                    className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* SUBTAB 4: DAILY FX MANAGER */}
      {subTab === "fx" ? (
        <section className="space-y-5">
          {isAdmin ? (
            <form
              onSubmit={submitDailyFx}
              className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Daily FX Rate Engine (1 USDT = X Local Currency)
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Adding or updating a rate for Date D and Currency C automatically recalculates USDT equivalents for ALL transactions on D in C (including fallback rows and superseding earlier manual overrides on D), while keeping other dates and historical fallback snapshots untouched.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={liveFxLoading}
                  onClick={fetchLiveMarketFx}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 text-teal-700 ${liveFxLoading ? "animate-spin" : ""}`} />
                  {liveFxLoading ? "Fetching..." : "Fetch Live Market Rates"}
                </button>
              </div>

              {liveFxFeed ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-800">
                      {liveFxFeed.isLiveFeed ? "Live Market FX Reference" : "Saved / Offline Reference"} ({liveFxFeed.source})
                    </span>
                    <span className="text-[11px] text-slate-500">Click a currency to apply to FX Editor</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(liveFxFeed.rates)
                      .filter(([code]) => code !== "USDT")
                      .map(([code, val]) => (
                        <button
                          key={code}
                          type="button"
                          onClick={() => {
                            setFxCurrency(code);
                            setFxRate(val);
                            setFxReason(`Live market reference (${liveFxFeed.source})`);
                            setFxImpact(null);
                          }}
                          className="rounded-lg border border-teal-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-teal-900 hover:bg-teal-50 tabular-nums"
                        >
                          1 USDT = {val} {code}
                        </button>
                      ))}
                  </div>
                </div>
              ) : null}

              {fxError ? (
                <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                  {fxError}
                </div>
              ) : null}
              {fxSuccess ? (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs font-medium text-emerald-900">
                  {fxSuccess}
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <div>
                  <label htmlFor="fx-date" className="block text-xs font-semibold text-slate-700">
                    Business Date
                  </label>
                  <input
                    id="fx-date"
                    type="date"
                    required
                    value={fxDate}
                    onChange={(e) => {
                      setFxDate(e.target.value);
                      setFxImpact(null);
                    }}
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="fx-curr" className="block text-xs font-semibold text-slate-700">
                    Currency
                  </label>
                  <select
                    id="fx-curr"
                    value={fxCurrency}
                    onChange={(e) => {
                      setFxCurrency(e.target.value);
                      setFxImpact(null);
                    }}
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                  >
                    {data.currencies
                      .filter((c) => c.code !== "USDT")
                      .map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.code} — {c.name}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="fx-val" className="block text-xs font-semibold text-slate-700">
                    1 USDT = X {fxCurrency}
                  </label>
                  <input
                    id="fx-val"
                    type="text"
                    inputMode="decimal"
                    required
                    value={fxRate}
                    onChange={(e) => {
                      setFxRate(e.target.value);
                      setFxImpact(null);
                    }}
                    placeholder="84.00"
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="fx-reason" className="block text-xs font-semibold text-slate-700">
                    Revision Reason
                  </label>
                  <input
                    id="fx-reason"
                    type="text"
                    value={fxReason}
                    onChange={(e) => setFxReason(e.target.value)}
                    placeholder="Daily treasury rate"
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
              </div>

              {fxImpact ? (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                  <div className="flex items-center gap-2 font-semibold">
                    <AlertTriangle className="h-4 w-4 text-amber-700" />
                    Recalculation Impact Preview for {fxDate} ({fxCurrency})
                  </div>
                  <p className="mt-1 tabular-nums">
                    Transactions to recalculate: <strong>{fxImpact.affected_tx_count}</strong> ·
                    Fallback rows updated: <strong>{fxImpact.fallback_tx_count}</strong> ·
                    Manual overrides superseded: <strong>{fxImpact.superseded_override_count}</strong>{" "}
                    (preserved in FX revision history) · Chargeback rows (stay 0 profit):{" "}
                    <strong>{fxImpact.chargeback_tx_count}</strong>
                  </p>
                </div>
              ) : null}

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!fxDate || !fxRate.trim()}
                  onClick={previewFxRecalculation}
                  className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                >
                  Preview Recalculation Impact
                </button>
                <button
                  type="submit"
                  disabled={fxSaving || !fxDate || !fxRate.trim()}
                  className="min-h-[44px] rounded-xl bg-teal-600 px-5 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
                >
                  {fxSaving ? "Saving & Recalculating..." : "Save Rate & Recalculate Date"}
                </button>
              </div>
            </form>
          ) : null}

          {/* Historical FX Spark Chart */}
          <FxHistorySparkChart
            currency={fxFilterCurrency || fxCurrency}
            points={data.dailyFx
              .filter((r) => r.currency_code === (fxFilterCurrency || fxCurrency))
              .map((r) => ({ rate_date: r.rate_date, rate_to_usdt: r.rate_to_usdt }))}
          />

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <h2 className="text-sm font-bold text-slate-900">Daily FX Rate Table</h2>
              <div className="flex flex-wrap gap-2">
                <select
                  value={fxFilterCurrency}
                  onChange={(e) => setFxFilterCurrency(e.target.value)}
                  className="min-h-[38px] rounded-lg border border-slate-300 px-2.5 text-xs"
                >
                  <option value="">All Currencies</option>
                  {data.currencies.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code}
                    </option>
                  ))}
                </select>
                <input
                  type="date"
                  value={fxFilterFrom}
                  onChange={(e) => setFxFilterFrom(e.target.value)}
                  className="min-h-[38px] rounded-lg border border-slate-300 px-2.5 text-xs"
                />
                <input
                  type="date"
                  value={fxFilterTo}
                  onChange={(e) => setFxFilterTo(e.target.value)}
                  className="min-h-[38px] rounded-lg border border-slate-300 px-2.5 text-xs"
                />
                {(fxFilterCurrency || fxFilterFrom || fxFilterTo) ? (
                  <button
                    type="button"
                    onClick={() => {
                      setFxFilterCurrency("");
                      setFxFilterFrom("");
                      setFxFilterTo("");
                    }}
                    className="min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-medium text-slate-600 hover:bg-slate-50"
                  >
                    Clear
                  </button>
                ) : null}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-3 py-2.5">Date</th>
                    <th className="px-3 py-2.5">Currency</th>
                    <th className="px-3 py-2.5 text-right">1 USDT = X Local</th>
                    <th className="px-3 py-2.5">Notes</th>
                    <th className="px-3 py-2.5">Updated</th>
                    {isAdmin ? <th className="px-3 py-2.5 text-right">Edit</th> : null}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.dailyFx.map((r) => (
                    <tr key={r.id}>
                      <td className="px-3 py-2.5 font-medium tabular-nums">{r.rate_date}</td>
                      <td className="px-3 py-2.5 font-bold">{r.currency_code}</td>
                      <td className="px-3 py-2.5 text-right font-semibold tabular-nums">
                        {formatFxRate(r.rate_to_usdt)} {r.currency_code}
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">{r.notes || "—"}</td>
                      <td className="px-3 py-2.5 text-slate-500 tabular-nums">
                        {formatDisplayDateTime(r.updated_at)}
                      </td>
                      {isAdmin ? (
                        <td className="px-3 py-2.5 text-right">
                          {r.currency_code !== "USDT" ? (
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setFxDate(r.rate_date);
                                  setFxCurrency(r.currency_code);
                                  setFxRate(r.rate_to_usdt);
                                  setFxReason(r.notes || "");
                                  setFxImpact(null);
                                }}
                                className="text-[11px] font-semibold text-teal-700 hover:underline"
                              >
                                Load into Editor
                              </button>
                              <button
                                type="button"
                                disabled={lifecycleBusyId === r.id}
                                onClick={() => deleteDailyFx(r.id)}
                                className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-rose-700 hover:underline disabled:opacity-50"
                              >
                                <Trash2 className="h-3 w-3" />
                                Delete
                              </button>
                            </div>
                          ) : null}
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {isAdmin && data.dailyFxRevisions?.length ? (
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
              <h2 className="text-sm font-bold text-slate-900">
                Complete FX Revision & Recalculation History
              </h2>
              <div className="divide-y divide-slate-100 text-xs">
                {data.dailyFxRevisions.map((rev) => (
                  <div key={rev.id} className="py-2.5 flex flex-wrap justify-between gap-2 tabular-nums">
                    <div>
                      <span className="font-bold">
                        {rev.rate_date} · {rev.currency_code}
                      </span>{" "}
                      · {rev.previous_rate ? `${formatFxRate(rev.previous_rate)} → ` : "Initial "}
                      <span className="font-semibold text-teal-700">{formatFxRate(rev.new_rate)}</span>
                      <span className="ml-2 text-slate-500">
                        (Recalculated {rev.affected_tx_count} tx, superseded {rev.superseded_override_count} overrides)
                      </span>
                    </div>
                    <div className="text-slate-500">
                      {rev.changed_by_email || "system"} · {formatDisplayDateTime(rev.changed_at)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Account Add/Edit Modal */}
      {accModalOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-base font-bold text-slate-900">
                {editingAccount ? "Edit Bank / Wallet" : "Add Bank / Wallet"}
              </h2>
              <button type="button" onClick={() => setAccModalOpen(false)} aria-label="Close modal">
                <X className="h-4 w-4" />
              </button>
            </div>
            {accError ? (
              <div className="mt-3 rounded-lg bg-rose-50 p-2.5 text-xs text-rose-800">{accError}</div>
            ) : null}
            <form onSubmit={saveAccount} className="mt-4 space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Account Holder Name
                  </label>
                  <input
                    type="text"
                    required
                    value={accHolderName}
                    onChange={(e) => setAccHolderName(e.target.value)}
                    placeholder="Legal holder / beneficiary name"
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Bank Name
                  </label>
                  <input
                    type="text"
                    required
                    value={accBankName}
                    onChange={(e) => setAccBankName(e.target.value)}
                    placeholder="e.g. HDFC Bank / TRC20 Custody"
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Account Number / IBAN / Wallet Address{" "}
                    {editingAccount ? "(Optional)" : ""}
                  </label>
                  <input
                    type="text"
                    required={!editingAccount}
                    value={accIdent}
                    placeholder={
                      editingAccount
                        ? `Current: ${editingAccount.masked_identifier}`
                        : "Account number, IBAN, or wallet address"
                    }
                    onChange={(e) => setAccIdent(e.target.value)}
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    IFSC Code
                  </label>
                  <input
                    type="text"
                    value={accIfsc}
                    onChange={(e) => setAccIfsc(e.target.value.toUpperCase())}
                    placeholder="e.g. HDFC0001234 (optional for crypto)"
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm font-mono uppercase"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Account Category
                  </label>
                  <select
                    value={accCategory}
                    onChange={(e) =>
                      setAccCategory(
                        e.target.value as
                          | "current"
                          | "savings"
                          | "corporate"
                          | "escrow"
                          | "crypto_wallet"
                          | "other"
                      )
                    }
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
                  >
                    <option value="current">Current Account</option>
                    <option value="savings">Savings Account</option>
                    <option value="corporate">Corporate / Settlement Account</option>
                    <option value="escrow">Escrow Account</option>
                    <option value="crypto_wallet">Crypto Wallet</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Daily Account Limit (Day-by-Day · 0 = Unlimited)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={accDailyLimit}
                    onChange={(e) => setAccDailyLimit(e.target.value)}
                    placeholder="0"
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                  />
                </div>
              </div>

              {!editingAccount ? (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">Account Type</label>
                    <select
                      value={accType}
                      onChange={(e) => {
                        const val = e.target.value as "bank" | "wallet";
                        setAccType(val);
                        if (val === "wallet" && accCategory === "current") {
                          setAccCategory("crypto_wallet");
                        } else if (val === "bank" && accCategory === "crypto_wallet") {
                          setAccCategory("current");
                        }
                      }}
                      className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
                    >
                      <option value="bank">Bank Account</option>
                      <option value="wallet">Crypto Wallet</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">Currency</label>
                    <select
                      value={accCurrency}
                      onChange={(e) => setAccCurrency(e.target.value)}
                      className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
                    >
                      {data.currencies.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.code}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ) : null}

              <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={accActive}
                  onChange={(e) => setAccActive(e.target.checked)}
                />
                Active (deactivating preserves history and blocks new postings)
              </label>
              <div>
                <label className="block text-xs font-semibold text-slate-700">Internal Notes</label>
                <textarea
                  rows={2}
                  value={accNotes}
                  onChange={(e) => setAccNotes(e.target.value)}
                  placeholder="Optional branch / custody / operational notes"
                  className="mt-1 w-full rounded-xl border border-slate-300 p-2.5 text-xs"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAccModalOpen(false)}
                  className="min-h-[42px] rounded-xl border border-slate-300 px-4 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={accSaving}
                  className="min-h-[42px] rounded-xl bg-teal-600 px-5 text-xs font-semibold text-white"
                >
                  {accSaving ? "Saving..." : "Save Account"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Day-by-Day Account Daily Limit Modal */}
      {limitModalAcc ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Day-by-Day Account Limit
                </h2>
                <p className="text-xs text-slate-500">
                  {limitModalAcc.bank_name || limitModalAcc.name} · {limitModalAcc.currency_code}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLimitModalAcc(null)}
                aria-label="Close daily limit modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {limitError ? (
              <div className="rounded-lg bg-rose-50 p-2.5 text-xs text-rose-800">{limitError}</div>
            ) : null}
            <form onSubmit={saveDailyLimit} className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Effective Business Date
                  </label>
                  <input
                    type="date"
                    required
                    value={limitDateInput}
                    onChange={(e) => setLimitDateInput(e.target.value)}
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Daily Limit ({limitModalAcc.currency_code}, 0 = Unlimited)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={limitAmountInput}
                    onChange={(e) => setLimitAmountInput(e.target.value)}
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Adjustment Note / Reason
                </label>
                <input
                  type="text"
                  value={limitReasonInput}
                  onChange={(e) => setLimitReasonInput(e.target.value)}
                  placeholder="e.g. Increased daily cap for weekend settlement volume"
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-xs"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setLimitModalAcc(null)}
                  className="min-h-[40px] rounded-xl border border-slate-300 px-4 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={limitSaving}
                  className="min-h-[40px] rounded-xl bg-teal-600 px-5 text-xs font-semibold text-white"
                >
                  {limitSaving ? "Updating..." : "Save Daily Limit"}
                </button>
              </div>
            </form>

            <div className="border-t border-slate-200 pt-3">
              <h3 className="text-xs font-bold text-slate-800">
                Daily Limit Revision History
              </h3>
              {limitLoadingHistory ? (
                <p className="mt-2 text-xs text-slate-500">Loading history...</p>
              ) : limitHistoryRows.length === 0 ? (
                <p className="mt-2 text-xs text-slate-500">
                  No day-by-day limit adjustments logged yet.
                </p>
              ) : (
                <div className="mt-2 max-h-48 overflow-y-auto space-y-1.5">
                  {limitHistoryRows.map((h) => (
                    <div
                      key={h.id}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                    >
                      <div className="flex items-center justify-between font-semibold tabular-nums text-slate-900">
                        <span>{h.limit_date}</span>
                        <span>
                          {h.previous_limit} &rarr; {h.new_limit} {limitModalAcc.currency_code}
                        </span>
                      </div>
                      {h.reason ? (
                        <p className="mt-0.5 text-[11px] text-slate-600">{h.reason}</p>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* Entity Add/Edit Modal */}
      {entModalOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-base font-bold text-slate-900">
                {editingEntity ? "Edit Entity & Rate Schedule" : "Add Merchant / Trader"}
              </h2>
              <button type="button" onClick={() => setEntModalOpen(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            {entError ? (
              <div className="mt-3 rounded-lg bg-rose-50 p-2.5 text-xs text-rose-800">{entError}</div>
            ) : null}
            <form onSubmit={saveEntity} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700">Entity Name</label>
                <input
                  type="text"
                  required
                  value={entName}
                  onChange={(e) => setEntName(e.target.value)}
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Role</label>
                  <select
                    disabled={Boolean(editingEntity)}
                    value={entRole}
                    onChange={(e) => setEntRole(e.target.value as "merchant" | "trader")}
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm disabled:bg-slate-100"
                  >
                    <option value="merchant">Merchant</option>
                    <option value="trader">Trader / PSP</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Currency</label>
                  <select
                    disabled={Boolean(editingEntity)}
                    value={entCurrency}
                    onChange={(e) => setEntCurrency(e.target.value)}
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm disabled:bg-slate-100"
                  >
                    {data.currencies.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Comm %</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={entPct}
                    onChange={(e) => setEntPct(e.target.value)}
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Flat Fee</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={entFlat}
                    onChange={(e) => setEntFlat(e.target.value)}
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Reserve %</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={entReserve}
                    onChange={(e) => setEntReserve(e.target.value)}
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={entActive}
                  onChange={(e) => setEntActive(e.target.checked)}
                />
                Active
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEntModalOpen(false)}
                  className="min-h-[42px] rounded-xl border border-slate-300 px-4 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={entSaving}
                  className="min-h-[42px] rounded-xl bg-teal-600 px-5 text-xs font-semibold text-white"
                >
                  {entSaving ? "Saving..." : "Save Entity"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* KYC Drawer / Modal (Admin Only) */}
      {kycEntity ? (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Secure Entity KYC"
        >
          <div className="w-full max-w-3xl rounded-2xl bg-white p-5 shadow-2xl max-h-[92vh] overflow-y-auto space-y-5">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Private Entity KYC — {kycEntity.name} ({kycEntity.currency_code})
                </h2>
                <p className="text-xs text-slate-500">
                  Documents reside in a private bucket with auto-compression (300–500 KB), short-lived signed URLs, and audited view/upload/delete history.
                </p>
              </div>
              <button type="button" onClick={() => setKycEntity(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>

            {kycError ? (
              <div className="rounded-lg bg-rose-50 p-3 text-xs text-rose-800">{kycError}</div>
            ) : null}

            <form onSubmit={saveKycRecord} className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                Attach New KYC Record & Multi-File Proof
              </h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <input
                  type="text"
                  required
                  placeholder="Full Legal Name"
                  value={kycLegalName}
                  onChange={(e) => setKycLegalName(e.target.value)}
                  className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-xs"
                />
                <input
                  type="text"
                  required
                  placeholder="ID / License Number (masked in audit logs)"
                  value={kycIdNumber}
                  onChange={(e) => setKycIdNumber(e.target.value)}
                  className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-xs"
                />
                <input
                  type="text"
                  required
                  placeholder="Document Type (e.g. Passport, Trade License)"
                  value={kycDocType}
                  onChange={(e) => setKycDocType(e.target.value)}
                  className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-xs"
                />
                <select
                  value={kycStatus}
                  onChange={(e) =>
                    setKycStatus(e.target.value as "pending" | "verified" | "rejected" | "expired")
                  }
                  className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-xs"
                >
                  <option value="pending">Pending Verification</option>
                  <option value="verified">Verified</option>
                  <option value="rejected">Rejected</option>
                  <option value="expired">Expired</option>
                </select>
              </div>

              <div>
                <label className="inline-flex min-h-[42px] cursor-pointer items-center gap-2 rounded-xl border border-dashed border-teal-400 bg-white px-4 text-xs font-semibold text-teal-800 hover:bg-teal-50">
                  <Upload className="h-4 w-4" />
                  {kycUploading
                    ? "Compressing & Uploading..."
                    : "Upload Multiple KYC Photos / PDFs"}
                  <input
                    type="file"
                    multiple
                    accept="image/jpeg,image/png,image/webp,application/pdf"
                    onChange={(e) => handleKycFilesSelected(e.target.files)}
                    className="hidden"
                  />
                </label>
                {kycUploadedFiles.length > 0 ? (
                  <ul className="mt-2 space-y-1 text-xs text-slate-700">
                    {kycUploadedFiles.map((f) => (
                      <li key={f.id} className="flex items-center justify-between rounded bg-white px-2.5 py-1 border border-slate-200">
                        <span>
                          {f.original_filename} ({(f.size_bytes / 1024).toFixed(1)} KB)
                          {f.compressionNote ? ` · ${f.compressionNote}` : ""}
                        </span>
                        <button
                          type="button"
                          onClick={() => removeDraftKycFile(f.id)}
                          className="text-[11px] font-semibold text-rose-700 hover:underline"
                        >
                          Remove
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>

              <button
                type="submit"
                disabled={kycSaving || kycUploading}
                className="min-h-[42px] rounded-xl bg-teal-600 px-4 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
              >
                {kycSaving ? "Saving KYC..." : "Save KYC Record"}
              </button>
            </form>

            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                  Existing KYC Records ({kycRecords.length})
                </h3>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setMaskSensitive((m) => !m)}
                    className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    {maskSensitive ? "Show Unmasked IDs" : "Mask IDs"}
                  </button>
                  <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showArchivedKyc}
                      onChange={(e) => {
                        const next = e.target.checked;
                        setShowArchivedKyc(next);
                        if (kycEntity) void openKycDrawer(kycEntity, next);
                      }}
                    />
                    Show Archived KYC
                  </label>
                </div>
              </div>
              {kycLoading ? (
                <LoadingPanel label="Loading KYC records..." />
              ) : kycRecords.length === 0 ? (
                <EmptyState
                  title="No KYC Records"
                  description="Attach legal verification documents above."
                />
              ) : (
                kycRecords.map((rec) => {
                  const isBusy = kycUpdatingId === rec.id;
                  const revealedId = revealedKycIds[rec.id];
                  const shownKycId = isAdmin
                    ? maskSensitive
                      ? revealedId ?? rec.id_number_masked
                      : rec.id_number_full || rec.id_number_masked
                    : rec.id_number_masked;
                  return (
                  <div
                    key={rec.id}
                    className={`rounded-xl border p-4 text-xs space-y-2.5 ${
                      rec.archived_at ? "border-slate-300 bg-slate-50/70 opacity-85" : "border-slate-200"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-sm font-bold text-slate-900">{rec.full_legal_name}</span>
                        <span className="ml-2 font-mono text-slate-700">
                          {shownKycId}
                        </span>
                        {maskSensitive ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => toggleRevealKycId(rec.id)}
                            className="ml-1.5 text-[11px] font-semibold text-teal-700 hover:underline disabled:opacity-50"
                          >
                            {revealedId ? "Hide ID" : "Reveal ID"}
                          </button>
                        ) : null}
                        <span className="ml-2 text-slate-600">· {rec.document_type}</span>
                        {rec.archived_at ? (
                          <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            Archived
                          </span>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge value={rec.kyc_status} />
                        <select
                          aria-label={`Change KYC status for ${rec.full_legal_name}`}
                          disabled={isBusy}
                          value={rec.kyc_status}
                          onChange={(e) =>
                            updateKycRecord(rec.id, {
                              kycStatus: e.target.value as "pending" | "verified" | "rejected" | "expired",
                            })
                          }
                          className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-2 text-[11px] font-medium"
                        >
                          <option value="pending">Pending</option>
                          <option value="verified">Verified</option>
                          <option value="rejected">Rejected</option>
                          <option value="expired">Expired</option>
                        </select>
                        {!rec.archived_at ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => manageKycLifecycle(rec.id, "archive")}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 text-amber-800 hover:bg-amber-100"
                          >
                            <Archive className="h-3.5 w-3.5" />
                            Archive
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => manageKycLifecycle(rec.id, "recover")}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-emerald-800 hover:bg-emerald-100"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Recover
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => deleteKycRecord(rec.id)}
                          aria-label={`Delete KYC ${rec.full_legal_name}`}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-rose-700 hover:bg-rose-100"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Delete KYC
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={kycDraftNotes[rec.id] ?? ""}
                        onChange={(e) =>
                          setKycDraftNotes((prev) => ({ ...prev, [rec.id]: e.target.value }))
                        }
                        placeholder="Compliance review notes..."
                        className="flex-1 min-w-[180px] min-h-[34px] rounded-lg border border-slate-200 px-2.5 text-[11px]"
                      />
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          updateKycRecord(rec.id, { notes: kycDraftNotes[rec.id] ?? "" })
                        }
                        className="min-h-[34px] rounded-lg border border-slate-300 px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Save Notes
                      </button>
                      <label className="inline-flex min-h-[34px] cursor-pointer items-center gap-1 rounded-lg border border-dashed border-teal-400 bg-teal-50/40 px-2.5 text-[11px] font-semibold text-teal-800 hover:bg-teal-50">
                        <Upload className="h-3.5 w-3.5" />
                        Add File
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp,application/pdf"
                          onChange={(e) => addFileToExistingKyc(rec.id, e.target.files?.[0] ?? null)}
                          className="hidden"
                        />
                      </label>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {rec.files.map((f) => (
                        <div
                          key={f.id}
                          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5"
                        >
                          <button
                            type="button"
                            onClick={() => setViewerFileId(f.id)}
                            className="inline-flex items-center gap-1 font-semibold text-teal-700 hover:underline"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            {f.original_filename} ({(f.size_bytes / 1024).toFixed(0)} KB)
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteFileObject(f.id)}
                            aria-label={`Delete file ${f.original_filename}`}
                            className="text-rose-600 hover:text-rose-800"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      ) : null}

      <DocumentViewerModal
        fileId={viewerFileId}
        title="Private KYC Document"
        onClose={() => setViewerFileId(null)}
      />
    </div>
  );
}
