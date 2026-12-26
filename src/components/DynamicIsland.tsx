"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Activity,
  ArrowRightLeft,
  Bell,
  ChevronRight,
  Compass,
  FilePlus2,
  FileSpreadsheet,
  GripVertical,
  History,
  KeyRound,
  Landmark,
  Layers,
  LayoutDashboard,
  Link2,
  Lock,
  LogOut,
  Palette,
  RefreshCw,
  RotateCcw,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  TrendingUp,
  Unlock,
  Upload,
  User as UserIcon,
  Users,
  Wallet,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import type { SessionUser } from "@/lib/types";
import { DEFAULT_TIER_PANELS, normalizeAllowedPanels } from "@/lib/domain/permissions";
import type { RealtimeStatus } from "@/lib/client/use-realtime";
import type { useIslandPosition } from "@/lib/client/use-island-position";
import type {
  ProfileModalTab,
  UserDialogKind,
} from "@/components/auth/UserSecurityDialogs";

type IslandMenuId =
  | "dashboard"
  | "bank"
  | "data-entry"
  | "profit"
  | "chargeback"
  | "user";

interface SubmenuAction {
  id: string;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  href?: string;
  badge?: string;
  tone?: "default" | "danger";
  onTrigger?: () => void;
}

interface PrimaryNavGroup {
  id: IslandMenuId;
  label: string;
  tooltip: string;
  href?: string;
  icon: React.ComponentType<{ className?: string }>;
  matchPaths: string[];
  items: SubmenuAction[];
}

export interface DynamicIslandProps {
  user: SessionUser;
  currentPath: string;
  realtimeStatus: RealtimeStatus;
  unreadCount: number;
  islandRef: React.RefObject<HTMLDivElement | null>;
  positionApi: ReturnType<typeof useIslandPosition>;
  onOpenDialog: (dialog: UserDialogKind, profileTab?: ProfileModalTab) => void;
  onOpenTwoFactorModal: () => void;
  onOpenNotifications: () => void;
}

function triggerSubtleHaptic() {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(10);
    }
  } catch {
    // Ignore unsupported or restricted vibration environments
  }
}

export function dispatchPortalDeepLink(href: string) {
  if (typeof window === "undefined") return;
  try {
    const parsed = new URL(href, window.location.origin);
    window.dispatchEvent(
      new CustomEvent("portal:deep-link", {
        detail: {
          pathname: parsed.pathname,
          search: parsed.search,
          hash: parsed.hash,
        },
      })
    );
  } catch {
    // Ignore malformed href
  }
}

/**
 * Floating Apple-inspired Liquid Glass Dynamic Island Navigation System.
 * Anchored bottom-center on mobile (<768px) and draggable with edge snapping
 * + horizontal/vertical orientation controls on tablet and desktop.
 */
export function DynamicIsland({
  user,
  currentPath,
  realtimeStatus,
  unreadCount,
  islandRef,
  positionApi,
  onOpenDialog,
  onOpenTwoFactorModal,
  onOpenNotifications,
}: DynamicIslandProps) {
  const router = useRouter();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRefs = useRef<Partial<Record<IslandMenuId, HTMLButtonElement | null>>>({});
  const submenuRef = useRef<HTMLDivElement | null>(null);

  const [openMenu, setOpenMenu] = useState<IslandMenuId | null>(null);
  const lastOpenedMenuRef = useRef<IslandMenuId | null>(null);

  const navigateTo = useCallback(
    (_actionId: string, href: string) => {
      triggerSubtleHaptic();
      setOpenMenu(null);
      router.push(href);
      dispatchPortalDeepLink(href);
    },
    [router]
  );

  const navGroups: PrimaryNavGroup[] = useMemo(() => {
    const userGroup: PrimaryNavGroup = {
      id: "user",
      label: "User",
      tooltip: "Profile, Security, Sessions & Preferences",
      icon: UserIcon,
      matchPaths: ["/admin/staff", "/admin/audit", "/admin/settings"],
      items: [
        {
          id: "user-profile",
          label: "My Profile",
          description: "Verified account details and role authority",
          icon: UserIcon,
          onTrigger: () => onOpenDialog("profile", "overview"),
        },
        ...(user.role === "admin"
          ? [
              {
                id: "user-management",
                label: "User Management",
                description: "Invite staff, revoke access & manage profiles",
                icon: Users,
                href: "/admin/staff",
              },
              {
                id: "user-roles",
                label: "Roles & Permissions",
                description: "Admin/Staff roles & 2FA enforcement policy",
                icon: ShieldCheck,
                href: "/admin/staff#governance-roles",
              },
            ]
          : []),
        {
          id: "user-totp",
          label: "Google Authenticator (TOTP)",
          description: "Enroll, verify, or disable TOTP 2FA codes",
          icon: ShieldCheck,
          onTrigger: () => onOpenTwoFactorModal(),
        },
        {
          id: "user-google-oauth",
          label: "Google Account Sign-In / Linking",
          description: "Check Google OAuth provider configuration",
          icon: Link2,
          onTrigger: () => onOpenDialog("profile", "overview"),
        },
        {
          id: "user-password",
          label: "Change Password",
          description: "Update password with current password check",
          icon: KeyRound,
          onTrigger: () => onOpenDialog("password"),
        },
        ...(user.role === "admin"
          ? [
              {
                id: "user-audit",
                label: "Audit Logs",
                description: "Append-only ledger & security event trail",
                icon: History,
                href: "/admin/audit",
              },
            ]
          : []),
        {
          id: "user-sessions",
          label: "Active Sessions",
          description: "Inspect & revoke active signed-in devices",
          icon: Smartphone,
          onTrigger: () => onOpenDialog("profile", "sessions"),
        },
        {
          id: "user-login-history",
          label: "Login History",
          description: "Recent sign-in, MFA & logout audit events",
          icon: Activity,
          onTrigger: () => onOpenDialog("profile", "history"),
        },
        {
          id: "user-notifications",
          label: "Notifications",
          description: "Live settlement, FX, & dispute deadline alerts",
          icon: Bell,
          badge: unreadCount > 0 ? String(unreadCount) : undefined,
          onTrigger: () => onOpenNotifications(),
        },
        {
          id: "user-appearance",
          label: "Appearance Settings",
          description: "Light, dark, or system theme & motion mode",
          icon: Palette,
          onTrigger: () => onOpenDialog("nav_appearance"),
        },
        {
          id: "user-nav-pos",
          label: "Navigation Position Settings",
          description: "Dock orientation, edge snap, lock & reset",
          icon: Compass,
          onTrigger: () => onOpenDialog("nav_appearance"),
        },
        ...(user.role === "admin"
          ? [
              {
                id: "user-system-settings",
                label: "System Settings & Backups",
                description: "Exports, policies & Main Admin controls",
                icon: Layers,
                href: "/admin/settings",
              },
            ]
          : []),
        {
          id: "user-signout",
          label: "Sign Out",
          description: "Revoke active session with confirmation",
          icon: LogOut,
          tone: "danger",
          onTrigger: () => onOpenDialog("signout"),
        },
      ],
    };

    const bankGroup: PrimaryNavGroup = {
      id: "bank",
      label: "Bank",
      tooltip: "Accounts, Transfers, Reconciliation & Currency Balances",
      href: "/bank",
      icon: Landmark,
      matchPaths: ["/bank"],
      items: [
        {
          id: "bank-accounts",
          label: "Bank Accounts",
          description: "Manage settlement banks, wallets & thresholds",
          icon: Landmark,
          href: "/bank?tab=accounts",
        },
        {
          id: "bank-transfers",
          label: "Transactions",
          description: "Internal transfers & fiat-to-USDT conversions",
          icon: ArrowRightLeft,
          href: "/bank?tab=transfers",
        },
        {
          id: "bank-reconciliation",
          label: "Reconciliation",
          description: "Bank statement matching & FX rate manager",
          icon: Scale,
          href: "/bank?tab=accounts#bank-reconciliation",
        },
        {
          id: "bank-balances",
          label: "Currency Balances",
          description: "Live local & USDT account balance overview",
          icon: Wallet,
          href: "/bank?tab=accounts#currency-balances",
        },
      ],
    };

    const dataEntryGroup: PrimaryNavGroup = {
      id: "data-entry",
      label: "Data Entry",
      tooltip: "Quick Entry, Bulk Import & Entry History",
      href: "/data-entry",
      icon: FilePlus2,
      matchPaths: ["/data-entry"],
      items: [
        {
          id: "entry-new",
          label: "New Transaction",
          description: "Fast settlement posting with live fee preview",
          icon: FilePlus2,
          href: "/data-entry#quick-entry-form",
        },
        {
          id: "entry-bulk",
          label: "Bulk Import",
          description: "Auto-reconcile & bulk statement import",
          icon: Upload,
          href: "/data-entry?action=reconcile",
        },
        {
          id: "entry-history",
          label: "Entry History",
          description: "Search UTRs, clear pending & tag ledger",
          icon: History,
          href: "/data-entry#ledger-feed",
        },
      ],
    };

    const allowed =
      user.isMainAdmin || user.isSuperAdmin
        ? DEFAULT_TIER_PANELS.super_admin
        : normalizeAllowedPanels(
            user.accountTier ?? (user.role === "admin" ? "admin" : "staff"),
            user.allowedPanels
          );

    const chargebackGroup: PrimaryNavGroup = {
      id: "chargeback",
      label: "Chargeback",
      tooltip: "Disputes, Customer Refunds & Deadlines",
      href: "/chargeback",
      icon: ShieldAlert,
      matchPaths: ["/chargeback"],
      items: [
        {
          id: "cb-disputes",
          label: "Chargebacks & Refunds",
          description: "Log disputes & inspect open deadlines",
          icon: ShieldAlert,
          href: "/chargeback",
        },
      ],
    };

    if (user.role === "staff") {
      const staffGroups: PrimaryNavGroup[] = [];
      if (allowed.includes("bank")) staffGroups.push(bankGroup);
      if (allowed.includes("data_entry")) staffGroups.push(dataEntryGroup);
      if (allowed.includes("chargeback")) staffGroups.push(chargebackGroup);
      staffGroups.push(userGroup);
      return staffGroups;
    }

    const adminGroups: PrimaryNavGroup[] = [];
    if (allowed.includes("dashboard")) {
      adminGroups.push({
        id: "dashboard",
        label: "Dashboard",
        tooltip: "Settlements, Payouts & Live Balances",
        href: "/dashboard",
        icon: LayoutDashboard,
        matchPaths: ["/dashboard"],
        items: [
          {
            id: "dash-overview",
            label: "Settlement Overview",
            description: "Gross volume, FX rates & net profit KPIs",
            icon: LayoutDashboard,
            href: "/dashboard#settlement-tables",
          },
          {
            id: "dash-payout",
            label: "Record Payout",
            description: "Log single merchant or trader settlement payout",
            icon: Wallet,
            href: "/dashboard?action=payout",
          },
          {
            id: "dash-bulk",
            label: "Bulk Settlement",
            description: "Settle multiple pending merchant/trader balances",
            icon: Layers,
            href: "/dashboard?action=bulk",
          },
          {
            id: "dash-balances",
            label: "Live Outstanding Balances",
            description: "Party receivables, payables & low-balance alerts",
            icon: Activity,
            href: "/dashboard#settlement-tables",
          },
        ],
      });
    }
    if (allowed.includes("bank")) adminGroups.push(bankGroup);
    if (allowed.includes("data_entry")) adminGroups.push(dataEntryGroup);
    if (allowed.includes("profit")) {
      adminGroups.push({
        id: "profit",
        label: "Profit",
        tooltip: "Net Profit, Analytics, Chargebacks & Exports",
        href: "/profit",
        icon: TrendingUp,
        matchPaths: ["/profit", ...(allowed.includes("chargeback") ? ["/chargeback"] : [])],
        items: [
          {
            id: "profit-net",
            label: "Net Profit",
            description: "Cleared transaction profit in local & USDT",
            icon: TrendingUp,
            href: "/profit?group=transactions#analytics-table",
          },
          {
            id: "profit-analytics",
            label: "Profit Analytics",
            description: "Daily, monthly, currency, merchant & trader views",
            icon: Activity,
            href: "/profit?group=daily#analytics-table",
          },
          ...(allowed.includes("chargeback")
            ? [
                {
                  id: "profit-chargebacks",
                  label: "Chargebacks",
                  description: "Disputes, refunds, risk ratios & reversals",
                  icon: ShieldAlert,
                  href: "/chargeback",
                },
              ]
            : []),
          {
            id: "profit-reports",
            label: "Financial Reports",
            description: "CSV, XLSX exports & scheduled reports",
            icon: FileSpreadsheet,
            href: "/profit#scheduled-reports",
          },
        ],
      });
    } else if (allowed.includes("chargeback")) {
      adminGroups.push(chargebackGroup);
    }
    adminGroups.push(userGroup);
    return adminGroups;
  }, [
    user.role,
    user.isMainAdmin,
    user.isSuperAdmin,
    user.accountTier,
    user.allowedPanels,
    unreadCount,
    onOpenDialog,
    onOpenTwoFactorModal,
    onOpenNotifications,
  ]);

  const activeGroup = useMemo(
    () => navGroups.find((g) => g.id === openMenu) ?? null,
    [navGroups, openMenu]
  );

  // Prefetch submenu routes on expand so tab clicks open without delay
  useEffect(() => {
    if (!activeGroup) return;
    const seen = new Set<string>();
    const paths: string[] = [];
    if (activeGroup.href) {
      const base = activeGroup.href.split("#")[0];
      if (base && !seen.has(base)) {
        seen.add(base);
        paths.push(base);
      }
    }
    for (const item of activeGroup.items) {
      if (!item.href) continue;
      const base = item.href.split("#")[0];
      if (base && !seen.has(base)) {
        seen.add(base);
        paths.push(base);
      }
    }
    for (const p of paths) {
      router.prefetch(p);
    }
  }, [activeGroup, router]);

  // Close on Escape and return focus cleanly to the button that opened the submenu
  useEffect(() => {
    if (!openMenu) return;
    lastOpenedMenuRef.current = openMenu;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        const prev = lastOpenedMenuRef.current;
        setOpenMenu(null);
        if (prev) {
          requestAnimationFrame(() => triggerRefs.current[prev]?.focus());
        }
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && containerRef.current && !containerRef.current.contains(target)) {
        setOpenMenu(null);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);

    // Move focus into the first submenu item smoothly
    const raf = requestAnimationFrame(() => {
      const firstItem = submenuRef.current?.querySelector<HTMLButtonElement>(
        "[data-island-submenu-item='0']"
      );
      firstItem?.focus();
    });

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [openMenu]);

  // Collapse open submenu if screen collapses to keyboard-open mobile mode
  useEffect(() => {
    if (positionApi.keyboardOpen) {
      setOpenMenu(null);
    }
  }, [positionApi.keyboardOpen]);

  const handleToggleMenu = (group: PrimaryNavGroup) => {
    triggerSubtleHaptic();
    setOpenMenu((prev) => (prev === group.id ? null : group.id));
  };

  const handlePillKeyDown = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    index: number
  ) => {
    const isVert = !positionApi.isMobile && positionApi.orientation === "vertical";
    const nextKey = isVert ? "ArrowDown" : "ArrowRight";
    const prevKey = isVert ? "ArrowUp" : "ArrowLeft";

    if (e.key === nextKey) {
      e.preventDefault();
      const next = navGroups[(index + 1) % navGroups.length];
      if (next) triggerRefs.current[next.id]?.focus();
    } else if (e.key === prevKey) {
      e.preventDefault();
      const prev = navGroups[(index - 1 + navGroups.length) % navGroups.length];
      if (prev) triggerRefs.current[prev.id]?.focus();
    }
  };

  const handleSubmenuKeyDown = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
    total: number
  ) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      const nextBtn = submenuRef.current?.querySelector<HTMLButtonElement>(
        `[data-island-submenu-item='${(index + 1) % total}']`
      );
      nextBtn?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      const prevBtn = submenuRef.current?.querySelector<HTMLButtonElement>(
        `[data-island-submenu-item='${(index - 1 + total) % total}']`
      );
      prevBtn?.focus();
    }
  };

  const isVertical = !positionApi.isMobile && positionApi.orientation === "vertical";
  const effectivePlacement = positionApi.isMobile
    ? "above"
    : positionApi.submenuPlacement;

  // Hide gracefully when soft keyboard covers bottom viewport on mobile
  if (positionApi.isMobile && positionApi.keyboardOpen) {
    return null;
  }

  const positionStyle: React.CSSProperties = positionApi.isMobile
    ? {
        bottom: "calc(env(safe-area-inset-bottom, 0px) + 12px)",
        left: "50%",
        transform: "translateX(-50%)",
      }
    : positionApi.mounted && positionApi.hasCustomCoords
    ? {
        left: `${positionApi.coords.x}px`,
        top: `${positionApi.coords.y}px`,
      }
    : {
        bottom: "16px",
        left: "50%",
        transform: "translateX(-50%)",
      };

  const submenuPositionClass = (() => {
    if (positionApi.isMobile) {
      return "bottom-full mb-2.5 left-1/2 -translate-x-1/2 w-[min(calc(100vw-24px),360px)]";
    }
    switch (effectivePlacement) {
      case "below":
        return "top-full mt-2.5 left-1/2 -translate-x-1/2 w-[320px]";
      case "right":
        return "left-full ml-2.5 top-1/2 -translate-y-1/2 w-[310px]";
      case "left":
        return "right-full mr-2.5 top-1/2 -translate-y-1/2 w-[310px]";
      case "above":
      default:
        return "bottom-full mb-2.5 left-1/2 -translate-x-1/2 w-[320px]";
    }
  })();

  const statusBadge =
    realtimeStatus === "live"
      ? { dot: "bg-emerald-400", label: "Live", Icon: Wifi }
      : realtimeStatus === "offline"
      ? { dot: "bg-rose-400", label: "Offline", Icon: WifiOff }
      : realtimeStatus === "unavailable"
      ? { dot: "bg-rose-500", label: "Unavailable", Icon: WifiOff }
      : { dot: "bg-amber-400 animate-pulse", label: "Sync", Icon: RefreshCw };

  return (
    <div
      ref={containerRef}
      style={positionStyle}
      data-testid="dynamic-island-wrapper"
      data-mobile={positionApi.isMobile ? "true" : "false"}
      data-orientation={isVertical ? "vertical" : "horizontal"}
      data-locked={positionApi.locked ? "true" : "false"}
      className={`fixed z-40 select-none ${
        positionApi.isDragging ? "cursor-grabbing" : ""
      }`}
    >
      {/* Expanded Submenu Liquid Glass Panel */}
      {activeGroup ? (
        <div
          ref={submenuRef}
          role="menu"
          aria-label={`${activeGroup.label} menu`}
          data-testid="island-submenu"
          className={`absolute ${submenuPositionClass} liquid-glass-panel island-panel-animate rounded-2xl p-2 text-slate-100 z-50 max-h-[64vh] overflow-y-auto`}
        >
          <div className="flex items-center justify-between gap-2 px-2.5 py-2 border-b border-white/10 mb-1.5">
            <div className="flex items-center gap-2 min-w-0">
              <activeGroup.icon className="h-4 w-4 text-cyan-400 shrink-0" />
              <span className="truncate text-xs font-bold tracking-wide text-white">
                {activeGroup.label}
              </span>
            </div>
            <div className="flex items-center gap-1">
              {activeGroup.href ? (
                <button
                  type="button"
                  onClick={() => navigateTo(`open-${activeGroup.id}`, activeGroup.href!)}
                  className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-indigo-500/25 border border-indigo-400/35 px-2.5 text-[11px] font-semibold text-indigo-100 hover:bg-indigo-500/35"
                >
                  Open
                  <ChevronRight className="h-3 w-3" />
                </button>
              ) : null}
              <button
                type="button"
                aria-label={`Close ${activeGroup.label} menu`}
                onClick={() => setOpenMenu(null)}
                className="inline-flex min-h-[32px] min-w-[32px] items-center justify-center rounded-lg text-slate-300 hover:bg-white/10"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="space-y-1">
            {activeGroup.items.map((item, idx) => {
              const Icon = item.icon;
              const isDanger = item.tone === "danger";
              return (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  data-island-submenu-item={idx}
                  onKeyDown={(e) => handleSubmenuKeyDown(e, idx, activeGroup.items.length)}
                  onClick={() => {
                    if (item.href) {
                      navigateTo(item.id, item.href);
                    } else if (item.onTrigger) {
                      triggerSubtleHaptic();
                      setOpenMenu(null);
                      item.onTrigger();
                    }
                  }}
                  className={`flex w-full min-h-[44px] items-center justify-between gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6366F1] ${
                    isDanger
                      ? "text-red-200 hover:bg-red-500/20"
                      : "text-zinc-100 hover:bg-white/10"
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                        isDanger
                          ? "bg-red-500/20 text-red-300"
                          : "bg-indigo-500/18 text-cyan-300"
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold">{item.label}</p>
                      <p className="truncate text-[10px] text-slate-300/85">
                        {item.description}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {item.badge ? (
                      <span className="rounded-full bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                        {item.badge}
                      </span>
                    ) : null}
                    <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Main Liquid Glass Pill */}
      <nav
        ref={islandRef}
        aria-label="Dynamic Island Navigation"
        data-testid="dynamic-island"
        className={`liquid-glass-island rounded-[28px] p-1.5 text-slate-100 ${
          positionApi.isMobile
            ? "flex items-center w-[min(calc(100vw-24px),430px)]"
            : isVertical
            ? "flex flex-col items-stretch gap-1"
            : "flex items-center gap-1"
        }`}
      >
        {/* Drag Handle & Position Controls (Tablet & Desktop Only) */}
        {!positionApi.isMobile ? (
          <div
            className={`flex items-center ${
              isVertical
                ? "justify-center border-b border-white/10 pb-1 mb-0.5"
                : "border-r border-white/10 pr-1 mr-0.5"
            }`}
          >
            <button
              type="button"
              data-testid="island-drag-handle"
              aria-label={
                positionApi.locked
                  ? "Dynamic Island position locked"
                  : "Drag Dynamic Island"
              }
              title={
                positionApi.locked
                  ? "Position locked (unlock in Position Settings)"
                  : "Drag to reposition Dynamic Island"
              }
              onPointerDown={positionApi.onDragStart}
              onPointerMove={positionApi.onDragMove}
              onPointerUp={positionApi.onDragEnd}
              onPointerCancel={positionApi.onDragEnd}
              className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-2xl touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 ${
                positionApi.locked
                  ? "cursor-not-allowed text-amber-300/80"
                  : "cursor-grab active:cursor-grabbing text-slate-300 hover:bg-white/10 hover:text-white"
              }`}
            >
              {positionApi.locked ? (
                <Lock className="h-4 w-4" />
              ) : (
                <GripVertical className="h-4 w-4" />
              )}
            </button>
          </div>
        ) : null}

        {/* Primary Navigation Groups */}
        <div
          className={`flex ${
            positionApi.isMobile
              ? "flex-1 items-center justify-between gap-0.5"
              : isVertical
              ? "flex-col items-center gap-1"
              : "items-center gap-1"
          }`}
        >
          {navGroups.map((group, idx) => {
            const Icon = group.icon;
            const routeMatched = group.matchPaths.some(
              (p) => currentPath === p || currentPath.startsWith(`${p}/`)
            );
            const isExpanded = openMenu === group.id;
            const isActive = isExpanded || routeMatched;

            return (
              <div key={group.id} className={`relative group ${positionApi.isMobile ? "flex-1 min-w-0" : ""}`}>
                <button
                  ref={(el) => {
                    triggerRefs.current[group.id] = el;
                  }}
                  type="button"
                  disabled={!positionApi.mounted}
                  data-testid={`island-tab-${group.id}`}
                  aria-label={group.label}
                  aria-expanded={isExpanded}
                  aria-haspopup="menu"
                  aria-current={routeMatched ? "page" : undefined}
                  onKeyDown={(e) => handlePillKeyDown(e, idx)}
                  onClick={() => handleToggleMenu(group)}
                  className={`relative flex min-h-[44px] w-full items-center justify-center transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6366F1] ${
                    positionApi.isMobile
                      ? "flex-col gap-0.5 rounded-2xl px-1 py-1 min-w-[44px]"
                      : isVertical
                      ? "min-w-[44px] rounded-2xl p-2"
                      : "gap-1.5 rounded-2xl px-3 py-1.5 min-w-[44px]"
                  } ${
                    isActive
                      ? "bg-gradient-to-r from-[#6366F1]/35 to-[#06B6D4]/25 text-white shadow-[inset_0_0_0_1px_rgba(99,102,241,0.55)]"
                      : "text-zinc-300/85 hover:bg-white/10 hover:text-white"
                  }`}
                >
                  <span className="relative inline-flex items-center justify-center">
                    <Icon className="h-4 w-4 shrink-0" />
                    {group.id === "user" && unreadCount > 0 ? (
                      <span
                        data-testid="island-unread-badge"
                        className="absolute -top-1.5 -right-2 inline-flex min-w-[16px] h-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[9px] font-bold text-white"
                      >
                        {unreadCount > 99 ? "99+" : unreadCount}
                      </span>
                    ) : null}
                    {group.id === "user" && unreadCount === 0 ? (
                      <span
                        title={`Connection: ${statusBadge.label}`}
                        className={`lg:hidden absolute -bottom-0.5 -right-1 h-2 w-2 rounded-full ${statusBadge.dot}`}
                      />
                    ) : null}
                  </span>

                  {!isVertical ? (
                    <span
                      className={
                        positionApi.isMobile
                          ? "truncate max-w-full text-[10px] font-semibold leading-tight"
                          : "whitespace-nowrap text-xs font-semibold"
                      }
                    >
                      {group.label}
                    </span>
                  ) : null}
                </button>

                {/* Desktop Hover / Focus Tooltip when closed */}
                {!positionApi.isMobile && !openMenu ? (
                  <span
                    role="tooltip"
                    className={`pointer-events-none opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-150 absolute whitespace-nowrap rounded-lg bg-slate-950/95 border border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-100 shadow-lg z-50 ${
                      isVertical
                        ? "left-full ml-2 top-1/2 -translate-y-1/2"
                        : "bottom-full mb-2 left-1/2 -translate-x-1/2"
                    }`}
                  >
                    {group.label} — {group.tooltip}
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>

        {/* Desktop / Tablet Status + Quick Lock / Reset Controls */}
        {!positionApi.isMobile ? (
          <div
            className={`flex items-center gap-1 ${
              isVertical
                ? "flex-col border-t border-white/10 pt-1 mt-0.5"
                : "border-l border-white/10 pl-1.5 ml-0.5"
            }`}
          >
            <div
              title={`Realtime connection: ${statusBadge.label}`}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-2xl bg-slate-900/60 px-2.5 text-[11px] font-medium text-slate-200"
            >
              <span className={`h-2 w-2 rounded-full ${statusBadge.dot}`} />
              <statusBadge.Icon className="h-3.5 w-3.5 text-cyan-400" />
              {!isVertical ? <span>{statusBadge.label}</span> : null}
            </div>

            <button
              type="button"
              onClick={() => positionApi.toggleLocked()}
              aria-label={positionApi.locked ? "Unlock island position" : "Lock island position"}
              title={positionApi.locked ? "Unlock position" : "Lock position"}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-2xl text-slate-300 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400"
            >
              {positionApi.locked ? (
                <Lock className="h-3.5 w-3.5 text-amber-300" />
              ) : (
                <Unlock className="h-3.5 w-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={() => positionApi.resetPosition()}
              aria-label="Reset island position"
              title="Reset to bottom center"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-2xl text-slate-300 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : null}
      </nav>
    </div>
  );
}
