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
          "bg-emerald-500/15 text-emerald-200 border-emerald-400/35",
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
          "bg-amber-500/20 text-amber-200 border-amber-400/40",
        dotCls: "bg-amber-400 animate-pulse",
        Icon: RefreshCw,
        retryable: false,
        spinning: true,
      };
    case "unavailable":
      return {
        label: "Server Unavailable",
        chipCls:
          "bg-rose-500/25 text-rose-100 border-rose-400/45 hover:bg-rose-500/35",
        dotCls: "bg-rose-400",
        Icon: ServerCrash,
        retryable: true,
        spinning: false,
      };
    case "offline":
    default:
      return {
        label: "Offline",
        chipCls:
          "bg-rose-500/20 text-rose-200 border-rose-400/40 hover:bg-rose-500/30",
        dotCls: "bg-rose-400",
        Icon: WifiOff,
        retryable: true,
        spinning: false,
      };
  }
}

/**
 * Sticky Apple-inspired Liquid Glass Smart Header synced with the bottom Dynamic Island.
 * Automatically compacts on downward scroll, expands on upward scroll, adapts across
 * mobile/tablet/laptop/desktop, and reuses existing auth/theme/notification handlers.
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

  // Post-mount clock & fullscreen feature detection (avoids SSR hydration mismatch)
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

  // Smooth scroll-direction detection with hysteresis so scrolling never flickers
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

  // Close quick-access expandable menu on Escape or outside pointer click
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
      ? "bg-rose-400"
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
            ? "liquid-glass-header-compact rounded-2xl px-3 py-1.5 sm:px-4"
            : "rounded-2xl sm:rounded-3xl px-3.5 py-2.5 sm:px-5 sm:py-3"
        } text-slate-100`}
      >
        {/* Subtle liquid glass specular highlight contained inside header shape */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
        >
          <div className="liquid-glass-sheen absolute inset-y-0 -left-1/2 w-[200%]" />
        </div>

        <div className="relative flex items-center justify-between gap-2 min-w-0">
          {/* Left: Sidebar Toggle + Brand Mark + Compact App Name + Business Date/TZ */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            {onToggleSidebar ? (
              <button
                type="button"
                data-testid="sidebar-toggle-btn"
                onClick={onToggleSidebar}
                aria-label={sidebarOpen ? "Close sidebar menu" : "Open sidebar menu"}
                title={sidebarOpen ? "Close sidebar menu" : "Open sidebar menu"}
                className="inline-flex min-h-[38px] min-w-[38px] sm:min-h-[40px] sm:min-w-[40px] shrink-0 items-center justify-center rounded-xl border border-white/15 bg-slate-900/50 text-teal-300 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400"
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
              className="group flex items-center gap-2.5 min-w-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400"
            >
              <span className="flex h-9 w-9 sm:h-10 sm:w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-teal-500/30 via-emerald-500/20 to-slate-900/80 border border-teal-400/35 shadow-inner">
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  className="h-5 w-5 text-teal-300"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.9"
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
                <span className="block truncate text-xs sm:text-sm font-bold tracking-tight text-white">
                  Settlement Portal
                </span>
                <span
                  className={`block truncate text-[10px] font-medium text-teal-300/90 transition-all duration-200 ${
                    compact ? "h-0 opacity-0 overflow-hidden" : "opacity-100"
                  }`}
                >
                  Multi-Currency Ops · {user.role.toUpperCase()}
                </span>
              </span>
            </Link>

            {/* Business Date & Timezone Pill (visible md+; also inside Quick Menu on mobile) */}
            <div
              data-testid="smart-header-clock"
              className="hidden md:inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-slate-900/45 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 tabular-nums shrink-0"
              title={`Business Timezone: ${businessTimezone}`}
            >
              <CalendarClock className="h-3.5 w-3.5 text-teal-300 shrink-0" />
              <span>{clock ? `${clock.dateLabel} · ${clock.timeLabel}` : "--:--"}</span>
              <span className="text-teal-300/90 font-semibold">{businessTimezone}</span>
            </div>
          </div>

          {/* Right: Live Connection, Notifications, Theme Switcher, Fullscreen, Avatar & Quick Menu */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Connection Indicator */}
            {conn.retryable ? (
              <button
                type="button"
                data-testid="smart-header-connection"
                onClick={onRetryConnection}
                title="Retry server connection"
                className={`inline-flex min-h-[36px] sm:min-h-[40px] items-center gap-1.5 rounded-xl border px-2 sm:px-2.5 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 ${conn.chipCls}`}
              >
                <span className={`h-2 w-2 rounded-full ${conn.dotCls}`} />
                <ConnIcon className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden sm:inline">{conn.label}</span>
              </button>
            ) : (
              <div
                data-testid="smart-header-connection"
                title={`Connection status: ${conn.label}`}
                className={`inline-flex min-h-[36px] sm:min-h-[40px] items-center gap-1.5 rounded-xl border px-2 sm:px-2.5 text-[11px] font-semibold ${conn.chipCls}`}
              >
                <span className={`h-2 w-2 rounded-full ${conn.dotCls}`} />
                <ConnIcon className={`h-3.5 w-3.5 shrink-0 ${conn.spinning ? "animate-spin" : ""}`} />
                <span className="hidden sm:inline">{conn.label}</span>
              </div>
            )}

            {/* Notification Bell with Unread Count */}
            <button
              type="button"
              data-testid="smart-header-bell"
              onClick={onOpenNotifications}
              aria-label="Open notification center"
              title="Notifications & Reminders"
              className="relative inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-white/15 bg-slate-900/50 text-slate-100 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400"
            >
              <Bell className="h-4 w-4 text-teal-300" />
              {unreadCount > 0 ? (
                <span
                  data-testid="smart-header-unread"
                  className="absolute -top-1 -right-1 inline-flex min-w-[18px] h-[18px] items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white shadow-sm"
                >
                  {unreadCount > 99 ? "99+" : unreadCount}
                </span>
              ) : null}
            </button>

            {/* Light / Dark / System 3-Way Switcher (desktop/laptop inline; mobile/tablet inside Quick Menu) */}
            <div
              role="group"
              aria-label="Header theme switcher"
              className="hidden xl:inline-flex items-center rounded-xl border border-white/15 bg-slate-900/50 p-0.5"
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
                    className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 ${
                      active
                        ? "bg-teal-500/30 text-teal-200 shadow-inner"
                        : "text-slate-300 hover:text-white hover:bg-white/10"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </button>
                );
              })}
            </div>

            {/* Fullscreen Toggle (when supported) */}
            {fullscreenSupported ? (
              <button
                type="button"
                data-testid="smart-header-fullscreen"
                onClick={() => void toggleFullscreen()}
                aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
                title={isFullscreen ? "Exit Fullscreen" : "Toggle Fullscreen"}
                className="hidden md:inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-white/15 bg-slate-900/50 text-slate-200 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400"
              >
                {isFullscreen ? (
                  <Minimize2 className="h-4 w-4 text-teal-300" />
                ) : (
                  <Maximize2 className="h-4 w-4" />
                )}
              </button>
            ) : null}

            {/* User Profile Avatar Chip (opens existing Profile & Sessions dialog) */}
            <button
              type="button"
              data-testid="smart-header-avatar"
              onClick={() => onOpenDialog("profile", "overview")}
              aria-label={`Open profile for ${user.fullName}`}
              className="hidden sm:inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-white/15 bg-slate-900/55 pl-1.5 pr-2.5 text-left hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400"
            >
              <span className="relative inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-teal-500 to-emerald-600 text-[11px] font-bold text-white">
                {initials}
                <span
                  aria-label="Account online indicator"
                  className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[#0B1324] ${avatarPresenceColor}`}
                />
              </span>
              <span className="hidden lg:block max-w-[130px] min-w-0 leading-tight">
                <span className="block truncate text-xs font-semibold text-white">
                  {user.fullName}
                </span>
                <span className="block truncate text-[10px] font-semibold uppercase tracking-wide text-teal-300">
                  {user.isMainAdmin ? "Main Admin" : user.role}
                </span>
              </span>
            </button>

            {/* Quick-Access Expandable Menu (Synchronized controls + Mobile secondary items) */}
            <div ref={menuContainerRef} className="relative">
              <button
                type="button"
                data-testid="smart-header-menu-btn"
                onClick={() => setMenuOpen((o) => !o)}
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                aria-label="Quick-access menu"
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/15 bg-slate-900/60 px-2.5 text-xs font-semibold text-slate-100 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400"
              >
                <span className="relative inline-flex sm:hidden h-6 w-6 items-center justify-center rounded-md bg-gradient-to-br from-teal-500 to-emerald-600 text-[10px] font-bold text-white">
                  {initials}
                  <span
                    className={`absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full ring-1 ring-[#0B1324] ${avatarPresenceColor}`}
                  />
                </span>
                <span className="hidden sm:inline">Quick Menu</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform duration-200 ${
                    menuOpen ? "rotate-180 text-teal-300" : "text-slate-300"
                  }`}
                />
              </button>

              {menuOpen ? (
                <div
                  role="menu"
                  aria-label="Smart Header Quick Access"
                  data-testid="smart-header-menu"
                  className="liquid-glass-panel island-panel-animate glass-scrollbar absolute right-0 top-full mt-2 w-[min(calc(100vw-24px),300px)] max-h-[min(75dvh,540px)] overflow-y-auto overscroll-contain rounded-2xl p-2.5 text-slate-100 z-50 space-y-2"
                >
                  {/* Compact Account & Business Time summary */}
                  <div className="rounded-xl bg-white/5 px-3 py-2 border border-white/10 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-bold text-white">
                        {user.fullName}
                      </span>
                      <span className="rounded bg-teal-500/20 border border-teal-400/30 px-1.5 py-0.5 text-[10px] font-bold uppercase text-teal-200 shrink-0">
                        {user.isMainAdmin ? "Main Admin" : user.role}
                      </span>
                    </div>
                    <p className="truncate text-[11px] text-slate-300">{user.email}</p>
                    <p className="flex items-center gap-1.5 text-[10px] font-medium text-teal-300 tabular-nums pt-0.5">
                      <CalendarClock className="h-3 w-3 shrink-0" />
                      <span>
                        {clock ? `${clock.dateLabel} · ${clock.timeLabel}` : "--:--"} ·{" "}
                        {businessTimezone}
                      </span>
                    </p>
                  </div>

                  {/* Theme Switcher inside Menu (accessible across all screen sizes) */}
                  <div className="rounded-xl bg-white/5 p-2 border border-white/10 space-y-1.5">
                    <p className="px-1 text-[10px] font-bold uppercase tracking-wider text-slate-300">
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
                                ? "bg-teal-500/30 text-teal-200 border border-teal-400/40"
                                : "text-slate-200 hover:bg-white/10"
                            }`}
                          >
                            <Icon className="h-3.5 w-3.5" />
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Reused Dialog & Route Shortcuts */}
                  <div className="space-y-1">
                    {fullscreenSupported ? (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuOpen(false);
                          void toggleFullscreen();
                        }}
                        className="flex w-full min-h-[44px] items-center justify-between gap-2 rounded-xl px-3 text-xs font-medium text-slate-100 hover:bg-white/10"
                      >
                        <span className="flex items-center gap-2">
                          {isFullscreen ? (
                            <Minimize2 className="h-4 w-4 text-teal-300" />
                          ) : (
                            <Maximize2 className="h-4 w-4 text-teal-300" />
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
                      className="flex w-full min-h-[44px] items-center justify-between gap-2 rounded-xl px-3 text-xs font-medium text-slate-100 hover:bg-white/10"
                    >
                      <span className="flex items-center gap-2">
                        <Bell className="h-4 w-4 text-teal-300" />
                        Notification Center
                      </span>
                      {unreadCount > 0 ? (
                        <span className="rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-bold text-white">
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
                      className="flex w-full min-h-[44px] items-center gap-2 rounded-xl px-3 text-xs font-medium text-slate-100 hover:bg-white/10"
                    >
                      <UserIcon className="h-4 w-4 text-teal-300" />
                      My Profile &amp; Active Sessions
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenTwoFactorModal();
                      }}
                      className="flex w-full min-h-[44px] items-center gap-2 rounded-xl px-3 text-xs font-medium text-slate-100 hover:bg-white/10"
                    >
                      <ShieldCheck className="h-4 w-4 text-teal-300" />
                      Google Authenticator (2FA)
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenDialog("password");
                      }}
                      className="flex w-full min-h-[44px] items-center gap-2 rounded-xl px-3 text-xs font-medium text-slate-100 hover:bg-white/10"
                    >
                      <KeyRound className="h-4 w-4 text-teal-300" />
                      Change Password
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenDialog("nav_appearance");
                      }}
                      className="flex w-full min-h-[44px] items-center gap-2 rounded-xl px-3 text-xs font-medium text-slate-100 hover:bg-white/10"
                    >
                      <Compass className="h-4 w-4 text-teal-300" />
                      Navigation Dock Settings
                    </button>

                    {user.role === "admin" ? (
                      <div className="border-t border-white/10 pt-1 space-y-1">
                        <Link
                          href="/admin/staff"
                          role="menuitem"
                          onClick={() => setMenuOpen(false)}
                          className="flex w-full min-h-[44px] items-center gap-2 rounded-xl px-3 text-xs font-medium text-slate-100 hover:bg-white/10"
                        >
                          <Users className="h-4 w-4 text-teal-300" />
                          Staff Management
                        </Link>
                        <Link
                          href="/admin/audit"
                          role="menuitem"
                          onClick={() => setMenuOpen(false)}
                          className="flex w-full min-h-[44px] items-center gap-2 rounded-xl px-3 text-xs font-medium text-slate-100 hover:bg-white/10"
                        >
                          <ClipboardList className="h-4 w-4 text-teal-300" />
                          Audit Log
                        </Link>
                        <Link
                          href="/admin/settings"
                          role="menuitem"
                          onClick={() => setMenuOpen(false)}
                          className="flex w-full min-h-[44px] items-center gap-2 rounded-xl px-3 text-xs font-medium text-slate-100 hover:bg-white/10"
                        >
                          <Settings className="h-4 w-4 text-teal-300" />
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
                        className="flex w-full min-h-[44px] items-center gap-2 rounded-xl px-3 text-xs font-semibold text-rose-200 hover:bg-rose-500/20"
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
