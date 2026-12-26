"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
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
  ServerCrash,
  Sun,
  Moon,
  PanelLeftClose,
  ShieldCheck,
  User as UserIcon,
  X,
} from "lucide-react";
import type { SessionUser } from "@/lib/types";
import {
  DEFAULT_TIER_PANELS,
  normalizeAllowedPanels,
  type PortalPanelId,
} from "@/lib/domain/permissions";
import {
  MAIN_ADMIN_APPROVAL_EVENT,
  type MainAdminApprovalRequestDetail,
} from "@/lib/client/admin-approval";
import {
  clearFastCache,
  invalidateFastCache,
  setFastCacheUserScope,
} from "@/lib/client/fast-cache";
import { DEFAULT_TIMEZONE } from "@/lib/domain/time";
import { useRealtimeSync, type RealtimeStatus } from "@/lib/client/use-realtime";
import { useIslandPosition } from "@/lib/client/use-island-position";
import { DynamicIsland } from "@/components/DynamicIsland";
import { SmartHeader } from "@/components/SmartHeader";
import { CommandPaletteModal } from "@/components/CommandPaletteModal";
import {
  NotificationCenterDialog,
  type PortalNotificationRow,
} from "@/components/NotificationCenterDialog";
import { PersonalTwoFactorCard } from "@/components/auth/PersonalTwoFactorCard";
import {
  UserSecurityDialogs,
  type ProfileModalTab,
  type ThemePreference,
  type UserDialogKind,
} from "@/components/auth/UserSecurityDialogs";

interface NavItem {
  id: PortalPanelId;
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const ADMIN_TABS: NavItem[] = [
  { id: "dashboard", href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "bank", href: "/bank", label: "Bank", icon: Landmark },
  { id: "data_entry", href: "/data-entry", label: "Data Entry", icon: FilePlus2 },
  { id: "profit", href: "/profit", label: "Profit", icon: TrendingUp },
  { id: "chargeback", href: "/chargeback", label: "Chargeback", icon: ShieldAlert },
];

const STAFF_TABS: NavItem[] = [
  { id: "bank", href: "/bank", label: "Bank", icon: Landmark },
  { id: "data_entry", href: "/data-entry", label: "Data Entry", icon: FilePlus2 },
  { id: "chargeback", href: "/chargeback", label: "Chargeback", icon: ShieldAlert },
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
  if (status === "unavailable") {
    return (
      <span
        data-testid="realtime-status"
        className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/25 px-2.5 py-1 text-xs font-medium text-rose-100 border border-rose-500/45"
      >
        <ServerCrash className="h-3.5 w-3.5" />
        Server Unavailable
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
  user: initialUser,
  businessTimezone = DEFAULT_TIMEZONE,
  runtimeMode,
  children,
}: {
  user: SessionUser;
  businessTimezone?: string;
  runtimeMode?: "local" | "supabase";
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<SessionUser>(initialUser);
  const liveUserRef = useRef<SessionUser>(initialUser);
  useEffect(() => {
    setUser(initialUser);
    liveUserRef.current = initialUser;
  }, [initialUser]);

  const [accountOpen, setAccountOpen] = useState(false);
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState(true);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  // Theme preference persisted in localStorage ("light" | "dark" | "system")
  const [themePreference, setThemePreference] = useState<ThemePreference>("light");
  const [darkMode, setDarkMode] = useState(false);

  const applyResolvedTheme = useCallback((pref: ThemePreference) => {
    const prefersDark =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches;
    const isDark = pref === "dark" || (pref === "system" && prefersDark);
    setDarkMode(isDark);
    document.documentElement.classList.toggle("dark", isDark);
  }, []);

  useEffect(() => {
    try {
      const saved = localStorage.getItem("portal_theme");
      const pref: ThemePreference =
        saved === "dark" || saved === "system" ? saved : "light";
      setThemePreference(pref);
      applyResolvedTheme(pref);
    } catch {
      // Ignore storage error
    }
  }, [applyResolvedTheme]);

  useEffect(() => {
    if (themePreference !== "system" || typeof window === "undefined") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = () => applyResolvedTheme("system");
    mq.addEventListener?.("change", listener);
    return () => mq.removeEventListener?.("change", listener);
  }, [themePreference, applyResolvedTheme]);

  const setTheme = useCallback(
    (pref: ThemePreference) => {
      setThemePreference(pref);
      applyResolvedTheme(pref);
      try {
        localStorage.setItem("portal_theme", pref);
      } catch {
        // Ignore storage error
      }
    },
    [applyResolvedTheme]
  );

  const toggleTheme = () => {
    setTheme(darkMode ? "light" : "dark");
  };

  // Notifications Drawer
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifs, setNotifs] = useState<PortalNotificationRow[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [readCount, setReadCount] = useState(0);
  const [notifLoading, setNotifLoading] = useState(false);
  const [notifError, setNotifError] = useState<string | null>(null);
  const [notifShowHistory, setNotifShowHistory] = useState(false);
  const [dispatchBusy, setDispatchBusy] = useState(false);

  // Account Self 2FA Security Modal (Admin & Staff)
  const [secOpen, setSecOpen] = useState(false);

  // Dynamic Island Navigation Position & Account Security Dialogs
  const islandRef = useRef<HTMLDivElement | null>(null);
  const positionApi = useIslandPosition(islandRef);
  const [userDialog, setUserDialog] = useState<UserDialogKind>(null);
  const [profileTab, setProfileTab] = useState<ProfileModalTab>("overview");

  const openUserDialog = useCallback(
    (dialog: UserDialogKind, tab: ProfileModalTab = "overview") => {
      setAccountOpen(false);
      setProfileTab(tab);
      setUserDialog(dialog);
    },
    []
  );

  // Command Palette (Cmd+K / Ctrl+K)
  const [cmdOpen, setCmdOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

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

  const loadNotifications = useCallback(
    async (includeHistory = notifShowHistory) => {
      setNotifLoading(true);
      setNotifError(null);
      try {
        const qs = includeHistory ? "?includeArchived=1" : "";
        const res = await fetch(`/api/notifications${qs}`, { cache: "no-store" });
        const json = (await res.json()) as {
          notifications?: PortalNotificationRow[];
          unreadCount?: number;
          readCount?: number;
          error?: string;
        };
        if (!res.ok) {
          setNotifError(json.error ?? "Failed to load notifications.");
          return;
        }
        setNotifs(json.notifications ?? []);
        setUnreadCount(json.unreadCount ?? 0);
        setReadCount(json.readCount ?? 0);
      } catch {
        setNotifError("Unable to reach server while fetching notifications.");
      } finally {
        setNotifLoading(false);
      }
    },
    [notifShowHistory]
  );

  useEffect(() => {
    void loadNotifications(notifShowHistory);
  }, [loadNotifications, notifShowHistory]);

  useEffect(() => {
    if (accountOpen) {
      accountMenuRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [accountOpen]);

  useEffect(() => {
    if (!mobileSidebarOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileSidebarOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileSidebarOpen]);

  const toggleSidebarResponsive = useCallback(() => {
    if (typeof window !== "undefined" && window.innerWidth >= 768) {
      setDesktopSidebarOpen((prev) => !prev);
    } else {
      setMobileSidebarOpen((prev) => !prev);
    }
  }, []);

  const allowedPanels =
    user.isMainAdmin || user.isSuperAdmin
      ? DEFAULT_TIER_PANELS.super_admin
      : normalizeAllowedPanels(
          user.accountTier ?? (user.role === "admin" ? "admin" : "staff"),
          user.allowedPanels
        );
  const tabs = (user.role === "admin" ? ADMIN_TABS : STAFF_TABS).filter((t) =>
    allowedPanels.includes(t.id)
  );

  // Set user cache scope synchronously on client before child useEffects fire
  if (typeof window !== "undefined") {
    setFastCacheUserScope(user.id);
  }

  // Prefetch allowed routes cleanly on idle
  useEffect(() => {
    setFastCacheUserScope(user.id);
    const tid = setTimeout(() => {
      for (const tab of tabs) {
        router.prefetch(tab.href);
      }
      if (user.role === "admin") {
        router.prefetch("/admin/staff");
        router.prefetch("/admin/audit");
        router.prefetch("/admin/settings");
      }
    }, 120);
    return () => clearTimeout(tid);
  }, [user.id, user.role, tabs, router]);

  const pendingSyncTopicsRef = useRef<Set<string>>(new Set());
  const syncFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingAuthSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastAuthSyncAtRef = useRef(0);

  const verifyLiveSession = useCallback(async (force = false) => {
    const now = Date.now();
    const elapsed = now - lastAuthSyncAtRef.current;
    if (!force && elapsed < 350) {
      if (!pendingAuthSyncTimerRef.current) {
        pendingAuthSyncTimerRef.current = setTimeout(() => {
          pendingAuthSyncTimerRef.current = null;
          void verifyLiveSession(true);
        }, Math.max(80, 400 - elapsed));
      }
      return;
    }
    lastAuthSyncAtRef.current = now;
    try {
      const res = await fetch("/api/auth/me", { cache: "no-store" });
      if (res.status === 401 || res.status === 403) {
        clearFastCache();
        window.location.assign(
          res.status === 403 ? "/login?error=account_disabled" : "/login"
        );
        return;
      }
      if (!res.ok) return;
      const json = (await res.json()) as { user?: SessionUser | null };
      const latest = json.user;
      if (!latest) return;

      const cur = liveUserRef.current;
      const panelsChanged =
        JSON.stringify(latest.allowedPanels ?? []) !==
        JSON.stringify(cur.allowedPanels ?? []);
      const permsChanged =
        JSON.stringify(latest.permissions ?? {}) !==
        JSON.stringify(cur.permissions ?? {});

      if (
        latest.role !== cur.role ||
        latest.isSuperAdmin !== cur.isSuperAdmin ||
        latest.accountTier !== cur.accountTier ||
        latest.fullName !== cur.fullName ||
        latest.email !== cur.email ||
        latest.staffCode !== cur.staffCode ||
        panelsChanged ||
        permsChanged
      ) {
        liveUserRef.current = latest;
        setUser(latest);
        clearFastCache();
        router.refresh();
      }
    } catch {
      // Transient offline / network errors are handled by realtime connection watchdog
    }
  }, [router]);

  useEffect(() => {
    return () => {
      if (syncFlushTimerRef.current) clearTimeout(syncFlushTimerRef.current);
      if (pendingAuthSyncTimerRef.current) clearTimeout(pendingAuthSyncTimerRef.current);
    };
  }, []);

  const { status, retryConnection } = useRealtimeSync({
    enabled: true,
    runtimeMode,
    topics: [
      "transactions",
      "accounts",
      "daily_fx",
      "payouts",
      "settlements",
      "transfers",
      "disputes",
      "entities",
      "profiles",
      "user_invitations",
      "currencies",
      "app_settings",
      "kyc",
      "audit",
      "factory_reset",
    ],
    onRefresh: (topic) => {
      pendingSyncTopicsRef.current.add(topic);
      if (syncFlushTimerRef.current) return;
      syncFlushTimerRef.current = setTimeout(() => {
        syncFlushTimerRef.current = null;
        const batch = Array.from(pendingSyncTopicsRef.current);
        pendingSyncTopicsRef.current.clear();

        invalidateFastCache();
        void loadNotifications();

        if (
          batch.some((t) =>
            [
              "profiles",
              "user_invitations",
              "app_settings",
              "currencies",
              "factory_reset",
              "reconnect",
            ].includes(t)
          )
        ) {
          void verifyLiveSession();
        }

        const primaryTopic = batch[0] ?? "sync";
        window.dispatchEvent(
          new CustomEvent("portal:realtime-sync", {
            detail: { topic: primaryTopic, topics: batch },
          })
        );
      }, 150);
    },
  });

  const handleSignOut = async () => {
    setSigningOut(true);
    clearFastCache();
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      clearFastCache();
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

  const markRead = async (id: string) => {
    await fetch("/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, action: "mark_read" }),
    });
    await loadNotifications();
  };

  const archiveToggleNotification = async (id: string, currentlyArchived: boolean) => {
    await fetch("/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, action: currentlyArchived ? "recover" : "archive" }),
    });
    await loadNotifications();
  };

  const deleteNotification = async (id: string) => {
    await fetch("/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, action: "delete" }),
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

  return (
    <div className="portal-glass-surface portal-glass-bg relative min-h-screen text-slate-900 dark:text-white lg:flex">
      {/* Ambient Atmospheric Orbs Behind Translucent Glass Panels */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
        <div className="glass-ambient-orb-1 absolute -top-28 -left-24 h-[460px] w-[460px] rounded-full" />
        <div className="glass-ambient-orb-2 absolute top-1/4 -right-28 h-[420px] w-[420px] rounded-full" />
        <div className="glass-ambient-orb-3 absolute -bottom-32 left-1/3 h-[440px] w-[440px] rounded-full" />
      </div>

      {/* Mobile Slide-Over Backdrop Scrim (<768px) */}
      {mobileSidebarOpen ? (
        <div
          aria-hidden="true"
          onClick={() => setMobileSidebarOpen(false)}
          className="fixed inset-0 z-40 bg-black/70 backdrop-blur-xs md:hidden"
        />
      ) : null}

      {/* Fixed 240px Desktop / Compact 72px Tablet Icon-Only Rail / Mobile Drawer Sidebar */}
      <aside
        aria-label="Workspace sidebar"
        className={`liquid-glass-sidebar glass-scrollbar fixed inset-y-0 left-0 z-50 md:z-30 h-dvh overflow-y-auto overflow-x-hidden overscroll-contain flex-col pb-4 text-zinc-100 transition-all duration-200 ease-out ${
          mobileSidebarOpen
            ? "flex w-60 max-w-[85vw] translate-x-0"
            : "hidden md:flex md:w-[72px] lg:w-60"
        } ${desktopSidebarOpen ? "md:translate-x-0" : "md:-translate-x-full md:pointer-events-none"}`}
      >
        <div className="flex items-center justify-between gap-2 px-3.5 py-3.5 border-b border-white/8 shrink-0">
          <div className={`min-w-0 flex-1 ${mobileSidebarOpen ? "" : "md:hidden lg:block"}`}>
            <p className="truncate text-[10px] font-semibold uppercase tracking-[0.06em] text-cyan-400 whitespace-nowrap">
              Settlement Ops
            </p>
            <h1 className="truncate text-[13px] font-bold tracking-[-0.02em] text-white leading-tight">
              Reconciliation Portal
            </h1>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <span className={mobileSidebarOpen ? "" : "md:hidden lg:inline-flex"}>
              <SyncPill status={status} />
            </span>
            <button
              type="button"
              data-testid="sidebar-close-btn"
              onClick={() => {
                setMobileSidebarOpen(false);
                if (typeof window !== "undefined" && window.innerWidth >= 768) {
                  setDesktopSidebarOpen(false);
                }
              }}
              aria-label="Close sidebar menu"
              title="Close sidebar menu"
              className="inline-flex min-h-[32px] min-w-[32px] items-center justify-center rounded-lg border border-white/10 bg-[#18181B] text-zinc-300 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-[#6366F1]"
            >
              <PanelLeftClose className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className={`flex items-center justify-between gap-2 px-3 lg:px-4 py-2.5 border-b border-white/8 shrink-0 ${mobileSidebarOpen ? "" : "md:flex-col lg:flex-row"}`}>
          <button
            type="button"
            onClick={() => {
              setNotifOpen(true);
              void loadNotifications();
            }}
            aria-label="Open notifications"
            title="Alerts & Notifications"
            className="inline-flex min-h-[36px] flex-1 w-full items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-[#18181B] px-2.5 text-xs font-medium text-zinc-100 transition hover:bg-white/10"
          >
            <Bell className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
            <span className={mobileSidebarOpen ? "" : "md:hidden lg:inline"}>Alerts</span>
            {unreadCount > 0 ? (
              <span className="rounded-full bg-red-500 px-1.5 py-0.2 text-[10px] font-bold text-white">
                {unreadCount}
              </span>
            ) : null}
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle dark mode"
            title={darkMode ? "Switch to Light Mode" : "Switch to Dark Mode"}
            className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-[#18181B] px-2.5 text-xs font-medium text-zinc-100 transition hover:bg-white/10 w-full lg:w-auto"
          >
            {darkMode ? <Sun className="h-3.5 w-3.5 text-amber-300 shrink-0" /> : <Moon className="h-3.5 w-3.5 text-indigo-400 shrink-0" />}
            <span className={mobileSidebarOpen ? "" : "md:hidden lg:inline"}>{darkMode ? "Light" : "Dark"}</span>
          </button>
        </div>

        <nav aria-label="Primary navigation" className="flex-1 px-2.5 lg:px-3 py-4 space-y-1.5 shrink-0">
          {tabs.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                title={item.label}
                onClick={() => setMobileSidebarOpen(false)}
                className={`flex min-h-[44px] items-center ${mobileSidebarOpen ? "justify-start" : "md:justify-center lg:justify-start"} gap-3 rounded-xl px-3 py-2.5 text-sm font-medium border transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6366F1] ${
                  active
                    ? "border-indigo-400/40 bg-gradient-to-r from-[#6366F1] to-[#06B6D4] text-white shadow-[0_8px_22px_-8px_rgba(99,102,241,0.65),inset_0_1px_0_rgba(255,255,255,0.22)]"
                    : "border-transparent text-zinc-400 hover:border-white/10 hover:bg-[#18181B] hover:text-white"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className={mobileSidebarOpen ? "" : "md:sr-only lg:not-sr-only"}>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        {/* Scrollable & Collapsible Account Menu in Sidebar Footer */}
        <div className="border-t border-white/8 p-2.5 lg:p-3 relative shrink-0">
          <button
            type="button"
            onClick={() => setAccountOpen((o) => !o)}
            aria-expanded={accountOpen}
            title={`${user.fullName} (${user.role})`}
            className="flex w-full min-h-[48px] items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#18181B] px-2.5 lg:px-3 py-2 text-left transition hover:border-indigo-500/35 focus-visible:outline-2 focus-visible:outline-[#6366F1]"
          >
            <div className={`min-w-0 ${mobileSidebarOpen ? "" : "md:hidden lg:block"}`}>
              <p className="truncate text-xs font-semibold text-white">{user.fullName}</p>
              <p className="truncate text-[11px] text-zinc-400">{user.email}</p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0 mx-auto lg:mx-0">
              <span className={`rounded-md border border-indigo-400/30 bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-indigo-200 ${mobileSidebarOpen ? "" : "md:hidden lg:inline-block"}`}>
                {user.role}
              </span>
              <ChevronDown
                className={`h-4 w-4 text-zinc-400 transition-transform duration-200 ${
                  accountOpen ? "rotate-180 text-cyan-300" : ""
                }`}
              />
            </div>
          </button>

          {accountOpen ? (
            <div
              ref={accountMenuRef}
              className="liquid-glass-panel island-panel-animate glass-scrollbar mt-2 max-h-[min(360px,52dvh)] overflow-y-auto overscroll-contain space-y-1 rounded-xl p-1.5"
            >
              {user.role === "admin" ? (
                <>
                  <Link
                    href="/admin/staff"
                    onClick={() => {
                      setAccountOpen(false);
                      setMobileSidebarOpen(false);
                    }}
                    className="flex min-h-[40px] items-center gap-2.5 rounded-lg px-3 text-xs font-medium text-slate-100 hover:bg-white/10"
                  >
                    <Users className="h-4 w-4 text-teal-300 shrink-0" />
                    Staff Management
                  </Link>
                  <Link
                    href="/admin/audit"
                    onClick={() => {
                      setAccountOpen(false);
                      setMobileSidebarOpen(false);
                    }}
                    className="flex min-h-[40px] items-center gap-2.5 rounded-lg px-3 text-xs font-medium text-slate-100 hover:bg-white/10"
                  >
                    <ClipboardList className="h-4 w-4 text-teal-300 shrink-0" />
                    Audit Log
                  </Link>
                  <Link
                    href="/admin/settings"
                    onClick={() => {
                      setAccountOpen(false);
                      setMobileSidebarOpen(false);
                    }}
                    className="flex min-h-[40px] items-center gap-2.5 rounded-lg px-3 text-xs font-medium text-slate-100 hover:bg-white/10"
                  >
                    <Settings className="h-4 w-4 text-teal-300 shrink-0" />
                    Settings &amp; Backups
                  </Link>
                  <div className="my-1 border-t border-white/10" />
                </>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  setMobileSidebarOpen(false);
                  openUserDialog("profile", "overview");
                }}
                className="flex w-full min-h-[40px] items-center gap-2.5 rounded-lg px-3 text-xs font-medium text-slate-100 hover:bg-white/10"
              >
                <UserIcon className="h-4 w-4 text-teal-300 shrink-0" />
                Profile, Sessions &amp; Dock
              </button>
              <button
                type="button"
                onClick={() => {
                  setAccountOpen(false);
                  setMobileSidebarOpen(false);
                  setSecOpen(true);
                }}
                className="flex w-full min-h-[40px] items-center gap-2.5 rounded-lg px-3 text-xs font-medium text-slate-100 hover:bg-white/10"
              >
                <ShieldCheck className="h-4 w-4 text-teal-300 shrink-0" />
                Google Auth &amp; 2FA Settings
              </button>
              <button
                type="button"
                disabled={signingOut}
                onClick={() => {
                  setMobileSidebarOpen(false);
                  openUserDialog("signout");
                }}
                className="flex w-full min-h-[40px] items-center gap-2.5 rounded-lg px-3 text-xs font-medium text-rose-300 hover:bg-rose-950/60"
              >
                <LogOut className="h-4 w-4 shrink-0" />
                {signingOut ? "Signing out..." : "Sign Out"}
              </button>
            </div>
          ) : null}
        </div>
      </aside>

      {/* Main Content Column */}
      <div
        className={`relative z-10 flex-1 flex flex-col min-w-0 transition-[padding] duration-200 ease-out ${
          desktopSidebarOpen ? "md:pl-[72px] lg:pl-60" : "md:pl-0"
        }`}
      >
        {/* Sticky 64px Glassmorphic Smart Header (Synchronized across mobile, tablet, laptop & desktop) */}
        <SmartHeader
          user={user}
          businessTimezone={businessTimezone}
          realtimeStatus={status}
          onRetryConnection={retryConnection}
          unreadCount={unreadCount}
          themePreference={themePreference}
          onThemeChange={setTheme}
          sidebarOpen={desktopSidebarOpen}
          onToggleSidebar={toggleSidebarResponsive}
          onOpenCommandPalette={() => setCmdOpen(true)}
          onOpenNotifications={() => {
            setAccountOpen(false);
            setNotifOpen(true);
            void loadNotifications(notifShowHistory);
          }}
          onOpenDialog={openUserDialog}
          onOpenTwoFactorModal={() => {
            setAccountOpen(false);
            setSecOpen(true);
          }}
        />

        {status === "offline" || status === "unavailable" ? (
          <div
            role="status"
            className="mx-2 sm:mx-4 lg:mx-6 mt-2 rounded-xl bg-rose-600 px-4 py-2 text-center text-xs font-medium text-white flex flex-wrap items-center justify-center gap-2"
          >
            <span>
              {status === "offline"
                ? "You appear offline. Submissions require a live server connection; data will resync automatically once reconnected."
                : "Server connection unavailable. Real-time sync is temporarily disrupted; submissions will resume when backend responds."}
            </span>
            <button
              type="button"
              onClick={retryConnection}
              className="rounded-lg bg-white/15 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-white/25"
            >
              Retry
            </button>
          </div>
        ) : null}

        <main className="flex-1 px-3 py-4 pb-28 sm:px-6 sm:py-6 lg:pb-28 max-w-full min-w-0">
          {children}
        </main>
      </div>

      {/* Liquid Glass Dynamic Island Navigation (Replaces legacy mobile bottom bar) */}
      <DynamicIsland
        user={user}
        currentPath={pathname}
        realtimeStatus={status}
        unreadCount={unreadCount}
        islandRef={islandRef}
        positionApi={positionApi}
        onOpenDialog={openUserDialog}
        onOpenTwoFactorModal={() => {
          setAccountOpen(false);
          setSecOpen(true);
        }}
        onOpenNotifications={() => {
          setAccountOpen(false);
          setNotifOpen(true);
          void loadNotifications();
        }}
      />

      {/* User Account, Sessions, Password, Navigation Position & Sign-Out Confirmation Modals */}
      <UserSecurityDialogs
        dialog={userDialog}
        initialProfileTab={profileTab}
        onClose={() => setUserDialog(null)}
        user={user}
        themePreference={themePreference}
        onThemeChange={setTheme}
        positionApi={positionApi}
        signingOut={signingOut}
        onConfirmSignOut={handleSignOut}
        onOpenTwoFactorModal={() => setSecOpen(true)}
      />

      {/* Categorized Notification Center Drawer */}
      <NotificationCenterDialog
        open={notifOpen}
        onClose={() => setNotifOpen(false)}
        user={user}
        businessTimezone={businessTimezone}
        notifications={notifs}
        unreadCount={unreadCount}
        readCount={readCount}
        loading={notifLoading}
        error={notifError}
        dispatchBusy={dispatchBusy}
        showHistory={notifShowHistory}
        onToggleHistory={(next) => {
          setNotifShowHistory(next);
          void loadNotifications(next);
        }}
        onRefresh={() => void loadNotifications(notifShowHistory)}
        onDispatchReminders={dispatchReminders}
        onMarkAllRead={markAllRead}
        onMarkRead={markRead}
        onArchiveToggle={archiveToggleNotification}
        onDelete={deleteNotification}
      />

      {/* Global Command Search Palette (Cmd+K / Ctrl+K) */}
      <CommandPaletteModal
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        user={user}
        themePreference={themePreference}
        onThemeChange={setTheme}
        onOpenNotifications={() => {
          setAccountOpen(false);
          setNotifOpen(true);
          void loadNotifications(notifShowHistory);
        }}
        onOpenDialog={openUserDialog}
        onOpenTwoFactorModal={() => {
          setAccountOpen(false);
          setSecOpen(true);
        }}
      />

      {/* 2FA & Account Security Modal */}
      {secOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4" role="dialog" aria-modal="true" aria-label="2FA and Account Security">
          <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-2xl max-h-[90vh] overflow-y-auto space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-base font-bold text-slate-900">Account Login Security (Google Auth 2FA)</h2>
              <button type="button" aria-label="Close security settings" onClick={() => setSecOpen(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <PersonalTwoFactorCard compact />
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
