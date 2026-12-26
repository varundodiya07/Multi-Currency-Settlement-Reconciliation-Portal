"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Bell,
  CalendarClock,
  ChevronDown,
  ClipboardList,
  Compass,
  KeyRound,
  LogOut,
  Maximize2,
  Minimize2,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Search,
  ServerCrash,
  Settings,
  ShieldCheck,
  Sun,
  User as UserIcon,
  Users,
  Wifi,
  WifiOff,
} from "lucide-react";
import type { SessionUser } from "@/lib/types";
import type { RealtimeStatus } from "@/lib/client/use-realtime";
import type {
  ProfileModalTab,
  ThemePreference,
  UserDialogKind,
} from "@/components/auth/UserSecurityDialogs";

export interface SmartHeaderProps {
  user: SessionUser;
  businessTimezone: string;
  realtimeStatus: RealtimeStatus;
  onRetryConnection: () => void;
  unreadCount: number;
  themePreference: ThemePreference;
  onThemeChange: (pref: ThemePreference) => void;
  onOpenNotifications: () => void;
  onOpenDialog: (dialog: UserDialogKind, profileTab?: ProfileModalTab) => void;
  onOpenTwoFactorModal: () => void;
  onOpenCommandPalette?: () => void;
  sidebarOpen?: boolean;
  onToggleSidebar?: () => void;
}

function getUserInitials(fullName: string, email: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
  }
  const base = parts[0] || email;
  return base.slice(0, 2).toUpperCase() || "SP";
}

function formatHeaderClock(now: Date, timeZone: string): {
  dateLabel: string;
  timeLabel: string;
} {
  try {
    const dateLabel = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
    const timeLabel = new Intl.DateTimeFormat("en-IN", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(now);
    return { dateLabel, timeLabel };
  } catch {
    return {
      dateLabel: now.toISOString().slice(0, 10),
      timeLabel: now.toISOString().slice(11, 16),
    };
  }
}

function resolveConnectionDisplay(status: RealtimeStatus): {
  label: string;
  chipCls: string;
  dotCls: string;
  Icon: React.ComponentType<{ className?: string }>;
  retryable: boolean;
  spinning: boolean;
} {
  switch (status) {
    case "live":
      return {
        label: "Live",
        chipCls:
          "bg-emerald-500/12 text-emerald-300 border-emerald-500/30",
        dotCls: "bg-emerald-400",
        Icon: Wifi,
        retryable: false,
        spinning: false,
      };
    case "connecting":
      return {
        label: "Connecting",
        chipCls:
          "bg-amber-500/15 text-amber-200 border-amber-400/35",
        dotCls: "bg-amber-400 animate-pulse",
        Icon: RefreshCw,
        retryable: false,
        spinning: true,
      };
    case "reconnecting":
      return {
        label: "Reconnecting",
        chipCls:
          "bg-amber-500/18 text-amber-200 border-amber-400/40",
        dotCls: "bg-amber-400 animate-pulse",
        Icon: RefreshCw,
        retryable: false,
        spinning: true,
      };
    case "unavailable":
      return {
        label: "Server Unavailable",
        chipCls:
          "bg-red-500/18 text-red-200 border-red-500/40 hover:bg-red-500/28",
        dotCls: "bg-red-400",
        Icon: ServerCrash,
        retryable: true,
        spinning: false,
      };
    case "offline":
    default:
      return {
        label: "Offline",
        chipCls:
          "bg-red-500/15 text-red-200 border-red-500/35 hover:bg-red-500/25",
        dotCls: "bg-red-400",
        Icon: WifiOff,
        retryable: true,
        spinning: false,
      };
  }
}

/**
 * Sticky 64px Linear/Mercury-inspired glassmorphic top command bar with
 * Cmd+K global search trigger, live connection status, business clock,
 * theme switcher, and synchronized account drawer.
 */
export function SmartHeader({
  user,
  businessTimezone,
  realtimeStatus,
  onRetryConnection,
  unreadCount,
  themePreference,
  onThemeChange,
  onOpenNotifications,
  onOpenDialog,
  onOpenTwoFactorModal,
  onOpenCommandPalette,
  sidebarOpen = true,
  onToggleSidebar,
}: SmartHeaderProps) {
  const [compact, setCompact] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [fullscreenSupported, setFullscreenSupported] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [clock, setClock] = useState<{ dateLabel: string; timeLabel: string } | null>(null);

  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  const lastScrollYRef = useRef(0);
  const scrollRafRef = useRef<number | null>(null);

  useEffect(() => {
    const syncClock = () => setClock(formatHeaderClock(new Date(), businessTimezone));
    syncClock();
    const tid = setInterval(syncClock, 30_000);

    const supported =
      typeof document !== "undefined" && Boolean(document.fullscreenEnabled);
    setFullscreenSupported(supported);
    setIsFullscreen(Boolean(document.fullscreenElement));

    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFsChange);

    return () => {
      clearInterval(tid);
      document.removeEventListener("fullscreenchange", onFsChange);
    };
  }, [businessTimezone]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    lastScrollYRef.current = window.scrollY || 0;

    const updateOnScroll = () => {
      scrollRafRef.current = null;
      const y = window.scrollY || 0;
      const delta = y - lastScrollYRef.current;

      if (y <= 20) {
        setCompact(false);
      } else if (y > 48 && delta > 8) {
        setCompact(true);
      } else if (delta < -8) {
        setCompact(false);
      }
      lastScrollYRef.current = y;
    };

    const onScroll = () => {
      if (scrollRafRef.current === null) {
        scrollRafRef.current = requestAnimationFrame(updateOnScroll);
      }
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && menuContainerRef.current && !menuContainerRef.current.contains(target)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [menuOpen]);

  const toggleFullscreen = useCallback(async () => {
    if (!fullscreenSupported) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Ignore browser gesture/permission denial cleanly
    }
  }, [fullscreenSupported]);

  const homeHref = user.role === "admin" ? "/dashboard" : "/data-entry";
  const initials = useMemo(
    () => getUserInitials(user.fullName, user.email),
    [user.fullName, user.email]
  );
  const conn = resolveConnectionDisplay(realtimeStatus);
  const ConnIcon = conn.Icon;

  const avatarPresenceColor =
    realtimeStatus === "live"
      ? "bg-emerald-400"
      : realtimeStatus === "offline" || realtimeStatus === "unavailable"
      ? "bg-red-400"
      : "bg-amber-400";

  return (
    <div
      className="sticky z-30 w-full px-2 sm:px-4 lg:px-6 pt-[max(0.5rem,env(safe-area-inset-top))] max-w-full"
      style={{ top: 0 }}
    >
      <header
        data-testid="smart-header"
        data-compact={compact ? "true" : "false"}
        aria-label="Settlement Portal Smart Header"
        className={`liquid-glass-header ${
          compact
            ? "liquid-glass-header-compact min-h-[54px] rounded-2xl px-3 py-1.5 sm:px-4"
            : "min-h-[64px] rounded-2xl px-3.5 py-2 sm:px-5"
        } text-zinc-100 flex items-center`}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
        >
          <div className="liquid-glass-sheen absolute inset-y-0 -left-1/2 w-[200%]" />
        </div>

        <div className="relative flex w-full items-center justify-between gap-2 min-w-0">
          {/* Left: Sidebar Rail Toggle + Brand + Search Cmd+K + Clock */}
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
            {onToggleSidebar ? (
              <button
                type="button"
                data-testid="sidebar-toggle-btn"
                onClick={onToggleSidebar}
                aria-label={sidebarOpen ? "Close sidebar menu" : "Open sidebar menu"}
                title={sidebarOpen ? "Close sidebar menu" : "Open sidebar menu"}
                className="inline-flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#18181B]/80 text-indigo-300 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6366F1]"
              >
                {sidebarOpen ? (
                  <PanelLeftClose className="h-4 w-4" />
                ) : (
                  <PanelLeftOpen className="h-4 w-4" />
                )}
              </button>
            ) : null}

            <Link
              href={homeHref}
              className="group flex items-center gap-2.5 min-w-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6366F1]"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#6366F1] to-[#06B6D4] shadow-[0_6px_16px_-6px_rgba(99,102,241,0.65)] text-white">
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  className="h-4.5 w-4.5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M7 7h10l-2.5-2.5" />
                  <path d="M17 17H7l2.5 2.5" />
                  <circle cx="7" cy="12" r="2.2" />
                  <circle cx="17" cy="12" r="2.2" />
                </svg>
              </span>
              <span className="min-w-0">
                <span className="block truncate text-xs sm:text-sm font-bold tracking-[-0.02em] text-white">
                  Settlement Portal
                </span>
                <span
                  className={`block truncate text-[10px] font-medium text-cyan-300/90 transition-all duration-200 ${
                    compact ? "h-0 opacity-0 overflow-hidden" : "opacity-100"
                  }`}
                >
                  Multi-Currency Ops · {user.role.toUpperCase()}
                </span>
              </span>
            </Link>

            {/* Global Command Palette Search Trigger (Desktop pill / Mobile icon) */}
            {onOpenCommandPalette ? (
              <button
                type="button"
                data-testid="cmd-palette-trigger"
                onClick={onOpenCommandPalette}
                aria-label="Global quick search"
                title="Open Command Search (Ctrl+K / Cmd+K)"
                className="inline-flex min-h-[38px] items-center gap-2 rounded-xl border border-white/10 bg-[#18181B]/90 px-2.5 lg:px-3 text-xs text-zinc-400 hover:border-indigo-500/40 hover:text-white transition-colors"
              >
                <Search className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
                <span className="hidden lg:inline truncate max-w-[160px]">Search ledger, routes...</span>
                <kbd className="hidden lg:inline-flex items-center rounded border border-white/12 bg-black/40 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                  ⌘K
                </kbd>
              </button>
            ) : null}

            {/* Business Date & Timezone Pill */}
            <div
              data-testid="smart-header-clock"
              className="hidden xl:inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#18181B]/80 px-2.5 py-1.5 text-[11px] font-mono font-medium text-zinc-300 tabular-nums shrink-0"
              title={`Business Timezone: ${businessTimezone}`}
            >
              <CalendarClock className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
              <span>{clock ? `${clock.dateLabel} · ${clock.timeLabel}` : "--:--"}</span>
              <span className="text-cyan-300 font-semibold">{businessTimezone}</span>
            </div>
          </div>

          {/* Right: Market/Realtime Status, Alerts Bell, Theme Switcher, Fullscreen, Avatar & Quick Menu */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {conn.retryable ? (
              <button
                type="button"
                data-testid="smart-header-connection"
                onClick={onRetryConnection}
                title="Retry server connection"
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-2 sm:px-2.5 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6366F1] ${conn.chipCls}`}
              >
                <span className={`h-2 w-2 rounded-full ${conn.dotCls}`} />
                <ConnIcon className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden sm:inline">{conn.label}</span>
              </button>
            ) : (
              <div
                data-testid="smart-header-connection"
                title={`Connection status: ${conn.label}`}
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-2 sm:px-2.5 text-[11px] font-semibold ${conn.chipCls}`}
              >
                <span className={`h-2 w-2 rounded-full ${conn.dotCls}`} />
                <ConnIcon className={`h-3.5 w-3.5 shrink-0 ${conn.spinning ? "animate-spin" : ""}`} />
                <span className="hidden sm:inline">{conn.label}</span>
              </div>
            )}

            <button
              type="button"
              data-testid="smart-header-bell"
              onClick={onOpenNotifications}
              aria-label="Open notification center"
              title="Notifications & Reminders"
              className="relative inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-white/10 bg-[#18181B]/80 text-zinc-200 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6366F1]"
            >
              <Bell className="h-4 w-4 text-cyan-300" />
              {unreadCount > 0 ? (
                <span
                  data-testid="smart-header-unread"
                  className="absolute -top-1 -right-1 inline-flex min-w-[18px] h-[18px] items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white shadow-sm"
                >
                  {unreadCount > 99 ? "99+" : unreadCount}
                </span>
              ) : null}
            </button>

            <div
              role="group"
              aria-label="Header theme switcher"
              className="hidden xl:inline-flex items-center rounded-xl border border-white/10 bg-[#18181B]/85 p-0.5"
            >
              {(
                [
                  { id: "light", label: "Light theme", Icon: Sun },
                  { id: "dark", label: "Dark theme", Icon: Moon },
                  { id: "system", label: "System theme", Icon: Monitor },
                ] as const
              ).map(({ id, label, Icon }) => {
                const active = themePreference === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-label={label}
                    aria-pressed={active}
                    title={label}
                    onClick={() => onThemeChange(id)}
                    className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6366F1] ${
                      active
                        ? "bg-gradient-to-br from-[#6366F1]/40 to-[#06B6D4]/30 text-white border border-indigo-400/40"
                        : "text-zinc-400 hover:text-white hover:bg-white/10"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </button>
                );
              })}
            </div>

            {fullscreenSupported ? (
              <button
                type="button"
                data-testid="smart-header-fullscreen"
                onClick={() => void toggleFullscreen()}
                aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
                title={isFullscreen ? "Exit Fullscreen" : "Toggle Fullscreen"}
                className="hidden md:inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-white/10 bg-[#18181B]/80 text-zinc-300 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6366F1]"
              >
                {isFullscreen ? (
                  <Minimize2 className="h-4 w-4 text-cyan-300" />
                ) : (
                  <Maximize2 className="h-4 w-4" />
                )}
              </button>
            ) : null}

            <button
              type="button"
              data-testid="smart-header-avatar"
              onClick={() => onOpenDialog("profile", "overview")}
              aria-label={`Open profile for ${user.fullName}`}
              className="hidden sm:inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-white/10 bg-[#18181B]/85 pl-1.5 pr-2.5 text-left hover:border-indigo-500/40 hover:bg-[#1f1f24] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6366F1]"
            >
              <span className="relative inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-[#6366F1] to-[#06B6D4] text-[11px] font-bold text-white">
                {initials}
                <span
                  aria-label="Account online indicator"
                  className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[#09090B] ${avatarPresenceColor}`}
                />
              </span>
              <span className="hidden lg:block max-w-[130px] min-w-0 leading-tight">
                <span className="block truncate text-xs font-semibold text-white">
                  {user.fullName}
                </span>
                <span className="block truncate text-[10px] font-semibold uppercase tracking-wider text-cyan-300">
                  {user.isMainAdmin ? "Main Admin" : user.role}
                </span>
              </span>
            </button>

            <div ref={menuContainerRef} className="relative">
              <button
                type="button"
                data-testid="smart-header-menu-btn"
                onClick={() => setMenuOpen((o) => !o)}
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                aria-label="Quick-access menu"
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/10 bg-[#18181B]/85 px-2.5 text-xs font-semibold text-zinc-100 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6366F1]"
              >
                <span className="relative inline-flex sm:hidden h-6 w-6 items-center justify-center rounded-md bg-gradient-to-br from-[#6366F1] to-[#06B6D4] text-[10px] font-bold text-white">
                  {initials}
                  <span
                    className={`absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full ring-1 ring-[#09090B] ${avatarPresenceColor}`}
                  />
                </span>
                <span className="hidden sm:inline">Quick Menu</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform duration-200 ${
                    menuOpen ? "rotate-180 text-cyan-300" : "text-zinc-400"
                  }`}
                />
              </button>

              {menuOpen ? (
                <div
                  role="menu"
                  aria-label="Smart Header Quick Access"
                  data-testid="smart-header-menu"
                  className="liquid-glass-panel island-panel-animate glass-scrollbar absolute right-0 top-full mt-2 w-[min(calc(100vw-24px),300px)] max-h-[min(75dvh,540px)] overflow-y-auto overscroll-contain rounded-2xl p-2.5 text-zinc-100 z-50 space-y-2"
                >
                  <div className="rounded-xl bg-white/[0.04] px-3 py-2 border border-white/8 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-bold text-white">
                        {user.fullName}
                      </span>
                      <span className="rounded bg-indigo-500/20 border border-indigo-400/30 px-1.5 py-0.5 text-[10px] font-bold uppercase text-indigo-200 shrink-0">
                        {user.isMainAdmin ? "Main Admin" : user.role}
                      </span>
                    </div>
                    <p className="truncate text-[11px] text-zinc-400">{user.email}</p>
                    <p className="flex items-center gap-1.5 text-[10px] font-mono text-cyan-300 tabular-nums pt-0.5">
                      <CalendarClock className="h-3 w-3 shrink-0" />
                      <span>
                        {clock ? `${clock.dateLabel} · ${clock.timeLabel}` : "--:--"} ·{" "}
                        {businessTimezone}
                      </span>
                    </p>
                  </div>

                  <div className="rounded-xl bg-white/[0.04] p-2 border border-white/8 space-y-1.5">
                    <p className="px-1 text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                      Theme Mode
                    </p>
                    <div className="grid grid-cols-3 gap-1">
                      {(
                        [
                          { id: "light", label: "Light", Icon: Sun },
                          { id: "dark", label: "Dark", Icon: Moon },
                          { id: "system", label: "System", Icon: Monitor },
                        ] as const
                      ).map(({ id, label, Icon }) => {
                        const active = themePreference === id;
                        return (
                          <button
                            key={id}
                            type="button"
                            onClick={() => onThemeChange(id)}
                            className={`flex min-h-[38px] items-center justify-center gap-1 rounded-lg text-[11px] font-semibold transition-colors ${
                              active
                                ? "bg-indigo-500/25 text-white border border-indigo-400/45"
                                : "text-zinc-300 hover:bg-white/10"
                            }`}
                          >
                            <Icon className="h-3.5 w-3.5" />
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-1">
                    {fullscreenSupported ? (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuOpen(false);
                          void toggleFullscreen();
                        }}
                        className="flex w-full min-h-[44px] items-center justify-between gap-2 rounded-xl px-3 text-xs font-medium text-zinc-100 hover:bg-white/10"
                      >
                        <span className="flex items-center gap-2">
                          {isFullscreen ? (
                            <Minimize2 className="h-4 w-4 text-cyan-400" />
                          ) : (
                            <Maximize2 className="h-4 w-4 text-cyan-400" />
                          )}
                          {isFullscreen ? "Exit Fullscreen" : "Enter Fullscreen"}
                        </span>
                      </button>
                    ) : null}

                    {conn.retryable ? (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuOpen(false);
                          onRetryConnection();
                        }}
                        className="flex w-full min-h-[44px] items-center gap-2 rounded-xl px-3 text-xs font-medium text-amber-200 hover:bg-white/10"
                      >
                        <RefreshCw className="h-4 w-4" />
                        Retry Server Connection ({conn.label})
                      </button>
                    ) : null}

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenNotifications();
                      }}
                      className="flex w-full min-h-[44px] items-center justify-between gap-2 rounded-xl px-3 text-xs font-medium text-zinc-100 hover:bg-white/10"
                    >
                      <span className="flex items-center gap-2">
                        <Bell className="h-4 w-4 text-cyan-400" />
                        Notification Center
                      </span>
                      {unreadCount > 0 ? (
                        <span className="rounded-full bg-red-500 px-2 py-0.5 text-[10px] font-bold text-white">
                          {unreadCount}
                        </span>
                      ) : null}
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenDialog("profile", "overview");
                      }}
                      className="flex w-full min-h-[44px] items-center gap-2 rounded-xl px-3 text-xs font-medium text-zinc-100 hover:bg-white/10"
                    >
                      <UserIcon className="h-4 w-4 text-indigo-400" />
                      My Profile &amp; Active Sessions
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenTwoFactorModal();
                      }}
                      className="flex w-full min-h-[44px] items-center gap-2 rounded-xl px-3 text-xs font-medium text-zinc-100 hover:bg-white/10"
                    >
                      <ShieldCheck className="h-4 w-4 text-emerald-400" />
                      Google Authenticator (2FA)
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenDialog("password");
                      }}
                      className="flex w-full min-h-[44px] items-center gap-2 rounded-xl px-3 text-xs font-medium text-zinc-100 hover:bg-white/10"
                    >
                      <KeyRound className="h-4 w-4 text-cyan-400" />
                      Change Password
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenDialog("nav_appearance");
                      }}
                      className="flex w-full min-h-[44px] items-center gap-2 rounded-xl px-3 text-xs font-medium text-zinc-100 hover:bg-white/10"
                    >
                      <Compass className="h-4 w-4 text-indigo-400" />
                      Navigation Dock Settings
                    </button>

                    {user.role === "admin" ? (
                      <div className="border-t border-white/10 pt-1 space-y-1">
                        <Link
                          href="/admin/staff"
                          role="menuitem"
                          onClick={() => setMenuOpen(false)}
                          className="flex w-full min-h-[44px] items-center gap-2 rounded-xl px-3 text-xs font-medium text-zinc-100 hover:bg-white/10"
                        >
                          <Users className="h-4 w-4 text-cyan-400" />
                          Staff Management
                        </Link>
                        <Link
                          href="/admin/audit"
                          role="menuitem"
                          onClick={() => setMenuOpen(false)}
                          className="flex w-full min-h-[44px] items-center gap-2 rounded-xl px-3 text-xs font-medium text-zinc-100 hover:bg-white/10"
                        >
                          <ClipboardList className="h-4 w-4 text-cyan-400" />
                          Audit Log
                        </Link>
                        <Link
                          href="/admin/settings"
                          role="menuitem"
                          onClick={() => setMenuOpen(false)}
                          className="flex w-full min-h-[44px] items-center gap-2 rounded-xl px-3 text-xs font-medium text-zinc-100 hover:bg-white/10"
                        >
                          <Settings className="h-4 w-4 text-cyan-400" />
                          Settings &amp; Backups
                        </Link>
                      </div>
                    ) : null}

                    <div className="border-t border-white/10 pt-1">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuOpen(false);
                          onOpenDialog("signout");
                        }}
                        className="flex w-full min-h-[44px] items-center gap-2 rounded-xl px-3 text-xs font-semibold text-red-300 hover:bg-red-500/15"
                      >
                        <LogOut className="h-4 w-4" />
                        Sign Out
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </header>
    </div>
  );
}
