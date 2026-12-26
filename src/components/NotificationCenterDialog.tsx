"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  Archive,
  Bell,
  Check,
  CheckCheck,
  FilePlus2,
  History,
  Landmark,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import type { SessionUser } from "@/lib/types";
import { formatDisplayDateTime } from "@/lib/domain/time";
import type { NotificationCategory } from "@/lib/server/notifications";

export interface PortalNotificationRow {
  id: string;
  recipient_user_id?: string | null;
  recipient_role?: string;
  kind?: string;
  category?: NotificationCategory;
  title: string;
  body: string;
  severity: "info" | "warning" | "critical";
  link_path: string;
  is_read: boolean;
  read_at?: string | null;
  email_dispatched: boolean;
  archived_at?: string | null;
  created_at: string;
}

type StatusFilter = "all" | "unread" | "read" | "history";
type CategoryFilter = "all" | NotificationCategory;

const CATEGORY_META: Record<
  NotificationCategory,
  { label: string; Icon: React.ComponentType<{ className?: string }>; badgeCls: string }
> = {
  transaction: {
    label: "Transaction",
    Icon: FilePlus2,
    badgeCls: "bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border-indigo-500/30",
  },
  settlement: {
    label: "Settlement",
    Icon: Landmark,
    badgeCls: "bg-cyan-500/12 text-cyan-700 dark:text-cyan-300 border-cyan-500/30",
  },
  chargeback: {
    label: "Chargeback",
    Icon: ShieldAlert,
    badgeCls: "bg-red-500/12 text-red-700 dark:text-red-300 border-red-500/30",
  },
  security: {
    label: "Security",
    Icon: ShieldCheck,
    badgeCls: "bg-amber-500/12 text-amber-800 dark:text-amber-300 border-amber-500/30",
  },
  system: {
    label: "System",
    Icon: Activity,
    badgeCls: "bg-slate-500/10 text-slate-700 dark:text-zinc-300 border-slate-300 dark:border-white/12",
  },
};

function resolveCategory(row: PortalNotificationRow): NotificationCategory {
  if (row.category) return row.category;
  const k = (row.kind ?? "").toLowerCase();
  if (k.includes("chargeback") || k.includes("dispute") || k.includes("refund")) {
    return "chargeback";
  }
  if (k.includes("settlement") || k.includes("payout") || k.includes("low_balance")) {
    return "settlement";
  }
  if (k.includes("security") || k.includes("auth") || k.includes("2fa") || k.includes("password")) {
    return "security";
  }
  if (k.includes("pending_reminder") || k.includes("missing_fx") || k.includes("tx_")) {
    return "transaction";
  }
  return "system";
}

interface NotificationCenterDialogProps {
  open: boolean;
  onClose: () => void;
  user: SessionUser;
  businessTimezone: string;
  notifications: PortalNotificationRow[];
  unreadCount: number;
  readCount: number;
  loading: boolean;
  error: string | null;
  dispatchBusy: boolean;
  showHistory: boolean;
  onToggleHistory: (next: boolean) => void;
  onRefresh: () => void;
  onDispatchReminders: () => Promise<void>;
  onMarkAllRead: () => Promise<void>;
  onMarkRead: (id: string) => Promise<void>;
  onArchiveToggle: (id: string, currentlyArchived: boolean) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

/**
 * Shared Notification Center modal supporting unread/read filters, categorized
 * backend alerts (transaction, settlement, chargeback, security, system),
 * mark-read actions, and archived notification history.
 */
export function NotificationCenterDialog({
  open,
  onClose,
  user,
  businessTimezone,
  notifications,
  unreadCount,
  readCount,
  loading,
  error,
  dispatchBusy,
  showHistory,
  onToggleHistory,
  onRefresh,
  onDispatchReminders,
  onMarkAllRead,
  onMarkRead,
  onArchiveToggle,
  onDelete,
}: NotificationCenterDialogProps) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [busyItemId, setBusyItemId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const filtered = useMemo(() => {
    return notifications.filter((n) => {
      const cat = resolveCategory(n);
      if (categoryFilter !== "all" && cat !== categoryFilter) return false;
      if (statusFilter === "unread") return !n.is_read && !n.archived_at;
      if (statusFilter === "read") return n.is_read && !n.archived_at;
      if (statusFilter === "history") return Boolean(n.archived_at) || n.is_read;
      return !n.archived_at;
    });
  }, [notifications, statusFilter, categoryFilter]);

  if (!open) return null;

  const isAdmin = user.role === "admin";

  const handleStatusTab = (next: StatusFilter) => {
    setStatusFilter(next);
    if (isAdmin) {
      onToggleHistory(next === "history");
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-3 sm:p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label="Notifications and Reminders"
    >
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-2xl max-h-[88vh] flex flex-col gap-3.5">
        <div className="flex items-start justify-between border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="liquid-glass-island flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-teal-300">
              <Bell className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 truncate">
                Notifications &amp; Reminders
              </h2>
              <p className="text-xs text-slate-500 truncate">
                Live transaction, settlement, chargeback, security, and system alerts ({unreadCount} unread)
              </p>
            </div>
          </div>
          {/* Close button intentionally remains first button inside dialog */}
          <button
            type="button"
            aria-label="Close notifications"
            onClick={onClose}
            className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Action bar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {isAdmin ? (
              <button
                type="button"
                disabled={dispatchBusy}
                onClick={() => void onDispatchReminders()}
                className="min-h-[38px] rounded-xl bg-teal-600 px-3 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
              >
                {dispatchBusy ? "Scanning..." : "Scan & Dispatch Reminders"}
              </button>
            ) : null}
            <button
              type="button"
              disabled={unreadCount === 0}
              onClick={() => void onMarkAllRead()}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-45"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              Mark All Read
            </button>
            <button
              type="button"
              onClick={onRefresh}
              aria-label="Refresh notifications"
              className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-slate-300 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1">
            {(
              [
                { id: "all", label: `All (${unreadCount + readCount})` },
                { id: "unread", label: `Unread (${unreadCount})` },
                { id: "read", label: `Read (${readCount})` },
                ...(isAdmin ? [{ id: "history", label: "History" }] : []),
              ] as Array<{ id: StatusFilter; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleStatusTab(tab.id)}
                className={`min-h-[32px] rounded-lg px-2.5 text-[11px] font-semibold transition-colors ${
                  statusFilter === tab.id
                    ? "bg-[#0B1324] text-teal-300 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Category filter tabs */}
        <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-3">
          {(
            [
              { id: "all", label: "All Categories" },
              { id: "transaction", label: "Transactions" },
              { id: "settlement", label: "Settlements" },
              { id: "chargeback", label: "Chargebacks" },
              { id: "security", label: "Security" },
              { id: "system", label: "System" },
            ] as Array<{ id: CategoryFilter; label: string }>
          ).map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setCategoryFilter(cat.id)}
              className={`min-h-[32px] rounded-full px-3 text-[11px] font-semibold border transition-colors ${
                categoryFilter === cat.id
                  ? "border-teal-600 bg-teal-50 text-teal-800"
                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        {error ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 flex items-center justify-between gap-2">
            <span>{error}</span>
            <button type="button" onClick={onRefresh} className="font-semibold underline">
              Retry
            </button>
          </div>
        ) : null}

        {/* Notification List */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 pr-1">
          {loading && notifications.length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-500">
              Loading real-time notifications...
            </p>
          ) : filtered.length === 0 ? (
            <div className="py-10 text-center space-y-1">
              <History className="mx-auto h-6 w-6 text-slate-300" />
              <p className="text-xs font-medium text-slate-600">
                No {categoryFilter !== "all" ? categoryFilter : ""} notifications in this view.
              </p>
              {showHistory ? (
                <p className="text-[11px] text-slate-400">
                  Archived and read notification history appears here.
                </p>
              ) : null}
            </div>
          ) : (
            filtered.map((n) => {
              const cat = resolveCategory(n);
              const meta = CATEGORY_META[cat];
              const CatIcon = meta.Icon;
              const isBusy = busyItemId === n.id;

              return (
                <div
                  key={n.id}
                  className={`py-3 text-xs space-y-1.5 ${
                    n.archived_at ? "opacity-60" : n.is_read ? "opacity-80" : ""
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {!n.is_read && !n.archived_at ? (
                          <span
                            aria-label="Unread"
                            className="inline-block h-2 w-2 rounded-full bg-teal-600"
                          />
                        ) : null}
                        <span
                          className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${meta.badgeCls}`}
                        >
                          <CatIcon className="h-3 w-3" />
                          {meta.label}
                        </span>
                        <span
                          className={`font-bold ${
                            n.severity === "critical"
                              ? "text-rose-700"
                              : n.severity === "warning"
                              ? "text-amber-800"
                              : "text-slate-900"
                          }`}
                        >
                          {n.title}
                        </span>
                      </div>
                      <p className="text-slate-600 leading-relaxed">{n.body}</p>
                      <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-400">
                        <span>{formatDisplayDateTime(n.created_at, businessTimezone)}</span>
                        {n.is_read && n.read_at ? (
                          <span>· Read {formatDisplayDateTime(n.read_at, businessTimezone)}</span>
                        ) : null}
                        {n.email_dispatched ? (
                          <span className="text-emerald-700 font-medium">
                            · Email/Webhook dispatched
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {!n.is_read && !n.archived_at ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          title="Mark as read"
                          aria-label={`Mark notification read ${n.title}`}
                          onClick={async () => {
                            setBusyItemId(n.id);
                            try {
                              await onMarkRead(n.id);
                            } finally {
                              setBusyItemId(null);
                            }
                          }}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-teal-700 hover:bg-teal-50 disabled:opacity-40"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                      ) : null}
                      {n.link_path ? (
                        <Link
                          href={n.link_path}
                          onClick={onClose}
                          className="inline-flex min-h-[32px] items-center rounded-lg bg-slate-100 px-2.5 text-[11px] font-semibold text-teal-800 hover:bg-teal-50"
                        >
                          Open &rarr;
                        </Link>
                      ) : null}
                      {isAdmin ? (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            title={n.archived_at ? "Restore notification" : "Archive notification"}
                            aria-label={`${n.archived_at ? "Recover" : "Archive"} notification ${n.title}`}
                            onClick={async () => {
                              setBusyItemId(n.id);
                              try {
                                await onArchiveToggle(n.id, Boolean(n.archived_at));
                              } finally {
                                setBusyItemId(null);
                              }
                            }}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 disabled:opacity-40"
                          >
                            {n.archived_at ? (
                              <RotateCcw className="h-3.5 w-3.5" />
                            ) : (
                              <Archive className="h-3.5 w-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            aria-label={`Delete notification ${n.title}`}
                            onClick={async () => {
                              setBusyItemId(n.id);
                              try {
                                await onDelete(n.id);
                              } finally {
                                setBusyItemId(null);
                              }
                            }}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-rose-600 hover:bg-rose-50 disabled:opacity-40"
                            title="Delete notification"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
