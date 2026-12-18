"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Bell,
  LayoutDashboard,
  Landmark,
  FilePlus2,
  TrendingUp,
  ShieldAlert,
  Users,
  ClipboardList,
  Settings,
  LogOut,
  ChevronDown,
  Wifi,
  WifiOff,
  RefreshCw,
  Sun,
  Moon,
  ShieldCheck,
  Trash2,
  X,
  CheckCheck,
} from "lucide-react";
import type { SessionUser } from "@/lib/types";
import {
  MAIN_ADMIN_APPROVAL_EVENT,
  type MainAdminApprovalRequestDetail,
} from "@/lib/client/admin-approval";
import { useRealtimeSync, type RealtimeStatus } from "@/lib/client/use-realtime";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

interface NotificationRow {
  id: string;
  title: string;
  body: string;
  severity: "info" | "warning" | "critical";
  link_path: string;
  is_read: boolean;
  email_dispatched: boolean;
  created_at: string;
}

const ADMIN_TABS: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/bank", label: "Bank", icon: Landmark },
  { href: "/data-entry", label: "Data Entry", icon: FilePlus2 },
  { href: "/profit", label: "Profit", icon: TrendingUp },
  { href: "/chargeback", label: "Chargeback", icon: ShieldAlert },
];

const STAFF_TABS: NavItem[] = [
  { href: "/bank", label: "Bank", icon: Landmark },
  { href: "/data-entry", label: "Data Entry", icon: FilePlus2 },
  { href: "/chargeback", label: "Chargeback", icon: ShieldAlert },
];

function SyncPill({ status }: { status: RealtimeStatus }) {
  if (status === "live") {
    return (
      <span
        data-testid="realtime-status"
        className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-1 text-xs font-medium text-emerald-300 border border-emerald-500/30"
      >
        <Wifi className="h-3.5 w-3.5" />
        Live
      </span>
    );
  }
  if (status === "offline") {
    return (
      <span
        data-testid="realtime-status"
        className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/20 px-2.5 py-1 text-xs font-medium text-rose-200 border border-rose-500/40"
      >
        <WifiOff className="h-3.5 w-3.5" />
        Offline
      </span>
    );
  }
  return (
    <span
      data-testid="realtime-status"
      className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/20 px-2.5 py-1 text-xs font-medium text-amber-200 border border-amber-500/40"
    >
      <RefreshCw className="h-3.5 w-3.5 animate-spin" />
      {status === "connecting" ? "Connecting" : "Reconnecting"}
    </span>
  );
}

export function PortalShell({
  user,
  children,
}: {
  user: SessionUser;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [accountOpen, setAccountOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  // Dark mode persisted in localStorage
  const [darkMode, setDarkMode] = useState(false);
  useEffect(() => {
    try {
      const saved = localStorage.getItem("portal_theme");
      const isDark = saved === "dark";
      setDarkMode(isDark);
      document.documentElement.classList.toggle("dark", isDark);
    } catch {
      // Ignore storage error
    }
  }, []);

  const toggleTheme = () => {
    const next = !darkMode;
    setDarkMode(next);
    document.documentElement.classList.toggle("dark", next);
    try {
      localStorage.setItem("portal_theme", next ? "dark" : "light");
    } catch {
      // Ignore storage error
    }
  };

  // Notifications Drawer
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifs, setNotifs] = useState<NotificationRow[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [dispatchBusy, setDispatchBusy] = useState(false);

  // Account Self 2FA Security Modal (Admin & Staff)
  const [secOpen, setSecOpen] = useState(false);
  const [totpEnabled, setTotpEnabled] = useState(false);
  const [emailOtpEnabled, setEmailOtpEnabled] = useState(false);
  const [backupCount, setBackupCount] = useState(0);
  const [setupSecret, setSetupSecret] = useState<string | null>(null);
  const [setupUri, setSetupUri] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [secMsg, setSecMsg] = useState<string | null>(null);
  const [secError, setSecError] = useState<string | null>(null);

  // Main Admin Approval Dialog (triggered when Promoted Admin runs a Main-Admin-governed action)
  const [approvalReq, setApprovalReq] = useState<MainAdminApprovalRequestDetail | null>(null);
  const [approvalCode, setApprovalCode] = useState("");

  useEffect(() => {
    const handler = (ev: Event) => {
      const custom = ev as CustomEvent<MainAdminApprovalRequestDetail>;
      setApprovalReq(custom.detail);
      setApprovalCode("");
    };
    window.addEventListener(MAIN_ADMIN_APPROVAL_EVENT, handler);
    return () => window.removeEventListener(MAIN_ADMIN_APPROVAL_EVENT, handler);
  }, []);

  const loadNotifications = useCallback(async () => {
    try {
      const res = await fetch("/api/notifications", { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as {
        notifications?: NotificationRow[];
        unreadCount?: number;
      };
      setNotifs(json.notifications ?? []);
      setUnreadCount(json.unreadCount ?? 0);
    } catch {
      // Non-blocking
    }
  }, []);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  const loadSecurity = async () => {
    setSecError(null);
    try {
      const res = await fetch("/api/auth/2fa", { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as {
        totpEnabled: boolean;
        emailOtpEnabled: boolean;
        backupCodesRemaining: number;
      };
      setTotpEnabled(json.totpEnabled);
      setEmailOtpEnabled(json.emailOtpEnabled);
      setBackupCount(json.backupCodesRemaining);
    } catch {
      // Ignore
    }
  };

  const tabs = user.role === "admin" ? ADMIN_TABS : STAFF_TABS;

  const { status } = useRealtimeSync({
    enabled: true,
    topics: ["transactions", "accounts", "daily_fx", "payouts", "transfers", "disputes", "entities"],
    onRefresh: (topic) => {
      void loadNotifications();
      window.dispatchEvent(new CustomEvent("portal:realtime-sync", { detail: { topic } }));
    },
  });

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      router.push("/login");
      router.refresh();
    }
  };

  const markAllRead = async () => {
    await fetch("/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "mark_all_read" }),
    });
    await loadNotifications();
  };

  const dispatchReminders = async () => {
    setDispatchBusy(true);
    try {
      await fetch("/api/notifications", { method: "POST" });
      await loadNotifications();
    } finally {
      setDispatchBusy(false);
    }
  };

  const handle2faAction = async (
    action: "begin_totp" | "confirm_totp" | "disable_totp" | "toggle_email_otp" | "regenerate_backup_codes"
  ) => {
    setSecError(null);
    setSecMsg(null);
    try {
      const res = await fetch("/api/auth/2fa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          code: totpCode,
          emailOtpEnabled: !emailOtpEnabled,
        }),
      });
      const json = (await res.json()) as {
        secret?: string;
        otpauthUri?: string;
        backupCodes?: string[];
        totpEnabled?: boolean;
        emailOtpEnabled?: boolean;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || "Security update failed");
      if (json.secret) {
        setSetupSecret(json.secret);
        setSetupUri(json.otpauthUri || null);
      }
      if (json.backupCodes) {
        setBackupCodes(json.backupCodes);
        setSetupSecret(null);
        setTotpCode("");
        setSecMsg("2FA enabled! Save these backup codes in a safe place.");
      }
      if (action === "disable_totp") {
        setBackupCodes([]);
        setSetupSecret(null);
        setSecMsg("2FA disabled for your account.");
      }
      await loadSecurity();
      window.dispatchEvent(new CustomEvent("portal:security-updated"));
    } catch (err) {
      setSecError(err instanceof Error ? err.message : "Failed to update 2FA");
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 lg:flex">
      {/* Desktop Dark Navy Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-[#0B1324] text-slate-100 border-r border-slate-800 z-30">
        <div className="flex items-center justify-between px-4 py-4 border-b border-slate-800">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-teal-400">
              Settlement Ops
            </p>
            <h1 className="text-sm font-bold text-white leading-tight">
              Reconciliation Portal
            </h1>
          </div>
          <SyncPill status={status} />
        </div>

        <div className="flex items-center justify-between gap-2 px-4 py-2 border-b border-slate-800/70">
          <button
            type="button"
            onClick={() => {
              setNotifOpen(true);
              void loadNotifications();
            }}
            aria-label="Open notifications"
            className="inline-flex min-h-[34px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-slate-900/90 px-2.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
          >
            <Bell className="h-3.5 w-3.5 text-teal-400" />
            <span>Alerts</span>
            {unreadCount > 0 ? (
              <span className="rounded-full bg-rose-600 px-1.5 py-0.2 text-[10px] font-bold text-white">
                {unreadCount}
              </span>
            ) : null}
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle dark mode"
            title={darkMode ? "Switch to Light Mode" : "Switch to Dark Mode"}
            className="inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-lg bg-slate-900/90 px-2.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
          >
            {darkMode ? <Sun className="h-3.5 w-3.5 text-amber-300" /> : <Moon className="h-3.5 w-3.5 text-teal-300" />}
            <span>{darkMode ? "Light" : "Dark"}</span>
          </button>
        </div>

        <nav aria-label="Primary navigation" className="flex-1 px-3 py-4 space-y-1">
          {tabs.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex min-h-[44px] items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-400 ${
                  active
                    ? "bg-teal-600 text-white shadow-sm"
                    : "text-slate-300 hover:bg-slate-800/80 hover:text-white"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        {/* Account Menu in Sidebar Footer */}
        <div className="border-t border-slate-800 p-3 relative">
          <button
            type="button"
            onClick={() => setAccountOpen((o) => !o)}
            aria-expanded={accountOpen}
            className="flex w-full min-h-[48px] items-center justify-between gap-2 rounded-xl bg-slate-900/80 px-3 py-2 text-left hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-teal-400"
          >
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-white">{user.fullName}</p>
              <p className="truncate text-[11px] text-slate-400">{user.email}</p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="rounded bg-slate-700 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-teal-300">
                {user.role}
              </span>
              <ChevronDown className="h-4 w-4 text-slate-400" />
            </div>
          </button>

          {accountOpen ? (
            <div className="mt-2 space-y-1 rounded-xl border border-slate-700 bg-slate-900 p-1.5 shadow-xl">
              {user.role === "admin" ? (
                <>
                  <Link
                    href="/admin/staff"
                    onClick={() => setAccountOpen(false)}
                    className="flex min-h-[40px] items-center gap-2.5 rounded-lg px-3 text-xs font-medium text-slate-200 hover:bg-slate-800"
                  >
                    <Users className="h-4 w-4 text-teal-400" />
                    Staff Management
                  </Link>
                  <Link
                    href="/admin/audit"
                    onClick={() => setAccountOpen(false)}
                    className="flex min-h-[40px] items-center gap-2.5 rounded-lg px-3 text-xs font-medium text-slate-200 hover:bg-slate-800"
                  >
                    <ClipboardList className="h-4 w-4 text-teal-400" />
                    Audit Log
                  </Link>
                  <Link
                    href="/admin/settings"
                    onClick={() => setAccountOpen(false)}
                    className="flex min-h-[40px] items-center gap-2.5 rounded-lg px-3 text-xs font-medium text-slate-200 hover:bg-slate-800"
                  >
                    <Settings className="h-4 w-4 text-teal-400" />
                    Settings &amp; Backups
                  </Link>
                  <div className="my-1 border-t border-slate-800" />
                </>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  setAccountOpen(false);
                  setSecOpen(true);
                  void loadSecurity();
                }}
                className="flex w-full min-h-[40px] items-center gap-2.5 rounded-lg px-3 text-xs font-medium text-slate-200 hover:bg-slate-800"
              >
                <ShieldCheck className="h-4 w-4 text-teal-400" />
                2FA &amp; Account Security
              </button>
              <button
                type="button"
                disabled={signingOut}
                onClick={handleSignOut}
                className="flex w-full min-h-[40px] items-center gap-2.5 rounded-lg px-3 text-xs font-medium text-rose-300 hover:bg-rose-950/60"
              >
                <LogOut className="h-4 w-4" />
                {signingOut ? "Signing out..." : "Sign Out"}
              </button>
            </div>
          ) : null}
        </div>
      </aside>

      {/* Main Content Column */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Mobile Header */}
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-slate-800 bg-[#0B1324] px-3 py-2.5 text-white lg:hidden">
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-teal-400">
              Settlement Portal · {user.role.toUpperCase()}
            </p>
            <p className="truncate text-xs font-semibold text-white">{user.fullName}</p>
          </div>
          <div className="flex items-center gap-1.5">
            <SyncPill status={status} />
            <button
              type="button"
              onClick={() => {
                setNotifOpen(true);
                void loadNotifications();
              }}
              aria-label="Mobile alerts"
              className="relative inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg bg-slate-800 text-slate-100"
            >
              <Bell className="h-4 w-4" />
              {unreadCount > 0 ? (
                <span className="absolute -top-1 -right-1 rounded-full bg-rose-600 px-1 text-[9px] font-bold">
                  {unreadCount}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Mobile theme toggle"
              className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg bg-slate-800 text-slate-100"
            >
              {darkMode ? <Sun className="h-4 w-4 text-amber-300" /> : <Moon className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={() => setAccountOpen((o) => !o)}
              aria-label="Account menu"
              className="inline-flex min-h-[38px] items-center gap-1 rounded-lg bg-slate-800 px-2.5 text-xs font-medium text-slate-100"
            >
              Menu
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
          </div>
        </header>

        {accountOpen ? (
          <div className="border-b border-slate-200 bg-white px-4 py-3 shadow-md lg:hidden">
            <p className="text-xs text-slate-500 mb-2">{user.email}</p>
            <div className="grid grid-cols-1 gap-1.5">
              {user.role === "admin" ? (
                <>
                  <Link
                    href="/admin/staff"
                    onClick={() => setAccountOpen(false)}
                    className="flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-800"
                  >
                    <Users className="h-4 w-4 text-teal-600" />
                    Staff Management
                  </Link>
                  <Link
                    href="/admin/audit"
                    onClick={() => setAccountOpen(false)}
                    className="flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-800"
                  >
                    <ClipboardList className="h-4 w-4 text-teal-600" />
                    Audit Log
                  </Link>
                  <Link
                    href="/admin/settings"
                    onClick={() => setAccountOpen(false)}
                    className="flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-800"
                  >
                    <Settings className="h-4 w-4 text-teal-600" />
                    Settings &amp; Backups
                  </Link>
                </>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  setAccountOpen(false);
                  setSecOpen(true);
                  void loadSecurity();
                }}
                className="flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-800"
              >
                <ShieldCheck className="h-4 w-4 text-teal-600" />
                2FA &amp; Account Security
              </button>
              <button
                type="button"
                onClick={handleSignOut}
                className="flex min-h-[44px] items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 text-sm font-semibold text-rose-700"
              >
                <LogOut className="h-4 w-4" />
                Sign Out
              </button>
            </div>
          </div>
        ) : null}

        {status === "offline" ? (
          <div
            role="status"
            className="bg-rose-600 px-4 py-2 text-center text-xs font-medium text-white"
          >
            You appear offline. Submissions require a live server connection; data will resync automatically once reconnected.
          </div>
        ) : null}

        <main className="flex-1 px-3 py-4 pb-24 sm:px-6 sm:py-6 lg:pb-8 max-w-full min-w-0">
          {children}
        </main>
      </div>

      {/* Sticky Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Mobile bottom navigation"
        className="fixed bottom-0 inset-x-0 z-40 border-t border-slate-800 bg-[#0B1324] text-slate-200 lg:hidden pb-[env(safe-area-inset-bottom)]"
      >
        <div
          className={`grid ${tabs.length === 5 ? "grid-cols-5" : "grid-cols-3"} items-center`}
        >
          {tabs.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex min-h-[56px] flex-col items-center justify-center gap-1 px-1 py-1.5 text-[11px] font-medium transition-colors ${
                  active ? "text-teal-400" : "text-slate-400 hover:text-white"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate max-w-full">{item.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>

      {/* Notifications Drawer */}
      {notifOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4" role="dialog" aria-modal="true" aria-label="Notifications and Reminders">
          <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-2xl max-h-[85vh] overflow-y-auto space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">Notifications &amp; Reminders</h2>
                <p className="text-xs text-slate-500">
                  Real-time pending settlement, low-balance, FX, and overdue deadline alerts.
                </p>
              </div>
              <button type="button" onClick={() => setNotifOpen(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {user.role === "admin" ? (
                <button
                  type="button"
                  disabled={dispatchBusy}
                  onClick={dispatchReminders}
                  className="min-h-[36px] rounded-lg bg-teal-600 px-3 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
                >
                  {dispatchBusy ? "Scanning..." : "Scan & Dispatch Reminders"}
                </button>
              ) : null}
              <button
                type="button"
                onClick={markAllRead}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-300 px-3 text-xs font-medium text-slate-700"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                Mark All Read
              </button>
            </div>
            <div className="divide-y divide-slate-100">
              {notifs.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500">No notifications yet.</p>
              ) : (
                notifs.map((n) => (
                  <div
                    key={n.id}
                    className={`py-3 text-xs space-y-1 ${n.is_read ? "opacity-70" : "font-medium"}`}
                  >
                    <div className="flex items-center justify-between gap-2">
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
                      <div className="flex items-center gap-2 shrink-0">
                        {n.link_path ? (
                          <Link
                            href={n.link_path}
                            onClick={() => setNotifOpen(false)}
                            className="text-[11px] font-semibold text-teal-700 hover:underline"
                          >
                            Open &rarr;
                          </Link>
                        ) : null}
                        {user.role === "admin" ? (
                          <button
                            type="button"
                            aria-label={`Delete notification ${n.title}`}
                            onClick={async () => {
                              await fetch("/api/notifications", {
                                method: "PATCH",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ id: n.id, action: "delete" }),
                              });
                              await loadNotifications();
                            }}
                            className="inline-flex h-6 w-6 items-center justify-center rounded text-rose-600 hover:bg-rose-50"
                            title="Delete notification"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        ) : null}
                      </div>
                    </div>
                    <p className="text-slate-600">{n.body}</p>
                    {n.email_dispatched ? (
                      <p className="text-[10px] text-emerald-700">Email/Webhook dispatched</p>
                    ) : null}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* 2FA & Account Security Modal */}
      {secOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4" role="dialog" aria-modal="true" aria-label="2FA and Account Security">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl max-h-[90vh] overflow-y-auto space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-base font-bold text-slate-900">2FA &amp; OTP Security</h2>
              <button type="button" onClick={() => setSecOpen(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            {secError ? (
              <div className="rounded-lg bg-rose-50 p-2.5 text-xs text-rose-800">{secError}</div>
            ) : null}
            {secMsg ? (
              <div className="rounded-lg bg-emerald-50 p-2.5 text-xs text-emerald-900">{secMsg}</div>
            ) : null}

            <div className="rounded-xl border border-slate-200 p-3.5 text-xs space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-900">Authenticator App (TOTP 2FA)</span>
                <span className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${totpEnabled ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>
                  {totpEnabled ? `Enabled (${backupCount} backup left)` : "Disabled"}
                </span>
              </div>

              {!totpEnabled && !setupSecret ? (
                <button
                  type="button"
                  onClick={() => handle2faAction("begin_totp")}
                  className="min-h-[38px] rounded-lg bg-teal-600 px-3 text-xs font-semibold text-white"
                >
                  Setup Authenticator 2FA
                </button>
              ) : null}

              {setupSecret ? (
                <div className="space-y-2 rounded-lg bg-slate-50 p-3 border border-slate-200">
                  <p className="font-semibold text-slate-800">
                    Add this key to Google Authenticator / Authy:
                  </p>
                  <code className="block break-all rounded bg-white p-2 font-mono text-xs border border-slate-200">
                    {setupSecret}
                  </code>
                  {setupUri ? (
                    <a href={setupUri} className="inline-block text-[11px] font-semibold text-teal-700 hover:underline">
                      Open in Authenticator App
                    </a>
                  ) : null}
                  <div className="flex gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value)}
                      placeholder="Enter 6-digit OTP"
                      className="flex-1 min-h-[38px] rounded-lg border border-slate-300 px-2.5 text-xs font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => handle2faAction("confirm_totp")}
                      className="min-h-[38px] rounded-lg bg-teal-600 px-3 text-xs font-semibold text-white"
                    >
                      Verify &amp; Enable
                    </button>
                  </div>
                </div>
              ) : null}

              {totpEnabled ? (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handle2faAction("regenerate_backup_codes")}
                    className="min-h-[36px] rounded-lg border border-slate-300 px-3 font-medium"
                  >
                    Regenerate Backup Codes
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await handle2faAction("disable_totp");
                      await handle2faAction("begin_totp");
                    }}
                    className="min-h-[36px] rounded-lg border border-teal-300 bg-teal-50 px-3 font-semibold text-teal-900"
                  >
                    Replace Authenticator App
                  </button>
                  <button
                    type="button"
                    onClick={() => handle2faAction("disable_totp")}
                    className="min-h-[36px] rounded-lg border border-rose-300 bg-rose-50 px-3 font-semibold text-rose-800"
                  >
                    Disable 2FA
                  </button>
                </div>
              ) : null}

              {backupCodes.length > 0 ? (
                <div className="rounded-lg bg-amber-50 border border-amber-200 p-2.5 space-y-1">
                  <p className="font-bold text-amber-950">One-Time Recovery Backup Codes:</p>
                  <div className="grid grid-cols-2 gap-1 font-mono text-[11px] text-amber-900">
                    {backupCodes.map((c) => (
                      <span key={c}>{c}</span>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>

            {user.role === "admin" ? (
              <div className="rounded-xl border border-teal-200 bg-teal-50 p-3 text-xs text-teal-950">
                <p className="font-bold">Mandatory Administrator Login Policy</p>
                <p className="mt-0.5 text-[11px]">
                  Every Administrator sign-in strictly requires Password + personal Authenticator App (TOTP 2FA). Email OTP login is restricted to Staff only.
                </p>
              </div>
            ) : (
              <div className="flex items-center justify-between rounded-xl border border-slate-200 p-3.5 text-xs">
                <div>
                  <p className="font-bold text-slate-900">One-Time Email OTP Sign-In</p>
                  <p className="text-[11px] text-slate-500">Allow passwordless 6-digit OTP verification on login</p>
                </div>
                <button
                  type="button"
                  onClick={() => handle2faAction("toggle_email_otp")}
                  className={`min-h-[34px] rounded-lg px-3 font-semibold ${
                    emailOtpEnabled ? "bg-teal-600 text-white" : "border border-slate-300 text-slate-700"
                  }`}
                >
                  {emailOtpEnabled ? "On" : "Off"}
                </button>
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* Main Admin Authenticator Approval Dialog (for Promoted Admin Sensitive Actions) */}
      {approvalReq ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Main Admin Authenticator Approval"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const clean = approvalCode.trim();
              const req = approvalReq;
              setApprovalReq(null);
              setApprovalCode("");
              req.resolve(clean.length === 6 ? clean : null);
            }}
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between border-b border-slate-200 pb-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-amber-700">
                  Main Admin Governance Control
                </p>
                <h2 className="text-base font-bold text-slate-900">
                  Main Admin Authenticator Code Required
                </h2>
              </div>
              <button
                type="button"
                aria-label="Cancel Main Admin Approval"
                onClick={() => {
                  const req = approvalReq;
                  setApprovalReq(null);
                  setApprovalCode("");
                  req.resolve(null);
                }}
                className="text-slate-500 hover:text-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
              {approvalReq.message}
            </p>
            <div>
              <label htmlFor="main-admin-approval-code" className="block text-xs font-semibold text-slate-700">
                Main Admin&apos;s Live 6-Digit Authenticator App Code
              </label>
              <input
                id="main-admin-approval-code"
                type="text"
                inputMode="numeric"
                pattern="[0-9]{6}"
                minLength={6}
                maxLength={6}
                required
                autoFocus
                value={approvalCode}
                onChange={(e) => setApprovalCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="Enter Main Admin 6-digit TOTP code"
                className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 font-mono text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  const req = approvalReq;
                  setApprovalReq(null);
                  setApprovalCode("");
                  req.resolve(null);
                }}
                className="min-h-[40px] rounded-xl border border-slate-300 px-4 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={approvalCode.length !== 6}
                className="min-h-[40px] rounded-xl bg-teal-600 px-4 text-xs font-bold text-white hover:bg-teal-700 disabled:opacity-40"
              >
                Authorize &amp; Proceed
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
