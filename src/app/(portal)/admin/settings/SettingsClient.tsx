"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  Clock,
  DatabaseBackup,
  Download,
  FileDown,
  KeyRound,
  Lock,
  LockOpen,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  COMMON_TIMEZONES,
  type ExportPeriodType,
  formatDisplayDateTime,
  resolveExportDateRange,
  todayBusinessDate,
} from "@/lib/domain/time";
import { adminFetch } from "@/lib/client/admin-approval";
import {
  invalidateFastCache,
  readFastCache,
  writeFastCache,
} from "@/lib/client/fast-cache";
import { PersonalTwoFactorCard } from "@/components/auth/PersonalTwoFactorCard";
import { TotpQrCard } from "@/components/auth/TotpQrCard";
import { AdminTableSkeleton } from "@/components/Skeletons";

const EXPORT_MODULES = [
  { key: "transactions", label: "Transactions Ledger (UTR, Fees, Profit)" },
  { key: "accounts", label: "Bank Accounts & Crypto Wallets" },
  { key: "entities", label: "Merchants, Traders/PSPs & Commission Master" },
  { key: "payouts", label: "Payouts & Settlement Approval Queue" },
  { key: "transfers", label: "Internal Transfers & Conversions" },
  { key: "disputes", label: "Chargebacks, Refunds & Timeline" },
  { key: "fx", label: "Daily FX Rates & Revision History" },
  { key: "ledger", label: "Double-Entry Accounting Ledger Postings" },
  { key: "kyc", label: "KYC Records & Uploaded File Metadata" },
  { key: "users", label: "Users, Staff Accounts & 2FA Status" },
  { key: "currencies", label: "Configurable Currencies & Decimal Scales" },
  { key: "ops", label: "Notifications, Schedules & Auto-Reconcile" },
  { key: "audit", label: "Complete Chronological Audit History" },
] as const;

type ExportModuleKey = (typeof EXPORT_MODULES)[number]["key"];
import type { CurrencyConfig } from "@/lib/types";
import { ErrorBanner } from "@/components/StateViews";
import { StatusBadge } from "@/components/StatusBadge";

interface DiagnosticsData {
  runtimeMode: string;
  reconciledCount: number;
  discrepancyCount: number;
  stats: {
    tx_total: string;
    tx_cleared: string;
    tx_pending: string;
    tx_chargeback: string;
    tx_voided: string;
    ledger_count: string;
    disputes_active: string;
    audit_count: string;
  } | null;
  orphanFiles: Array<{
    id: string;
    category: string;
    original_filename: string;
    size_bytes: number;
    created_at: string;
  }>;
}

interface SettingsData {
  settings: {
    business_timezone: string;
    rounding_mode: string;
    utr_uniqueness_scope: string;
    default_signed_url_ttl_seconds: number;
  };
  currencies: CurrencyConfig[];
}

export function SettingsClient({
  isMainAdmin,
  initialData = null,
}: {
  isMainAdmin: boolean;
  initialData?: SettingsData | null;
}) {
  const [data, setData] = useState<SettingsData | null>(initialData);
  const [loading, setLoading] = useState(!initialData);
  const [error, setError] = useState<string | null>(null);
  const [tz, setTz] = useState(initialData?.settings.business_timezone ?? "Asia/Kolkata");
  const [ttl, setTtl] = useState(
    String(initialData?.settings.default_signed_url_ttl_seconds ?? 60)
  );
  const skipInitialLoadRef = useRef(Boolean(initialData));
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [scale, setScale] = useState("2");
  const [saving, setSaving] = useState(false);

  // Edit currency inline
  const [editingCurrencyCode, setEditingCurrencyCode] = useState<string | null>(null);
  const [editCurrName, setEditCurrName] = useState("");
  const [editCurrSymbol, setEditCurrSymbol] = useState("");

  // Admin password rotation
  const [curPassword, setCurPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [passMsg, setPassMsg] = useState<string | null>(null);
  const [passSaving, setPassSaving] = useState(false);

  // Admin System Diagnostics & Orphan File Cleanup
  const [diag, setDiag] = useState<DiagnosticsData | null>(null);
  const [cleaningOrphans, setCleaningOrphans] = useState(false);
  const [diagMsg, setDiagMsg] = useState<string | null>(null);

  // Automated Database Backup & Recovery Center
  const [snapshots, setSnapshots] = useState<
    Array<{
      id: string;
      label: string;
      snapshot_type: string;
      row_counts: Record<string, number>;
      checksum: string;
      created_at: string;
      created_by_email?: string | null;
    }>
  >([]);
  const [backupIntervalHours, setBackupIntervalHours] = useState("24");
  const [lastAutoBackupAt, setLastAutoBackupAt] = useState<string | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupMsg, setBackupMsg] = useState<string | null>(null);

  // Selective Date-Range & Content Export Center
  const [exportPeriodType, setExportPeriodType] = useState<ExportPeriodType>("daily");
  const [exportSelectedDay, setExportSelectedDay] = useState(() => todayBusinessDate("Asia/Kolkata"));
  const [exportSelectedWeek, setExportSelectedWeek] = useState("");
  const [exportSelectedMonth, setExportSelectedMonth] = useState(() =>
    todayBusinessDate("Asia/Kolkata").slice(0, 7)
  );
  const [exportSelectedYear, setExportSelectedYear] = useState(() =>
    todayBusinessDate("Asia/Kolkata").slice(0, 4)
  );
  const [exportDateFrom, setExportDateFrom] = useState(() => todayBusinessDate("Asia/Kolkata"));
  const [exportDateTo, setExportDateTo] = useState(() => todayBusinessDate("Asia/Kolkata"));
  const [exportFormat, setExportFormat] = useState<"html" | "xlsx" | "json">("html");
  const [exportSections, setExportSections] = useState<ExportModuleKey[]>([
    "transactions",
    "accounts",
    "entities",
    "payouts",
    "disputes",
    "fx",
  ]);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportMsg, setExportMsg] = useState<string | null>(null);

  // Hidden & Password-Gated Danger Zone Lock
  const [dangerZoneUnlocked, setDangerZoneUnlocked] = useState(false);
  const [dangerUnlockOpen, setDangerUnlockOpen] = useState(false);
  const [dangerUnlockPass, setDangerUnlockPass] = useState("");
  const [dangerUnlockBusy, setDangerUnlockBusy] = useState(false);
  const [dangerUnlockError, setDangerUnlockError] = useState<string | null>(null);

  // Danger Zone: 3-Step Factory Reset + 10-Digit Master Security PIN + Authenticator App TOTP 2FA
  const [hasMasterPin, setHasMasterPin] = useState<boolean | null>(null);
  const [totpEnabled, setTotpEnabled] = useState<boolean | null>(null);
  const [pinSetupOpen, setPinSetupOpen] = useState(false);
  const [pinSetupAdminPass, setPinSetupAdminPass] = useState("");
  const [pinCurrentMaster, setPinCurrentMaster] = useState("");
  const [pinNewMaster, setPinNewMaster] = useState("");
  const [pinBusy, setPinBusy] = useState(false);
  const [pinMsg, setPinMsg] = useState<string | null>(null);

  const [totpSetupOpen, setTotpSetupOpen] = useState(false);
  const [totpSecret, setTotpSecret] = useState<string | null>(null);
  const [totpUri, setTotpUri] = useState<string | null>(null);
  const [totpVerifyCode, setTotpVerifyCode] = useState("");
  const [totpBackupCodes, setTotpBackupCodes] = useState<string[]>([]);
  const [totpBusy, setTotpBusy] = useState(false);
  const [totpMsg, setTotpMsg] = useState<string | null>(null);
  const [replaceTotpOpen, setReplaceTotpOpen] = useState(false);
  const [replaceTotpPass, setReplaceTotpPass] = useState("");
  const [replaceTotpCode, setReplaceTotpCode] = useState("");

  const [resetIncludeStaff, setResetIncludeStaff] = useState(false);
  const [resetIncludeCurrencies, setResetIncludeCurrencies] = useState(false);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetStep, setResetStep] = useState<1 | 2 | 3>(1);
  const [resetChallengeId, setResetChallengeId] = useState("");
  const [resetAdminPass, setResetAdminPass] = useState("");
  const [resetMasterPin, setResetMasterPin] = useState("");
  const [resetAuthCode, setResetAuthCode] = useState("");
  const [resetConfirmText, setResetConfirmText] = useState("");
  const [resetDownloadedFile, setResetDownloadedFile] = useState<string | null>(null);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetStepError, setResetStepError] = useState<string | null>(null);
  const [resetMsg, setResetMsg] = useState<string | null>(null);

  const loadMasterPinStatus = useCallback(async () => {
    if (!isMainAdmin) return;
    try {
      const res = await fetch("/api/admin/factory-reset", { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as { hasMasterPin?: boolean; totpEnabled?: boolean };
      setHasMasterPin(Boolean(json.hasMasterPin));
      setTotpEnabled(Boolean(json.totpEnabled));
    } catch {
      // Non-blocking
    }
  }, [isMainAdmin]);

  const loadBackups = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/backup?list=1", { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as {
        snapshots?: typeof snapshots;
        autoBackupIntervalHours?: number;
        lastAutoBackupAt?: string | null;
      };
      setSnapshots(json.snapshots ?? []);
      if (json.autoBackupIntervalHours) {
        setBackupIntervalHours(String(json.autoBackupIntervalHours));
      }
      setLastAutoBackupAt(json.lastAutoBackupAt ?? null);
    } catch {
      // Non-blocking
    }
  }, []);

  const loadDiagnostics = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/diagnostics", { cache: "no-store" });
      if (res.ok) {
        setDiag((await res.json()) as DiagnosticsData);
      }
    } catch {
      // Non-blocking
    }
  }, []);

  const load = useCallback(async () => {
    setError(null);
    const cached = readFastCache<SettingsData>("admin:settings");
    if (cached) {
      setData(cached);
      setTz(cached.settings.business_timezone);
      setTtl(String(cached.settings.default_signed_url_ttl_seconds));
      setLoading(false);
    }
    try {
      const res = await fetch("/api/admin/settings", { cache: "no-store" });
      const json = (await res.json()) as SettingsData & { error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to load settings");
      setData(json);
      setTz(json.settings.business_timezone);
      setTtl(String(json.settings.default_signed_url_ttl_seconds));
      writeFastCache("admin:settings", json);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load settings");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initialData) {
      writeFastCache("admin:settings", initialData);
    }
  }, [initialData]);

  useEffect(() => {
    if (skipInitialLoadRef.current) {
      skipInitialLoadRef.current = false;
    } else {
      void load();
    }
    void loadDiagnostics();
    void loadBackups();
    void loadMasterPinStatus();
    const onSecurityChange = () => {
      void loadMasterPinStatus();
    };
    const onRealtimeSync = (ev: Event) => {
      const detail = (ev as CustomEvent<{ topic?: string; topics?: string[] }>).detail;
      const topics = detail?.topics ?? (detail?.topic ? [detail.topic] : []);
      if (
        topics.length === 0 ||
        topics.some((t) =>
          ["app_settings", "currencies", "factory_reset", "profiles", "reconnect"].includes(t)
        )
      ) {
        invalidateFastCache("admin:settings");
        void load();
        void loadDiagnostics();
        void loadBackups();
        void loadMasterPinStatus();
      }
    };
    window.addEventListener("portal:security-updated", onSecurityChange);
    window.addEventListener("portal:realtime-sync", onRealtimeSync);
    return () => {
      window.removeEventListener("portal:security-updated", onSecurityChange);
      window.removeEventListener("portal:realtime-sync", onRealtimeSync);
    };
  }, [load, loadDiagnostics, loadBackups, loadMasterPinStatus]);

  const downloadBackupJson = async () => {
    setBackupBusy(true);
    setBackupMsg(null);
    setError(null);
    try {
      const res = await fetch("/api/admin/backup", { cache: "no-store" });
      if (!res.ok) throw new Error("Backup export failed");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `settlement-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setBackupMsg("Full JSON database backup downloaded and logged.");
      await loadBackups();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Backup download failed");
    } finally {
      setBackupBusy(false);
    }
  };

  const createAutoSnapshot = async () => {
    setBackupBusy(true);
    setBackupMsg(null);
    setError(null);
    try {
      const res = await adminFetch("/api/admin/backup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "create_auto_backup" }),
      });
      const json = (await res.json()) as { checksum?: string; error?: string };
      if (!res.ok) throw new Error(json.error || "Snapshot failed");
      setBackupMsg(`Automated server backup saved (SHA-256 ${json.checksum?.slice(0, 12)}...).`);
      await loadBackups();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Snapshot failed");
    } finally {
      setBackupBusy(false);
    }
  };

  const saveBackupSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    setBackupBusy(true);
    setBackupMsg(null);
    setError(null);
    try {
      const hrs = Number(backupIntervalHours);
      if (!Number.isInteger(hrs) || hrs < 1 || hrs > 720) {
        throw new Error("Backup interval must be 1 to 720 hours.");
      }
      const res = await adminFetch("/api/admin/backup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update_schedule", intervalHours: hrs }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Schedule update failed");
      setBackupMsg(`Auto-backup interval updated to every ${hrs} hour(s).`);
      await loadBackups();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Schedule update failed");
    } finally {
      setBackupBusy(false);
    }
  };

  const restoreFromBackupFile = async (file: File | null) => {
    if (!file) return;
    setBackupBusy(true);
    setBackupMsg(null);
    setError(null);
    try {
      const text = await file.text();
      const snapshot = JSON.parse(text) as {
        version: "portal-backup-v1";
        checksum: string;
        data: Record<string, Record<string, unknown>[]>;
      };
      const res = await adminFetch("/api/admin/backup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "restore", snapshot }),
      });
      const json = (await res.json()) as { restoredCounts?: Record<string, number>; error?: string };
      if (!res.ok) throw new Error(json.error || "Restore failed");
      const summary = Object.entries(json.restoredCounts ?? {})
        .map(([k, v]) => `${k}: ${v}`)
        .join(", ");
      setBackupMsg(`Database configuration & non-destructive records recovered (${summary}).`);
      await Promise.all([load(), loadDiagnostics(), loadBackups()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Backup file restore failed");
    } finally {
      setBackupBusy(false);
    }
  };

  const toggleExportSection = (key: ExportModuleKey) => {
    setExportSections((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
    );
  };

  const resolvedExportPreview = useMemo(() => {
    try {
      return resolveExportDateRange(
        exportPeriodType,
        {
          selectedDate: exportSelectedDay,
          selectedWeek: exportSelectedWeek || undefined,
          selectedMonth: exportSelectedMonth,
          selectedYear: exportSelectedYear,
          dateFrom: exportDateFrom,
          dateTo: exportDateTo,
        },
        tz
      );
    } catch (err) {
      return {
        dateFrom: null,
        dateTo: null,
        label: err instanceof Error ? err.message : "Select valid period",
      };
    }
  }, [
    exportPeriodType,
    exportSelectedDay,
    exportSelectedWeek,
    exportSelectedMonth,
    exportSelectedYear,
    exportDateFrom,
    exportDateTo,
    tz,
  ]);

  const downloadSelectiveExport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (exportSections.length === 0) {
      setError("Select at least one website module to download.");
      return;
    }
    setExportBusy(true);
    setExportMsg(null);
    setError(null);
    try {
      const res = await adminFetch("/api/admin/selective-export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          periodType: exportPeriodType,
          selectedDate: exportPeriodType === "selected_day" ? exportSelectedDay : undefined,
          selectedWeek: exportPeriodType === "selected_week" ? exportSelectedWeek : undefined,
          selectedMonth: exportPeriodType === "selected_month" ? exportSelectedMonth : undefined,
          selectedYear: exportPeriodType === "selected_year" ? exportSelectedYear : undefined,
          dateFrom: exportPeriodType === "custom" ? exportDateFrom : undefined,
          dateTo: exportPeriodType === "custom" ? exportDateTo : undefined,
          format: exportFormat,
          sections: exportSections,
        }),
      });
      if (!res.ok) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errJson.error || "Selective export failed");
      }

      const filenameHeader = res.headers.get("X-Export-Filename");
      const filename = filenameHeader || `portal-export-${exportPeriodType}.${exportFormat}`;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      setExportMsg(
        `Downloaded "${filename}" (${exportSections.length} module(s) · ${resolvedExportPreview.label}).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to download selective export");
    } finally {
      setExportBusy(false);
    }
  };

  const unlockDangerZone = async (e: React.FormEvent) => {
    e.preventDefault();
    setDangerUnlockBusy(true);
    setDangerUnlockError(null);
    try {
      const res = await fetch("/api/admin/factory-reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "unlock_zone", adminPassword: dangerUnlockPass }),
      });
      const json = (await res.json()) as { unlocked?: boolean; error?: string };
      if (!res.ok || !json.unlocked) {
        throw new Error(json.error || "Invalid Admin password.");
      }
      setDangerZoneUnlocked(true);
      setDangerUnlockOpen(false);
      setDangerUnlockPass("");
      setDangerUnlockError(null);
      await loadMasterPinStatus();
    } catch (err) {
      setDangerUnlockError(err instanceof Error ? err.message : "Password verification failed");
    } finally {
      setDangerUnlockBusy(false);
    }
  };

  const saveMasterPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinBusy(true);
    setPinMsg(null);
    setError(null);
    try {
      const res = await fetch("/api/admin/factory-reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "set_master_pin",
          adminPassword: pinSetupAdminPass,
          currentMasterPin: hasMasterPin ? pinCurrentMaster : undefined,
          newMasterPin: pinNewMaster,
        }),
      });
      const json = (await res.json()) as { hasMasterPin?: boolean; error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to update 10-digit Master PIN");
      setHasMasterPin(true);
      setPinSetupOpen(false);
      setPinSetupAdminPass("");
      setPinCurrentMaster("");
      setPinNewMaster("");
      setPinMsg("10-Digit Master Factory-Reset Security PIN saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save 10-digit PIN");
    } finally {
      setPinBusy(false);
    }
  };

  const beginTotpLink = async () => {
    setTotpBusy(true);
    setTotpMsg(null);
    setError(null);
    try {
      const res = await fetch("/api/auth/2fa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "begin_totp" }),
      });
      const json = (await res.json()) as { secret?: string; otpauthUri?: string; error?: string };
      if (!res.ok || !json.secret) throw new Error(json.error || "Failed to initialize Authenticator setup");
      setTotpSecret(json.secret);
      setTotpUri(json.otpauthUri || null);
      setTotpSetupOpen(true);
      setTotpVerifyCode("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to initialize Authenticator setup");
    } finally {
      setTotpBusy(false);
    }
  };

  const confirmTotpLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setTotpBusy(true);
    setTotpMsg(null);
    setError(null);
    try {
      const res = await fetch("/api/auth/2fa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "confirm_totp", code: totpVerifyCode }),
      });
      const json = (await res.json()) as {
        totpEnabled?: boolean;
        backupCodes?: string[];
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || "Invalid 6-digit Authenticator code");
      setTotpEnabled(true);
      setTotpSecret(null);
      setTotpUri(null);
      setTotpVerifyCode("");
      setTotpSetupOpen(false);
      setTotpBackupCodes(json.backupCodes ?? []);
      setTotpMsg("Authenticator App (TOTP 2FA) linked & verified for login and permanent delete.");
      window.dispatchEvent(new CustomEvent("portal:security-updated"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to verify Authenticator code");
    } finally {
      setTotpBusy(false);
    }
  };

  const replaceOrRemoveTotp = async (mode: "remove" | "replace") => {
    setTotpBusy(true);
    setTotpMsg(null);
    setError(null);
    try {
      const res = await fetch("/api/auth/2fa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "disable_totp",
          adminPassword: replaceTotpPass,
          code: replaceTotpCode,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to remove linked Authenticator App");
      setTotpEnabled(false);
      setTotpBackupCodes([]);
      setReplaceTotpPass("");
      setReplaceTotpCode("");
      setReplaceTotpOpen(false);
      window.dispatchEvent(new CustomEvent("portal:security-updated"));

      if (mode === "replace") {
        await beginTotpLink();
        setTotpMsg("Previous Authenticator removed. Pair your new Authenticator App below.");
      } else {
        setTotpMsg("Authenticator App removed. Until re-linked, login uses Email + Password only.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update Authenticator App");
    } finally {
      setTotpBusy(false);
    }
  };

  const openFactoryResetWizard = () => {
    setResetStep(1);
    setResetChallengeId("");
    setResetAdminPass("");
    setResetMasterPin("");
    setResetAuthCode("");
    setResetConfirmText("");
    setResetDownloadedFile(null);
    setResetStepError(null);
    setResetModalOpen(true);
  };

  const submitFactoryResetStep = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetBusy(true);
    setResetStepError(null);
    try {
      if (resetStep === 1) {
        const res = await fetch("/api/admin/factory-reset", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "step1", adminPassword: resetAdminPass }),
        });
        const json = (await res.json()) as { challengeId?: string; error?: string };
        if (!res.ok || !json.challengeId) {
          throw new Error(json.error || "Step 1 verification failed");
        }
        setResetChallengeId(json.challengeId);
        setResetAdminPass("");
        setResetStep(2);
      } else if (resetStep === 2) {
        const res = await fetch("/api/admin/factory-reset", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "step2",
            challengeId: resetChallengeId,
            adminPassword: resetAdminPass,
          }),
        });
        const json = (await res.json()) as {
          nextChallengeId?: string;
          archiveFilename?: string;
          archiveHtml?: string;
          error?: string;
        };
        if (!res.ok || !json.nextChallengeId || !json.archiveHtml || !json.archiveFilename) {
          throw new Error(json.error || "Step 2 archive generation failed");
        }

        // Automatically trigger download of the ONE complete chronological archive file at Step 2 completion!
        const blob = new Blob([json.archiveHtml], { type: "text/html;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = json.archiveFilename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);

        setResetChallengeId(json.nextChallengeId);
        setResetDownloadedFile(json.archiveFilename);
        setResetAdminPass("");
        setResetAuthCode("");
        setResetStep(3);
      } else {
        const res = await fetch("/api/admin/factory-reset", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "step3",
            challengeId: resetChallengeId,
            adminPassword: resetAdminPass,
            masterResetPin: resetMasterPin,
            authenticatorCode: resetAuthCode,
            confirmation: resetConfirmText.trim(),
            includeStaff: resetIncludeStaff,
            includeCustomCurrencies: resetIncludeCurrencies,
          }),
        });
        const json = (await res.json()) as { deleted_files?: number; error?: string };
        if (!res.ok) throw new Error(json.error || "Final factory reset failed");

        setResetModalOpen(false);
        setResetAdminPass("");
        setResetMasterPin("");
        setResetAuthCode("");
        setResetConfirmText("");
        setResetMsg(
          `All portal data permanently deleted (${json.deleted_files ?? 0} file(s) removed). Archive saved: ${resetDownloadedFile ?? "downloaded"}. Fresh workspace ready.`
        );
        window.dispatchEvent(
          new CustomEvent("portal:realtime-sync", { detail: { topic: "factory_reset" } })
        );
        await Promise.all([load(), loadDiagnostics(), loadBackups(), loadMasterPinStatus()]);
      }
    } catch (err) {
      setResetStepError(err instanceof Error ? err.message : "Verification step failed");
    } finally {
      setResetBusy(false);
    }
  };

  const cleanupOrphans = async () => {
    setCleaningOrphans(true);
    setDiagMsg(null);
    setError(null);
    try {
      const res = await adminFetch("/api/admin/diagnostics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cleanup_orphans" }),
      });
      const json = (await res.json()) as { deletedCount?: number; error?: string };
      if (!res.ok) throw new Error(json.error || "Cleanup failed");
      setDiagMsg(
        `Cleaned ${json.deletedCount ?? 0} unlinked orphan draft file(s) older than 1 hour.`
      );
      await loadDiagnostics();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Cleanup failed");
    } finally {
      setCleaningOrphans(false);
    }
  };

  const saveGeneral = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await adminFetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          businessTimezone: tz,
          signedUrlTtlSeconds: Number(ttl),
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Save failed");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const addCurrency = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await adminFetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          newCurrency: {
            code: code.toUpperCase(),
            name,
            symbol: symbol || code.toUpperCase(),
            decimalScale: Number(scale),
          },
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Add currency failed");
      setCode("");
      setName("");
      setSymbol("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Add currency failed");
    } finally {
      setSaving(false);
    }
  };

  const toggleCurrency = async (c: CurrencyConfig) => {
    setError(null);
    try {
      const res = await adminFetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          toggleCurrency: { code: c.code, isActive: !c.is_active },
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Toggle failed");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Toggle failed");
    }
  };

  const saveEditCurrency = async (currCode: string) => {
    setSaving(true);
    setError(null);
    try {
      const res = await adminFetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          editCurrency: {
            code: currCode,
            name: editCurrName,
            symbol: editCurrSymbol || currCode,
          },
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Currency update failed");
      setEditingCurrencyCode(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Currency update failed");
    } finally {
      setSaving(false);
    }
  };

  const rotatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPassSaving(true);
    setError(null);
    setPassMsg(null);
    try {
      const res = await fetch("/api/auth/update-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword: curPassword,
          newPassword,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Password update failed");
      setCurPassword("");
      setNewPassword("");
      setPassMsg("Password updated securely.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Password update failed");
    } finally {
      setPassSaving(false);
    }
  };

  if (loading && !data) return <AdminTableSkeleton />;
  if (error && !data) return <ErrorBanner message={error} onRetry={load} />;
  if (!data) return null;

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wider text-teal-700">
          Admin Configuration
        </p>
        <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">
          Portal Settings & Configurable Currencies
        </h1>
      </div>

      {error ? <ErrorBanner message={error} onRetry={load} /> : null}

      <PersonalTwoFactorCard />

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <h2 className="text-sm font-bold text-slate-900">Business Timezone & Storage Security</h2>
        <form onSubmit={saveGeneral} className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label htmlFor="cfg-tz" className="block text-xs font-semibold text-slate-700">
              Business Timezone (IANA)
            </label>
            <input
              id="cfg-tz"
              type="text"
              list="iana-timezones"
              value={tz}
              onChange={(e) => setTz(e.target.value)}
              className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
            />
            <datalist id="iana-timezones">
              {COMMON_TIMEZONES.map((zName) => (
                <option key={zName} value={zName} />
              ))}
            </datalist>
          </div>
          <div>
            <label htmlFor="cfg-ttl" className="block text-xs font-semibold text-slate-700">
              Signed URL TTL (seconds, 15–300)
            </label>
            <input
              id="cfg-ttl"
              type="number"
              min={15}
              max={300}
              value={ttl}
              onChange={(e) => setTtl(e.target.value)}
              className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
            />
          </div>
          <div className="flex items-end">
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] rounded-xl bg-teal-600 px-5 text-xs font-semibold text-white hover:bg-teal-700"
            >
              Save Settings
            </button>
          </div>
        </form>
        <p className="mt-3 text-xs text-slate-500">
          Rounding rule: {data.settings.rounding_mode} · UTR scope: {data.settings.utr_uniqueness_scope}
        </p>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <h2 className="text-sm font-bold text-slate-900">Configurable Currencies</h2>
        <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
          {data.currencies.map((c) => (
            <div key={c.code} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
              {editingCurrencyCode === c.code ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-slate-900">{c.code}</span>
                  <input
                    type="text"
                    value={editCurrName}
                    onChange={(e) => setEditCurrName(e.target.value)}
                    placeholder="Currency Name"
                    className="min-h-[34px] rounded-lg border border-slate-300 px-2.5 text-xs"
                  />
                  <input
                    type="text"
                    value={editCurrSymbol}
                    onChange={(e) => setEditCurrSymbol(e.target.value)}
                    placeholder="Symbol"
                    className="w-24 min-h-[34px] rounded-lg border border-slate-300 px-2.5 text-xs"
                  />
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => saveEditCurrency(c.code)}
                    className="min-h-[34px] rounded-lg bg-teal-600 px-3 font-semibold text-white"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingCurrencyCode(null)}
                    className="min-h-[34px] rounded-lg border border-slate-300 px-2.5"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <div>
                  <span className="font-bold text-slate-900">{c.code}</span>
                  <span className="ml-2 text-slate-600">
                    {c.name} ({c.symbol})
                  </span>
                  <span className="ml-2 text-slate-500 tabular-nums">
                    (Precision: {c.decimal_scale} decimals)
                  </span>
                </div>
              )}
              <div className="flex items-center gap-2">
                <StatusBadge value={c.is_active ? "active" : "inactive"} />
                <button
                  type="button"
                  onClick={() => {
                    setEditingCurrencyCode(c.code);
                    setEditCurrName(c.name);
                    setEditCurrSymbol(c.symbol);
                  }}
                  className="min-h-[34px] rounded-lg border border-slate-300 px-2.5 font-medium text-slate-700 hover:bg-slate-50"
                >
                  Edit
                </button>
                {!c.is_settlement_base ? (
                  <>
                    <button
                      type="button"
                      onClick={() => toggleCurrency(c)}
                      className="min-h-[34px] rounded-lg border border-slate-300 px-2.5 font-medium text-slate-700 hover:bg-slate-50"
                    >
                      {c.is_active ? "Deactivate" : "Activate"}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        setSaving(true);
                        setError(null);
                        try {
                          const res = await fetch(
                            `/api/admin/settings?currency=${encodeURIComponent(c.code)}`,
                            { method: "DELETE" }
                          );
                          const j = (await res.json()) as { error?: string };
                          if (!res.ok) throw new Error(j.error || "Delete failed");
                          await load();
                        } catch (err) {
                          setError(err instanceof Error ? err.message : "Delete currency failed");
                        } finally {
                          setSaving(false);
                        }
                      }}
                      className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 font-semibold text-rose-700 hover:bg-rose-100"
                    >
                      <Trash2 className="h-3 w-3" />
                      Delete
                    </button>
                  </>
                ) : null}
              </div>
            </div>
          ))}
        </div>

        <form onSubmit={addCurrency} className="grid grid-cols-1 gap-3 pt-2 sm:grid-cols-5">
          <input
            type="text"
            required
            placeholder="Code (e.g. AED)"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            className="min-h-[42px] rounded-xl border border-slate-300 px-3 text-xs"
          />
          <input
            type="text"
            required
            placeholder="Currency Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="min-h-[42px] rounded-xl border border-slate-300 px-3 text-xs"
          />
          <input
            type="text"
            placeholder="Symbol"
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            className="min-h-[42px] rounded-xl border border-slate-300 px-3 text-xs"
          />
          <input
            type="number"
            min={0}
            max={8}
            value={scale}
            onChange={(e) => setScale(e.target.value)}
            placeholder="Decimal scale"
            className="min-h-[42px] rounded-xl border border-slate-300 px-3 text-xs tabular-nums"
          />
          <button
            type="submit"
            disabled={saving}
            className="min-h-[42px] rounded-xl bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800"
          >
            Add Currency
          </button>
        </form>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <h2 className="text-sm font-bold text-slate-900">Rotate Your Admin Password</h2>
        {passMsg ? (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900">
            {passMsg}
          </div>
        ) : null}
        <form onSubmit={rotatePassword} className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <input
            type="password"
            required
            placeholder="Current Password"
            value={curPassword}
            onChange={(e) => setCurPassword(e.target.value)}
            className="min-h-[42px] rounded-xl border border-slate-300 px-3 text-xs"
          />
          <input
            type="password"
            required
            minLength={10}
            placeholder="New Password (min 10 chars)"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="min-h-[42px] rounded-xl border border-slate-300 px-3 text-xs"
          />
          <button
            type="submit"
            disabled={passSaving}
            className="min-h-[42px] rounded-xl bg-teal-600 px-4 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
          >
            {passSaving ? "Updating..." : "Update Admin Password"}
          </button>
        </form>
      </section>

      {/* Automated Database Backup & Recovery Center */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h2 className="inline-flex items-center gap-2 text-sm font-bold text-slate-900">
              <DatabaseBackup className="h-4 w-4 text-teal-700" />
              Automated Database Backup &amp; Recovery Center
            </h2>
            <p className="text-xs text-slate-500">
              Download SHA-256 verified full database JSON snapshots, trigger local backups, and recover configuration, banks, entities, FX rates, and archived items.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={backupBusy}
              onClick={createAutoSnapshot}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5 text-teal-700" />
              Create Snapshot Now
            </button>
            <button
              type="button"
              disabled={backupBusy}
              onClick={downloadBackupJson}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-teal-600 px-3.5 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              Download JSON Backup
            </button>
          </div>
        </div>

        {backupMsg ? (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900">
            {backupMsg}
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <form onSubmit={saveBackupSchedule} className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
            <p className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-800">
              <Clock className="h-3.5 w-3.5 text-teal-700" />
              Auto-Backup Cadence
            </p>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1}
                max={720}
                value={backupIntervalHours}
                onChange={(e) => setBackupIntervalHours(e.target.value)}
                aria-label="Backup interval hours"
                className="w-24 min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs tabular-nums"
              />
              <span className="text-xs text-slate-600">hours (1–720)</span>
              <button
                type="submit"
                disabled={backupBusy}
                className="ml-auto min-h-[38px] rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Save Schedule
              </button>
            </div>
            <p className="text-[11px] text-slate-500">
              Last automatic snapshot: {lastAutoBackupAt ? formatDisplayDateTime(lastAutoBackupAt, tz) : "Never"}
            </p>
          </form>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
            <p className="text-xs font-bold text-slate-800">Restore / Recover From JSON Backup</p>
            <label className="inline-flex min-h-[38px] cursor-pointer items-center gap-2 rounded-lg border border-dashed border-teal-500 bg-white px-3 text-xs font-semibold text-teal-800 hover:bg-teal-50">
              <Upload className="h-3.5 w-3.5" />
              Upload Backup JSON &amp; Recover
              <input
                type="file"
                accept="application/json,.json"
                disabled={backupBusy}
                onChange={(e) => {
                  void restoreFromBackupFile(e.target.files?.[0] ?? null);
                  e.target.value = "";
                }}
                className="hidden"
              />
            </label>
            <p className="text-[11px] text-slate-500">
              Verifies SHA-256 checksum before restoring currencies, banks, entities, FX rates, KYC, and schedules without breaking immutable ledger rows.
            </p>
          </div>
        </div>

        {snapshots.length > 0 ? (
          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 text-xs">
            {snapshots.slice(0, 6).map((snap) => (
              <div key={snap.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <div>
                  <span className="font-semibold text-slate-900">{snap.label}</span>{" "}
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-slate-700">
                    {snap.snapshot_type}
                  </span>
                  <p className="text-[11px] text-slate-500 tabular-nums font-mono">
                    SHA-256: {snap.checksum.slice(0, 16)}... · Tx: {snap.row_counts?.transactions ?? 0} · Accounts:{" "}
                    {snap.row_counts?.accounts ?? 0}
                  </p>
                </div>
                <span className="text-[11px] text-slate-500 tabular-nums">
                  {formatDisplayDateTime(snap.created_at, tz)}
                </span>
              </div>
            ))}
          </div>
        ) : null}
      </section>

      {diag ? (
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                System Integrity, Record Telemetry &amp; Storage Maintenance
              </h2>
              <p className="text-xs text-slate-500">
                Runtime: <span className="font-mono font-semibold">{diag.runtimeMode}</span> ·
                Accounts reconciled:{" "}
                <strong className="text-emerald-700">{diag.reconciledCount}</strong>
                {diag.discrepancyCount > 0 ? (
                  <span className="ml-1 font-bold text-rose-700">
                    ({diag.discrepancyCount} discrepant!)
                  </span>
                ) : null}
              </p>
            </div>
            <button
              type="button"
              disabled={cleaningOrphans || diag.orphanFiles.length === 0}
              onClick={cleanupOrphans}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5 text-rose-600" />
              {cleaningOrphans
                ? "Cleaning..."
                : `Clean Expired Orphan Files (${diag.orphanFiles.length})`}
            </button>
          </div>

          {diagMsg ? (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900">
              {diagMsg}
            </div>
          ) : null}

          {diag.stats ? (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 text-xs tabular-nums">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-slate-500">Transactions Total</p>
                <p className="mt-0.5 text-base font-bold text-slate-900">{diag.stats.tx_total}</p>
                <p className="text-[11px] text-slate-500">
                  Cleared {diag.stats.tx_cleared} · Pending {diag.stats.tx_pending}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-slate-500">Disputed &amp; Voided</p>
                <p className="mt-0.5 text-base font-bold text-slate-900">
                  {diag.stats.disputes_active} active disputes
                </p>
                <p className="text-[11px] text-slate-500">
                  CB {diag.stats.tx_chargeback} · Voided {diag.stats.tx_voided}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-slate-500">Ledger Postings</p>
                <p className="mt-0.5 text-base font-bold text-teal-700">{diag.stats.ledger_count}</p>
                <p className="text-[11px] text-slate-500">Immutable double-entry rows</p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-slate-500">Audit Events</p>
                <p className="mt-0.5 text-base font-bold text-slate-900">{diag.stats.audit_count}</p>
                <p className="text-[11px] text-slate-500 inline-flex items-center gap-1">
                  {diag.discrepancyCount === 0 ? (
                    <>
                      <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                      Ledger verified
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="h-3 w-3 text-rose-600" />
                      Check Bank Integrity
                    </>
                  )}
                </p>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Selective Portal Data Export Center (Daily / Weekly / Monthly / Yearly / Custom & Module Picker) */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h2 className="inline-flex items-center gap-2 text-sm font-bold text-slate-900">
              <FileDown className="h-4 w-4 text-teal-700" />
              Selective Website Data Export Center (Daily / Weekly / Monthly / Yearly / Custom)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Choose any exact day, week, month, year, or custom date range, pick only the website modules you want, and download structured HTML, Excel (.xlsx), or JSON.
            </p>
          </div>
          <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-800 border border-teal-200">
            <CalendarDays className="h-3.5 w-3.5" />
            {resolvedExportPreview.label}
          </span>
        </div>

        {exportMsg ? (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900">
            {exportMsg}
          </div>
        ) : null}

        <form onSubmit={downloadSelectiveExport} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="export-period-type" className="block text-xs font-semibold text-slate-700">
                Time Period Mode
              </label>
              <select
                id="export-period-type"
                value={exportPeriodType}
                onChange={(e) => setExportPeriodType(e.target.value as ExportPeriodType)}
                className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium"
              >
                <option value="daily">Daily (Today)</option>
                <option value="selected_day">Selected Day (Pick Date)</option>
                <option value="weekly">Weekly (Last 7 Days)</option>
                <option value="selected_week">Selected Week (Pick Week)</option>
                <option value="monthly">Monthly (This Month)</option>
                <option value="selected_month">Selected Month (Pick Month)</option>
                <option value="yearly">Yearly (This Year)</option>
                <option value="selected_year">Selected Year (Pick Year)</option>
                <option value="custom">Custom Date Range (From–To)</option>
                <option value="all_time">All Time (Complete History)</option>
              </select>
            </div>

            <div>
              {exportPeriodType === "selected_day" ? (
                <>
                  <label htmlFor="export-selected-day" className="block text-xs font-semibold text-slate-700">
                    Choose Day
                  </label>
                  <input
                    id="export-selected-day"
                    type="date"
                    required
                    value={exportSelectedDay}
                    onChange={(e) => setExportSelectedDay(e.target.value)}
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-xs"
                  />
                </>
              ) : exportPeriodType === "selected_week" ? (
                <>
                  <label htmlFor="export-selected-week" className="block text-xs font-semibold text-slate-700">
                    Choose Week (ISO Week)
                  </label>
                  <input
                    id="export-selected-week"
                    type="week"
                    required
                    value={exportSelectedWeek}
                    onChange={(e) => setExportSelectedWeek(e.target.value)}
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-xs"
                  />
                </>
              ) : exportPeriodType === "selected_month" ? (
                <>
                  <label htmlFor="export-selected-month" className="block text-xs font-semibold text-slate-700">
                    Choose Month
                  </label>
                  <input
                    id="export-selected-month"
                    type="month"
                    required
                    value={exportSelectedMonth}
                    onChange={(e) => setExportSelectedMonth(e.target.value)}
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-xs"
                  />
                </>
              ) : exportPeriodType === "selected_year" ? (
                <>
                  <label htmlFor="export-selected-year" className="block text-xs font-semibold text-slate-700">
                    Choose Year (YYYY)
                  </label>
                  <input
                    id="export-selected-year"
                    type="number"
                    min={2020}
                    max={2099}
                    required
                    value={exportSelectedYear}
                    onChange={(e) => setExportSelectedYear(e.target.value)}
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-xs tabular-nums"
                  />
                </>
              ) : exportPeriodType === "custom" ? (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="export-date-from" className="block text-xs font-semibold text-slate-700">
                      From Date
                    </label>
                    <input
                      id="export-date-from"
                      type="date"
                      required
                      value={exportDateFrom}
                      onChange={(e) => setExportDateFrom(e.target.value)}
                      className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-2.5 text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="export-date-to" className="block text-xs font-semibold text-slate-700">
                      To Date
                    </label>
                    <input
                      id="export-date-to"
                      type="date"
                      required
                      value={exportDateTo}
                      onChange={(e) => setExportDateTo(e.target.value)}
                      className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-2.5 text-xs"
                    />
                  </div>
                </div>
              ) : (
                <>
                  <span className="block text-xs font-semibold text-slate-700">Resolved Window</span>
                  <div className="mt-1 flex min-h-[42px] items-center rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700">
                    {resolvedExportPreview.dateFrom
                      ? `${resolvedExportPreview.dateFrom} to ${resolvedExportPreview.dateTo}`
                      : "Full database history"}
                  </div>
                </>
              )}
            </div>

            <div>
              <label htmlFor="export-format" className="block text-xs font-semibold text-slate-700">
                Download Format
              </label>
              <select
                id="export-format"
                value={exportFormat}
                onChange={(e) => setExportFormat(e.target.value as "html" | "xlsx" | "json")}
                className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium"
              >
                <option value="html">Structured HTML Report (.html)</option>
                <option value="xlsx">Multi-Sheet Excel Workbook (.xlsx)</option>
                <option value="json">Structured JSON Data (.json)</option>
              </select>
            </div>
          </div>

          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-800">
                Select Website Data &amp; Modules to Include ({exportSections.length} of {EXPORT_MODULES.length} selected)
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setExportSections(EXPORT_MODULES.map((m) => m.key))}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                >
                  Select All
                </button>
                <button
                  type="button"
                  onClick={() => setExportSections([])}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                >
                  Clear All
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 text-xs">
              {EXPORT_MODULES.map((mod) => (
                <label
                  key={mod.key}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-2 cursor-pointer hover:border-teal-300"
                >
                  <input
                    type="checkbox"
                    checked={exportSections.includes(mod.key)}
                    onChange={() => toggleExportSection(mod.key)}
                  />
                  <span className="text-slate-800">{mod.label}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[11px] text-slate-500">
              All exports preserve Day/Date/Seconds timestamps, leading-zero UTRs, and log an audit trail event.
            </p>
            <button
              type="submit"
              disabled={exportBusy || exportSections.length === 0}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-teal-600 px-5 text-xs font-bold text-white hover:bg-teal-700 disabled:opacity-40"
            >
              <Download className="h-4 w-4" />
              {exportBusy ? "Preparing Download..." : "Download Selected Portal Data"}
            </button>
          </div>
        </form>
      </section>

      {/* Hidden & Password-Locked Danger Zone (Exclusive to Main Admin ONLY) */}
      {!isMainAdmin ? (
        <section className="rounded-xl border border-slate-200 bg-slate-50 p-4 shadow-xs text-xs text-slate-700">
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-slate-500" />
            <span>
              <strong className="text-slate-900">Main Admin Exclusive Controls:</strong> Permanent Delete, 10-Digit Master Setup PIN, and full wipe authorization are strictly restricted to the Main Admin account.
            </span>
          </div>
        </section>
      ) : !dangerZoneUnlocked ? (
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-slate-600">
              <Lock className="h-4 w-4 text-slate-500" />
              <span>
                <strong className="text-slate-800">Restricted Security Area (Hidden)</strong> — Admin password verification is required to open permanent delete controls.
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setDangerUnlockOpen((v) => !v);
                setDangerUnlockError(null);
                setDangerUnlockPass("");
              }}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
            >
              <LockOpen className="h-3.5 w-3.5 text-slate-700" />
              Unlock Permanent Delete Section
            </button>
          </div>

          {dangerUnlockOpen ? (
            <form
              onSubmit={unlockDangerZone}
              className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5 text-xs"
            >
              <label htmlFor="danger-unlock-password" className="block font-semibold text-slate-800">
                Enter Admin Login Password to Reveal Permanent Delete Controls
              </label>
              {dangerUnlockError ? (
                <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 font-medium text-rose-800">
                  {dangerUnlockError}
                </div>
              ) : null}
              <div className="flex flex-wrap items-center gap-2">
                <input
                  id="danger-unlock-password"
                  type="password"
                  required
                  autoFocus
                  value={dangerUnlockPass}
                  onChange={(e) => setDangerUnlockPass(e.target.value)}
                  placeholder="Enter Admin account password"
                  className="flex-1 min-w-[210px] min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-xs"
                />
                <button
                  type="submit"
                  disabled={dangerUnlockBusy || !dangerUnlockPass}
                  className="min-h-[40px] rounded-xl bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
                >
                  {dangerUnlockBusy ? "Verifying..." : "Verify Password & Open"}
                </button>
              </div>
            </form>
          ) : null}
        </section>
      ) : (
      <section className="rounded-xl border-2 border-rose-300 bg-rose-50/40 p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-rose-200 pb-3">
          <div>
            <h2 className="inline-flex items-center gap-2 text-sm font-bold text-rose-900">
              <AlertTriangle className="h-4 w-4 text-rose-700" />
              Danger Zone: Permanently Delete All Portal Data (3-Step Verified Reset)
            </h2>
            <p className="mt-1 text-xs text-rose-900/90">
              Requires 3 sequential &ldquo;Are you sure?&rdquo; confirmations with your Admin password,
              automatic download of ONE complete chronological structured archive file (Day, Date, Time, Seconds — first record to last) after Step 2,
              plus BOTH your 10-Digit Master Setup PIN and your live 6-digit Authenticator App (TOTP) code on Step 3.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setDangerZoneUnlocked(false)}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 text-xs font-semibold text-rose-800 hover:bg-rose-50"
            >
              <Lock className="h-3.5 w-3.5" />
              Lock &amp; Hide Section
            </button>
            <span
              className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
                hasMasterPin
                  ? "bg-emerald-100 text-emerald-800"
                  : "bg-amber-100 text-amber-900"
              }`}
            >
              {hasMasterPin === null
                ? "Checking PIN..."
                : hasMasterPin
                ? "10-Digit Master PIN: Configured"
                : "10-Digit Master PIN: Not Configured"}
            </span>
            <span
              className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
                totpEnabled
                  ? "bg-emerald-100 text-emerald-800"
                  : "bg-amber-100 text-amber-900"
              }`}
            >
              {totpEnabled === null
                ? "Checking 2FA..."
                : totpEnabled
                ? "Authenticator App: Linked"
                : "Authenticator App: Not Linked"}
            </span>
            <button
              type="button"
              onClick={() => setPinSetupOpen((v) => !v)}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <KeyRound className="h-3.5 w-3.5 text-teal-700" />
              {hasMasterPin ? "Change 10-Digit PIN" : "Set 10-Digit PIN"}
            </button>
            {!totpEnabled ? (
              <button
                type="button"
                disabled={totpBusy}
                onClick={beginTotpLink}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-slate-900 px-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <Smartphone className="h-3.5 w-3.5 text-teal-300" />
                {totpBusy ? "Generating..." : "Link Authenticator App"}
              </button>
            ) : (
              <button
                type="button"
                disabled={totpBusy}
                onClick={() => {
                  setReplaceTotpOpen((v) => !v);
                  setReplaceTotpPass("");
                }}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
              >
                <Smartphone className="h-3.5 w-3.5 text-amber-700" />
                Remove / Replace Authenticator
              </button>
            )}
          </div>
        </div>

        {replaceTotpOpen && totpEnabled ? (
          <div className="rounded-xl border border-amber-300 bg-white p-4 space-y-3 text-xs">
            <p className="font-bold text-slate-900">
              Remove Linked Authenticator App &amp; Link a New Device
            </p>
            <p className="text-slate-600">
              Enter your Main Admin Login Password and current 6-digit Authenticator code (or backup code) to remove or replace the linked Authenticator App.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                id="replace-totp-pass"
                type="password"
                required
                value={replaceTotpPass}
                onChange={(e) => setReplaceTotpPass(e.target.value)}
                placeholder="Main Admin Login Password"
                className="flex-1 min-w-[180px] min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs"
              />
              <input
                id="replace-totp-code"
                type="text"
                autoComplete="one-time-code"
                required
                value={replaceTotpCode}
                onChange={(e) => setReplaceTotpCode(e.target.value)}
                placeholder="6-digit Auth / backup code"
                className="w-48 min-h-[38px] rounded-lg border border-slate-300 px-3 font-mono text-xs"
              />
              <button
                type="button"
                disabled={totpBusy || !replaceTotpPass || !replaceTotpCode.trim()}
                onClick={() => replaceOrRemoveTotp("replace")}
                className="min-h-[38px] rounded-lg bg-teal-600 px-3 font-semibold text-white hover:bg-teal-700 disabled:opacity-40"
              >
                Remove &amp; Link New Authenticator
              </button>
              <button
                type="button"
                disabled={totpBusy || !replaceTotpPass || !replaceTotpCode.trim()}
                onClick={() => replaceOrRemoveTotp("remove")}
                className="min-h-[38px] rounded-lg border border-rose-300 bg-rose-50 px-3 font-semibold text-rose-800 hover:bg-rose-100 disabled:opacity-40"
              >
                Remove Only
              </button>
            </div>
          </div>
        ) : null}

        {pinMsg ? (
          <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-900">
            {pinMsg}
          </div>
        ) : null}
        {totpMsg ? (
          <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-900">
            {totpMsg}
          </div>
        ) : null}
        {resetMsg ? (
          <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-900">
            {resetMsg}
          </div>
        ) : null}

        {totpSetupOpen && totpSecret ? (
          <form onSubmit={confirmTotpLink} className="rounded-xl border border-teal-300 bg-white p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <p className="inline-flex items-center gap-1.5 font-bold text-slate-900">
                <ShieldCheck className="h-4 w-4 text-teal-700" />
                Pair Your Authenticator App (Google Authenticator / Authy)
              </p>
              <button
                type="button"
                aria-label="Close Authenticator setup"
                onClick={() => setTotpSetupOpen(false)}
                className="text-slate-500 hover:text-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-slate-600">
              Scan this QR code or copy the setup key in your Authenticator app (Time-based / 6-digit / 30s), then enter the generated 6-digit code below to activate wipe protection:
            </p>
            <TotpQrCard
              secret={totpSecret}
              otpauthUri={totpUri}
              secretTestId="danger-totp-secret"
            />
            <div className="flex flex-wrap items-center gap-2">
              <input
                id="danger-totp-code"
                type="text"
                inputMode="numeric"
                pattern="[0-9]{6}"
                minLength={6}
                maxLength={6}
                required
                value={totpVerifyCode}
                onChange={(e) => setTotpVerifyCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="Enter 6-digit Authenticator code"
                className="min-h-[40px] w-56 rounded-lg border border-slate-300 px-3 font-mono text-xs"
              />
              <button
                type="submit"
                disabled={totpBusy || totpVerifyCode.length !== 6}
                className="min-h-[40px] rounded-lg bg-teal-600 px-4 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-40"
              >
                {totpBusy ? "Verifying..." : "Verify & Enable Authenticator"}
              </button>
            </div>
          </form>
        ) : null}

        {totpBackupCodes.length > 0 ? (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs space-y-1">
            <p className="font-bold text-amber-950">Save Your One-Time Recovery Backup Codes:</p>
            <div className="grid grid-cols-2 gap-1 sm:grid-cols-4 font-mono text-[11px] text-amber-900">
              {totpBackupCodes.map((c) => (
                <span key={c}>{c}</span>
              ))}
            </div>
          </div>
        ) : null}

        {(pinSetupOpen || hasMasterPin === false) ? (
          <form onSubmit={saveMasterPin} className="rounded-xl border border-slate-300 bg-white p-4 space-y-3 text-xs">
            <p className="font-bold text-slate-900">
              {hasMasterPin
                ? "Rotate 10-Digit Master Factory-Reset PIN"
                : "Configure 10-Digit Master Factory-Reset Security PIN"}
            </p>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <input
                type="password"
                required
                placeholder="Admin Login Password"
                value={pinSetupAdminPass}
                onChange={(e) => setPinSetupAdminPass(e.target.value)}
                className="min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs"
              />
              {hasMasterPin ? (
                <input
                  type="password"
                  inputMode="numeric"
                  pattern="[0-9]{10}"
                  maxLength={10}
                  required
                  placeholder="Current 10-Digit PIN"
                  value={pinCurrentMaster}
                  onChange={(e) => setPinCurrentMaster(e.target.value.replace(/\D/g, "").slice(0, 10))}
                  className="min-h-[40px] rounded-lg border border-slate-300 px-3 font-mono text-xs"
                />
              ) : null}
              <input
                type="password"
                inputMode="numeric"
                pattern="[0-9]{10}"
                minLength={10}
                maxLength={10}
                required
                placeholder="New 10-Digit PIN (numbers only)"
                value={pinNewMaster}
                onChange={(e) => setPinNewMaster(e.target.value.replace(/\D/g, "").slice(0, 10))}
                className="min-h-[40px] rounded-lg border border-slate-300 px-3 font-mono text-xs"
              />
            </div>
            <button
              type="submit"
              disabled={pinBusy}
              className="min-h-[38px] rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {pinBusy ? "Saving..." : "Save 10-Digit Master PIN"}
            </button>
          </form>
        ) : null}

        <div className="flex flex-col gap-2 text-xs text-slate-800 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col gap-2 sm:flex-row sm:gap-5">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={resetIncludeStaff}
                onChange={(e) => setResetIncludeStaff(e.target.checked)}
              />
              Also permanently delete Staff accounts
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={resetIncludeCurrencies}
                onChange={(e) => setResetIncludeCurrencies(e.target.checked)}
              />
              Also delete custom added currencies (keep base 6 currencies)
            </label>
          </div>
          <button
            type="button"
            disabled={hasMasterPin !== true || totpEnabled !== true}
            onClick={openFactoryResetWizard}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-rose-700 px-5 text-xs font-bold text-white shadow-xs hover:bg-rose-800 disabled:opacity-40"
          >
            <Trash2 className="h-4 w-4" />
            Permanently Delete All Data (3-Step Confirm)
          </button>
        </div>
      </section>
      )}

      {/* 3-Step Factory Reset Confirmation & Pre-Wipe Archive Modal */}
      {resetModalOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Permanent Delete 3-Step Confirmation"
        >
          <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-2 border-b border-slate-200 pb-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-rose-700">
                  Security Notification {resetStep} of 3
                </p>
                <h2 className="inline-flex items-center gap-1.5 text-base font-bold text-slate-900">
                  <ShieldAlert className="h-4 w-4 text-rose-600" />
                  {resetStep === 1
                    ? "Notification 1 of 3 — Are you sure?"
                    : resetStep === 2
                    ? "Notification 2 of 3 — Are you REALLY sure? (Auto Archive)"
                    : "Notification 3 of 3 — FINAL Permanent Wipe Confirmation"}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setResetModalOpen(false)}
                className="inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1.5 text-[11px] font-semibold text-center">
              <div className={`rounded-lg py-1.5 ${resetStep >= 1 ? "bg-rose-600 text-white" : "bg-slate-100 text-slate-500"}`}>
                1. Admin Pass
              </div>
              <div className={`rounded-lg py-1.5 ${resetStep >= 2 ? "bg-rose-600 text-white" : "bg-slate-100 text-slate-500"}`}>
                2. Full Archive
              </div>
              <div className={`rounded-lg py-1.5 ${resetStep >= 3 ? "bg-rose-700 text-white" : "bg-slate-100 text-slate-500"}`}>
                3. PIN + Auth App
              </div>
            </div>

            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
              {resetStep === 1 ? (
                <>
                  <strong>Are you sure?</strong> This will erase ALL banks, merchants/traders, transactions,
                  payouts, transfers, daily FX rates, disputes, and history. Enter your Admin Login Password (1st check) to continue.
                </>
              ) : resetStep === 2 ? (
                <>
                  <strong>Are you ABSOLUTELY sure?</strong> Completing Step 2 of 3 will immediately generate
                  and download ONE complete structured archive file containing all users, banks, FX rates, transactions,
                  disputes, ledger postings, and full chronological audit logs (Day, Date, Time, Seconds — first to last). Enter your Admin Login Password (2nd check).
                </>
              ) : (
                <>
                  <strong>FINAL WARNING (Step 3 of 3):</strong> Complete structured archive{" "}
                  <code className="font-mono font-bold">{resetDownloadedFile}</code> has been downloaded.
                  Enter your Admin Login Password (3rd time), your <strong>10-Digit Master Setup PIN</strong>, your{" "}
                  <strong>6-Digit Authenticator App Code</strong>, and type{" "}
                  <code className="font-mono font-bold">DELETE EVERYTHING</code> to wipe permanently.
                </>
              )}
            </div>

            {resetStepError ? (
              <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">
                {resetStepError}
              </div>
            ) : null}

            <form onSubmit={submitFactoryResetStep} className="space-y-3">
              <div>
                <label htmlFor="reset-admin-pass" className="block text-xs font-semibold text-slate-700">
                  Admin Login Password (Verification {resetStep} of 3)
                </label>
                <input
                  id="reset-admin-pass"
                  type="password"
                  required
                  autoFocus
                  value={resetAdminPass}
                  onChange={(e) => setResetAdminPass(e.target.value)}
                  placeholder="Enter Admin account password"
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>

              {resetStep === 3 ? (
                <>
                  <div>
                    <label htmlFor="reset-master-pin" className="block text-xs font-semibold text-rose-900">
                      10-Digit Master Setup Security PIN (Numbers only)
                    </label>
                    <input
                      id="reset-master-pin"
                      type="password"
                      inputMode="numeric"
                      pattern="[0-9]{10}"
                      minLength={10}
                      maxLength={10}
                      required
                      value={resetMasterPin}
                      onChange={(e) => setResetMasterPin(e.target.value.replace(/\D/g, "").slice(0, 10))}
                      placeholder="10-digit PIN from first-time Admin setup"
                      className="mt-1 w-full min-h-[42px] rounded-xl border border-rose-300 bg-rose-50/40 px-3 font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="reset-authenticator-code" className="block text-xs font-semibold text-rose-900">
                      Authenticator App 6-Digit Code (Google Authenticator / Authy)
                    </label>
                    <input
                      id="reset-authenticator-code"
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]{6}"
                      minLength={6}
                      maxLength={6}
                      required
                      value={resetAuthCode}
                      onChange={(e) => setResetAuthCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                      placeholder="Live 6-digit code from Authenticator App"
                      className="mt-1 w-full min-h-[42px] rounded-xl border border-rose-300 bg-rose-50/40 px-3 font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="factory-reset-confirm" className="block text-xs font-semibold text-rose-900">
                      Type <code className="font-mono">DELETE EVERYTHING</code>
                    </label>
                    <input
                      id="factory-reset-confirm"
                      type="text"
                      required
                      value={resetConfirmText}
                      onChange={(e) => setResetConfirmText(e.target.value)}
                      placeholder="DELETE EVERYTHING"
                      className="mt-1 w-full min-h-[42px] rounded-xl border border-rose-300 px-3 font-mono text-sm"
                    />
                  </div>
                </>
              ) : null}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setResetModalOpen(false)}
                  className="min-h-[42px] rounded-xl border border-slate-300 px-4 text-xs font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    resetBusy ||
                    !resetAdminPass ||
                    (resetStep === 3 &&
                      (resetMasterPin.length !== 10 ||
                        resetAuthCode.length !== 6 ||
                        resetConfirmText.trim() !== "DELETE EVERYTHING"))
                  }
                  className="min-h-[42px] rounded-xl bg-rose-700 px-5 text-xs font-bold text-white hover:bg-rose-800 disabled:opacity-40"
                >
                  {resetBusy
                    ? "Verifying..."
                    : resetStep === 1
                    ? "Confirm 1/3 — Continue"
                    : resetStep === 2
                    ? "Confirm 2/3 — Download Archive & Continue"
                    : "Confirm 3/3 — Permanently Delete All Data"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
