"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Bell,
  ClipboardList,
  Compass,
  FilePlus2,
  KeyRound,
  Landmark,
  Layers,
  LayoutDashboard,
  Moon,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
  User as UserIcon,
  Users,
  Wallet,
  X,
} from "lucide-react";
import type { SessionUser } from "@/lib/types";
import { DEFAULT_TIER_PANELS, normalizeAllowedPanels, type PortalPanelId } from "@/lib/domain/permissions";
import type { ProfileModalTab, ThemePreference, UserDialogKind } from "@/components/auth/UserSecurityDialogs";

interface CommandEntry {
  id: string;
  title: string;
  subtitle: string;
  group: "Navigate" | "Actions" | "Settings & Account";
  icon: React.ComponentType<{ className?: string }>;
  href?: string;
  run?: () => void;
}

interface SearchTxHit {
  id: string;
  utr: string;
  currency_code: string;
  gross_amount: string;
  merchant_name: string;
  status: string;
  business_date: string;
}

export function CommandPaletteModal({
  open,
  onClose,
  user,
  themePreference,
  onThemeChange,
  onOpenNotifications,
  onOpenDialog,
  onOpenTwoFactorModal,
}: {
  open: boolean;
  onClose: () => void;
  user: SessionUser;
  themePreference: ThemePreference;
  onThemeChange: (pref: ThemePreference) => void;
  onOpenNotifications: () => void;
  onOpenDialog: (dialog: UserDialogKind, profileTab?: ProfileModalTab) => void;
  onOpenTwoFactorModal: () => void;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [txHits, setTxHits] = useState<SearchTxHit[]>([]);
  const [txSearching, setTxSearching] = useState(false);

  const allowedPanels: PortalPanelId[] = useMemo(() => {
    if (user.isMainAdmin || user.isSuperAdmin) {
      return DEFAULT_TIER_PANELS.super_admin;
    }
    return normalizeAllowedPanels(
      user.accountTier ?? (user.role === "admin" ? "admin" : "staff"),
      user.allowedPanels
    );
  }, [user]);

  const staticCommands: CommandEntry[] = useMemo(() => {
    const list: CommandEntry[] = [];
    if (user.role === "admin" && allowedPanels.includes("dashboard")) {
      list.push({
        id: "nav-dashboard",
        title: "Dashboard Overview",
        subtitle: "Executive KPIs, analytics, payouts & alerts",
        group: "Navigate",
        icon: LayoutDashboard,
        href: "/dashboard",
      });
    }
    if (allowedPanels.includes("bank")) {
      list.push({
        id: "nav-bank",
        title: "Bank & Treasury",
        subtitle: "Accounts, wallets, daily limits, transfers & FX master",
        group: "Navigate",
        icon: Landmark,
        href: "/bank",
      });
    }
    if (allowedPanels.includes("data_entry")) {
      list.push({
        id: "nav-data-entry",
        title: "Data Entry & Ledger",
        subtitle: "Post transactions, live preview & UTR lookup",
        group: "Navigate",
        icon: FilePlus2,
        href: "/data-entry",
      });
    }
    if (user.role === "admin" && allowedPanels.includes("profit")) {
      list.push({
        id: "nav-profit",
        title: "Profit Analytics & Exports",
        subtitle: "Net profit, CSV/XLSX/PDF exports & schedules",
        group: "Navigate",
        icon: TrendingUp,
        href: "/profit",
      });
    }
    if (allowedPanels.includes("chargeback")) {
      list.push({
        id: "nav-chargeback",
        title: "Chargebacks & Refunds",
        subtitle: "Disputes, risk ratios & reversals",
        group: "Navigate",
        icon: ShieldAlert,
        href: "/chargeback",
      });
    }
    if (user.role === "admin") {
      list.push(
        {
          id: "nav-staff",
          title: "Staff & Admin Governance",
          subtitle: "Create invitations, manage panels & roles",
          group: "Navigate",
          icon: Users,
          href: "/admin/staff",
        },
        {
          id: "nav-audit",
          title: "Audit Log",
          subtitle: "Immutable trail of security and ledger actions",
          group: "Navigate",
          icon: ClipboardList,
          href: "/admin/audit",
        },
        {
          id: "nav-settings",
          title: "System Settings & Backups",
          subtitle: "Currencies, timezone, backups & exports",
          group: "Navigate",
          icon: Settings,
          href: "/admin/settings",
        }
      );
    }

    if (user.role === "admin" && allowedPanels.includes("dashboard")) {
      list.push(
        {
          id: "act-payout",
          title: "Record Payout",
          subtitle: "Log a merchant or trader payout",
          group: "Actions",
          icon: Wallet,
          href: "/dashboard?action=payout",
        },
        {
          id: "act-bulk",
          title: "Bulk Settlement",
          subtitle: "Settle pending entity balances in batch",
          group: "Actions",
          icon: Layers,
          href: "/dashboard?action=bulk",
        }
      );
    }
    if (allowedPanels.includes("data_entry")) {
      list.push({
        id: "act-new-tx",
        title: "New Transaction Entry",
        subtitle: "Jump to quick entry form",
        group: "Actions",
        icon: FilePlus2,
        href: "/data-entry#quick-entry-form",
      });
    }

    list.push(
      {
        id: "pref-theme",
        title: `Toggle Theme (Currently ${themePreference})`,
        subtitle: "Switch between Obsidian Dark and Light workspace",
        group: "Settings & Account",
        icon: Moon,
        run: () => onThemeChange(themePreference === "dark" ? "light" : "dark"),
      },
      {
        id: "pref-notif",
        title: "Notification Center",
        subtitle: "Inspect security, payout & chargeback alerts",
        group: "Settings & Account",
        icon: Bell,
        run: onOpenNotifications,
      },
      {
        id: "pref-profile",
        title: "My Profile & Active Sessions",
        subtitle: "Hierarchy details, devices & login history",
        group: "Settings & Account",
        icon: UserIcon,
        run: () => onOpenDialog("profile", "overview"),
      },
      {
        id: "pref-2fa",
        title: "Google Authenticator (TOTP 2FA)",
        subtitle: "Configure or toggle 2FA protection",
        group: "Settings & Account",
        icon: ShieldCheck,
        run: onOpenTwoFactorModal,
      },
      {
        id: "pref-pw",
        title: "Change Password",
        subtitle: "Update account password cleanly",
        group: "Settings & Account",
        icon: KeyRound,
        run: () => onOpenDialog("password"),
      },
      {
        id: "pref-dock",
        title: "Dock Position & Layout",
        subtitle: "Customize navigation dock placement",
        group: "Settings & Account",
        icon: Compass,
        run: () => onOpenDialog("nav_appearance"),
      }
    );

    return list;
  }, [
    user.role,
    allowedPanels,
    themePreference,
    onThemeChange,
    onOpenNotifications,
    onOpenDialog,
    onOpenTwoFactorModal,
  ]);

  const filteredCommands = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return staticCommands;
    return staticCommands.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.subtitle.toLowerCase().includes(q) ||
        c.group.toLowerCase().includes(q)
    );
  }, [staticCommands, query]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setTxHits([]);
      setSelectedIdx(0);
      return;
    }
    const raf = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, [open]);

  useEffect(() => {
    if (!open || !allowedPanels.includes("data_entry")) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setTxHits([]);
      setTxSearching(false);
      return;
    }
    let active = true;
    const timer = setTimeout(async () => {
      setTxSearching(true);
      try {
        const res = await fetch(
          `/api/transactions?search=${encodeURIComponent(trimmed)}&page=1&pageSize=5`,
          { cache: "no-store" }
        );
        if (!res.ok) return;
        const json = (await res.json()) as { rows?: SearchTxHit[] };
        if (active) setTxHits(json.rows ?? []);
      } catch {
        // Non-blocking search
      } finally {
        if (active) setTxSearching(false);
      }
    }, 180);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [open, query, allowedPanels]);

  const totalItems = filteredCommands.length + txHits.length;

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (totalItems === 0) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIdx((i) => (i + 1) % totalItems);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIdx((i) => (i - 1 + totalItems) % totalItems);
      } else if (e.key === "Enter") {
        e.preventDefault();
        const cmd = filteredCommands[selectedIdx];
        if (cmd) {
          onClose();
          if (cmd.href) router.push(cmd.href);
          else if (cmd.run) cmd.run();
          return;
        }
        const tx = txHits[selectedIdx - filteredCommands.length];
        if (tx) {
          onClose();
          router.push(`/data-entry?search=${encodeURIComponent(tx.utr)}#ledger-feed`);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, totalItems, filteredCommands, txHits, selectedIdx, onClose, router]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Global Command Search"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 px-3 pt-[12vh] backdrop-blur-md"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#121215] shadow-2xl">
        <div className="flex items-center gap-2.5 border-b border-slate-200 dark:border-white/10 px-4 py-3">
          <Search className="h-4 w-4 text-[#6366F1] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIdx(0);
            }}
            placeholder="Search pages, actions, UTRs, or merchants..."
            className="w-full bg-transparent text-sm text-slate-900 dark:text-[#FAFAFA] placeholder:text-slate-400 dark:placeholder:text-[#71717A] focus:outline-none border-0 shadow-none"
            data-no-glass
          />
          <kbd className="hidden sm:inline-flex rounded border border-slate-200 dark:border-white/10 px-1.5 py-0.5 text-[10px] font-mono text-slate-500 dark:text-[#A1A1AA]">
            ESC
          </kbd>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close command search"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-[#18181B]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[55vh] overflow-y-auto p-2 space-y-2">
          {filteredCommands.length > 0 ? (
            <div className="space-y-0.5">
              {filteredCommands.map((cmd, idx) => {
                const Icon = cmd.icon;
                const active = selectedIdx === idx;
                return (
                  <button
                    key={cmd.id}
                    type="button"
                    onMouseEnter={() => setSelectedIdx(idx)}
                    onClick={() => {
                      onClose();
                      if (cmd.href) router.push(cmd.href);
                      else if (cmd.run) cmd.run();
                    }}
                    className={`flex w-full min-h-[44px] items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition-colors ${
                      active
                        ? "bg-indigo-50 dark:bg-[#18181B] text-slate-950 dark:text-white border border-indigo-200/80 dark:border-indigo-500/40"
                        : "border border-transparent text-slate-700 dark:text-[#A1A1AA] hover:bg-slate-50 dark:hover:bg-[#18181B]"
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 dark:bg-white/5 text-[#6366F1] dark:text-cyan-400">
                        <Icon className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-slate-900 dark:text-[#FAFAFA]">
                          {cmd.title}
                        </p>
                        <p className="truncate text-[11px] text-slate-500 dark:text-[#71717A]">
                          {cmd.subtitle}
                        </p>
                      </div>
                    </div>
                    <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400 dark:text-[#71717A] shrink-0">
                      {cmd.group}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {query.trim().length >= 2 ? (
            <div className="border-t border-slate-200 dark:border-white/10 pt-2">
              <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-[#71717A]">
                {txSearching ? "Searching Ledger..." : `Matching Transactions (${txHits.length})`}
              </p>
              {txHits.map((tx, idx) => {
                const flatIdx = filteredCommands.length + idx;
                const active = selectedIdx === flatIdx;
                return (
                  <button
                    key={tx.id}
                    type="button"
                    onMouseEnter={() => setSelectedIdx(flatIdx)}
                    onClick={() => {
                      onClose();
                      router.push(`/data-entry?search=${encodeURIComponent(tx.utr)}#ledger-feed`);
                    }}
                    className={`flex w-full min-h-[44px] items-center justify-between gap-2 rounded-xl px-3 py-2 text-left transition-colors ${
                      active
                        ? "bg-indigo-50 dark:bg-[#18181B]"
                        : "hover:bg-slate-50 dark:hover:bg-[#18181B]"
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate font-mono text-xs font-semibold text-slate-900 dark:text-[#FAFAFA]">
                        {tx.utr} · {tx.merchant_name}
                      </p>
                      <p className="truncate text-[11px] text-slate-500 dark:text-[#71717A] tabular-nums">
                        {tx.business_date} · {tx.status}
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1 font-mono text-xs font-bold text-[#6366F1] dark:text-cyan-400 tabular-nums shrink-0">
                      {tx.gross_amount} {tx.currency_code}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {totalItems === 0 && !txSearching ? (
            <p className="py-8 text-center text-xs text-slate-500 dark:text-[#71717A]">
              No matching pages, commands, or transactions found.
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
