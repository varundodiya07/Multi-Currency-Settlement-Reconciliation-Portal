"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Compass,
  History,
  KeyRound,
  Link2,
  Lock,
  LogOut,
  Monitor,
  Moon,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Sun,
  Trash2,
  Unlock,
  User as UserIcon,
  X,
} from "lucide-react";
import type { SessionUser } from "@/lib/types";
import type { IslandSnapEdge } from "@/lib/client/island-position";
import type { useIslandPosition } from "@/lib/client/use-island-position";
import { getSupabaseBrowserClient } from "@/lib/client/supabase-browser";
import {
  UserDetailsHierarchyPanel,
  type UserHierarchyDetailsPayload,
} from "@/components/auth/UserDetailsHierarchyPanel";

export type UserDialogKind =
  | "profile"
  | "password"
  | "nav_appearance"
  | "signout"
  | null;

export type ThemePreference = "light" | "dark" | "system";
export type ProfileModalTab = "overview" | "sessions" | "history";

interface SessionsApiResponse {
  profile?: {
    id: string;
    email: string;
    personal_email: string | null;
    full_name: string;
    role: string;
    is_main_admin: boolean;
    staff_code: string | null;
    phone_number: string | null;
    address: string | null;
    govt_id_masked: string | null;
    birth_date: string | null;
    created_at: string;
  } | null;
  hierarchy?: {
    account_tier: UserHierarchyDetailsPayload["profile"]["account_tier"];
    account_tier_label: string;
    permissions: UserHierarchyDetailsPayload["profile"]["permissions"];
    activated_at: string | null;
    updated_at: string;
    createdBy: UserHierarchyDetailsPayload["createdBy"];
    lastModifiedBy: UserHierarchyDetailsPayload["lastModifiedBy"];
    latestInvitation: UserHierarchyDetailsPayload["latestInvitation"];
    lastLogin: UserHierarchyDetailsPayload["lastLogin"];
    creationAncestors: UserHierarchyDetailsPayload["creationAncestors"];
    createdDescendants: UserHierarchyDetailsPayload["createdDescendants"];
  } | null;
  activeSessions?: Array<{
    id: string;
    user_agent: string;
    ip_address: string;
    mfa_verified: boolean;
    remember_me: boolean;
    created_at: string;
    last_seen_at: string;
    is_current: boolean;
  }>;
  loginHistory?: Array<{
    id: string;
    action: string;
    new_value: Record<string, unknown> | null;
    created_at: string;
  }>;
  security?: {
    totpEnabled: boolean;
    totpEnforced: boolean;
    googleOAuthConfigured: boolean;
    googleLinked: boolean;
    runtimeMode: "local" | "supabase";
  };
  error?: string;
}

interface UserSecurityDialogsProps {
  dialog: UserDialogKind;
  initialProfileTab?: ProfileModalTab;
  onClose: () => void;
  user: SessionUser;
  themePreference: ThemePreference;
  onThemeChange: (pref: ThemePreference) => void;
  positionApi: ReturnType<typeof useIslandPosition>;
  signingOut: boolean;
  onConfirmSignOut: () => Promise<void> | void;
  onOpenTwoFactorModal: () => void;
}

function summarizeUserAgent(ua: string): string {
  if (!ua || ua === "unknown") return "Browser session";
  if (ua.includes("Edg")) return "Microsoft Edge";
  if (ua.includes("Chrome")) return "Chrome / Chromium";
  if (ua.includes("Firefox")) return "Mozilla Firefox";
  if (ua.includes("Safari")) return "Apple Safari";
  return ua.slice(0, 48);
}

/**
 * Self-service account modals launched from the Dynamic Island User menu:
 * profile & Google OAuth status, active sessions, login history, password change,
 * navigation position + appearance settings, and sign-out confirmation.
 */
export function UserSecurityDialogs({
  dialog,
  initialProfileTab = "overview",
  onClose,
  user,
  themePreference,
  onThemeChange,
  positionApi,
  signingOut,
  onConfirmSignOut,
  onOpenTwoFactorModal,
}: UserSecurityDialogsProps) {
  const [profileTab, setProfileTab] = useState<ProfileModalTab>(initialProfileTab);
  const [data, setData] = useState<SessionsApiResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  // Change Password form state
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSuccess, setPwSuccess] = useState<string | null>(null);

  useEffect(() => {
    setProfileTab(initialProfileTab);
  }, [initialProfileTab, dialog]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setPrefersReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);

  useEffect(() => {
    if (!dialog) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dialog, onClose]);

  const loadAccountData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/sessions", { cache: "no-store" });
      const json = (await res.json()) as SessionsApiResponse;
      if (!res.ok) {
        setError(json.error ?? "Failed to load account security records.");
        return;
      }
      setData(json);
    } catch {
      setError("Network error while loading account security records.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (dialog === "profile") {
      setActionMsg(null);
      void loadAccountData();
    }
    if (dialog === "password") {
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPwError(null);
      setPwSuccess(null);
    }
  }, [dialog, loadAccountData]);

  if (!dialog) return null;

  const handleSessionAction = async (
    payload: { action: "revoke_session"; sessionId: string } | { action: "revoke_other_sessions" }
  ) => {
    setActionBusy(true);
    setError(null);
    setActionMsg(null);
    try {
      const res = await fetch("/api/auth/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setError(json.error ?? "Unable to revoke session.");
        return;
      }
      setActionMsg(
        payload.action === "revoke_other_sessions"
          ? "All other active sessions were revoked."
          : "Selected session was revoked."
      );
      await loadAccountData();
    } catch {
      setError("Network error while revoking session.");
    } finally {
      setActionBusy(false);
    }
  };

  const handleLinkGoogle = async () => {
    setActionBusy(true);
    setError(null);
    setActionMsg(null);
    try {
      const supabase = getSupabaseBrowserClient();
      if (!supabase) {
        setError(
          "Google OAuth linking requires Supabase Cloud runtime with Google provider configured."
        );
        return;
      }
      const { error: linkErr } = await supabase.auth.linkIdentity({
        provider: "google",
        options: {
          redirectTo: `${window.location.origin}/auth/callback?next=/data-entry`,
        },
      });
      if (linkErr) {
        setError(linkErr.message);
      }
    } catch {
      setError("Failed to start Google account linking.");
    } finally {
      setActionBusy(false);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError(null);
    setPwSuccess(null);

    if (newPassword.length < 10) {
      setPwError("New password must be at least 10 characters long.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwError("New password and confirmation do not match.");
      return;
    }

    setPwBusy(true);
    try {
      const res = await fetch("/api/auth/update-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword,
          requireCurrentPassword: true,
          newPassword,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setPwError(json.error ?? "Password update failed.");
        return;
      }
      setPwSuccess("Password updated and logged to the security audit trail.");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch {
      setPwError("Network error while updating password.");
    } finally {
      setPwBusy(false);
    }
  };

  if (dialog === "signout") {
    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4"
        role="dialog"
        aria-modal="true"
        aria-label="Confirm Sign Out"
      >
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl space-y-4">
          <div className="flex items-start justify-between border-b border-slate-200 pb-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
                <LogOut className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">Confirm Sign Out</h2>
                <p className="text-xs text-slate-500">Session termination &amp; audit logging</p>
              </div>
            </div>
            <button
              type="button"
              aria-label="Close sign out dialog"
              onClick={onClose}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <p className="text-xs leading-relaxed text-slate-600">
            Signing out revokes your active session for{" "}
            <span className="font-semibold text-slate-900">{user.email}</span> and records a
            sign-out event in the security audit trail.
          </p>

          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              disabled={signingOut}
              className="min-h-[44px] rounded-xl border border-slate-300 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Stay Signed In
            </button>
            <button
              type="button"
              onClick={() => void onConfirmSignOut()}
              disabled={signingOut}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-rose-600 px-4 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50"
            >
              <LogOut className="h-4 w-4" />
              {signingOut ? "Signing out..." : "Confirm Sign Out"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (dialog === "password") {
    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4"
        role="dialog"
        aria-modal="true"
        aria-label="Change Password"
      >
        <form
          onSubmit={handlePasswordSubmit}
          className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl space-y-4"
        >
          <div className="flex items-start justify-between border-b border-slate-200 pb-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
                <KeyRound className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">Change Account Password</h2>
                <p className="text-xs text-slate-500">Verify current password before updating</p>
              </div>
            </div>
            <button
              type="button"
              aria-label="Close change password dialog"
              onClick={onClose}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {pwError ? (
            <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">
              {pwError}
            </p>
          ) : null}
          {pwSuccess ? (
            <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900">
              {pwSuccess}
            </p>
          ) : null}

          <div className="space-y-3">
            <div>
              <label htmlFor="change-pw-current" className="block text-xs font-semibold text-slate-700">
                Current Password
              </label>
              <input
                id="change-pw-current"
                type="password"
                autoComplete="current-password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="change-pw-new" className="block text-xs font-semibold text-slate-700">
                New Password (minimum 10 characters)
              </label>
              <input
                id="change-pw-new"
                type="password"
                autoComplete="new-password"
                minLength={10}
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="change-pw-confirm" className="block text-xs font-semibold text-slate-700">
                Confirm New Password
              </label>
              <input
                id="change-pw-confirm"
                type="password"
                autoComplete="new-password"
                minLength={8}
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-xl border border-slate-300 px-4 text-xs font-semibold text-slate-700"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={pwBusy}
              className="min-h-[44px] rounded-xl bg-teal-600 px-4 text-xs font-bold text-white hover:bg-teal-700 disabled:opacity-50"
            >
              {pwBusy ? "Updating..." : "Update Password"}
            </button>
          </div>
        </form>
      </div>
    );
  }

  if (dialog === "nav_appearance") {
    const presets: Array<{ id: Exclude<IslandSnapEdge, "free">; label: string }> = [
      { id: "bottom-center", label: "Bottom Center" },
      { id: "top-center", label: "Top Center" },
      { id: "left", label: "Left Edge" },
      { id: "right", label: "Right Edge" },
    ];

    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4"
        role="dialog"
        aria-modal="true"
        aria-label="Appearance and Navigation Position Settings"
      >
        <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl max-h-[90vh] overflow-y-auto space-y-5">
          <div className="flex items-start justify-between border-b border-slate-200 pb-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
                <Compass className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Appearance &amp; Navigation Dock
                </h2>
                <p className="text-xs text-slate-500">
                  Configure portal theme and Dynamic Island docking behavior.
                </p>
              </div>
            </div>
            <button
              type="button"
              aria-label="Close appearance and navigation settings"
              onClick={onClose}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <section className="space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Color Theme
            </h3>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: "light", label: "Light", icon: Sun },
                  { id: "dark", label: "Dark", icon: Moon },
                  { id: "system", label: "System", icon: Monitor },
                ] as const
              ).map((opt) => {
                const Icon = opt.icon;
                const selected = themePreference === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => onThemeChange(opt.id)}
                    className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-3 text-xs font-semibold transition-colors ${
                      selected
                        ? "border-teal-600 bg-teal-50 text-teal-800"
                        : "border-slate-200 text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-slate-500">
              Reduced Motion:{" "}
              <span className="font-semibold text-slate-700">
                {prefersReducedMotion ? "Enabled by OS" : "Standard spring transitions"}
              </span>
            </p>
          </section>

          <section className="space-y-3 border-t border-slate-200 pt-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Dynamic Island Position (Tablet &amp; Desktop)
              </h3>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-mono text-[11px] text-slate-700">
                x:{positionApi.coords.x} y:{positionApi.coords.y} · {positionApi.snappedEdge}
              </span>
            </div>

            {positionApi.isMobile ? (
              <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                Mobile viewports (&lt;768px) keep the Dynamic Island anchored at bottom-center
                within safe-area bounds with dragging disabled.
              </p>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      positionApi.setOrientation(
                        positionApi.orientation === "horizontal" ? "vertical" : "horizontal"
                      )
                    }
                    className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                  >
                    <Compass className="h-4 w-4 text-teal-600" />
                    Orientation:{" "}
                    {positionApi.orientation === "horizontal" ? "Horizontal" : "Vertical"}
                  </button>
                  <button
                    type="button"
                    onClick={() => positionApi.toggleLocked()}
                    className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-3 text-xs font-semibold ${
                      positionApi.locked
                        ? "border-amber-300 bg-amber-50 text-amber-900"
                        : "border-slate-200 text-slate-800 hover:bg-slate-50"
                    }`}
                  >
                    {positionApi.locked ? (
                      <>
                        <Lock className="h-4 w-4" />
                        Position Locked (Unlock)
                      </>
                    ) : (
                      <>
                        <Unlock className="h-4 w-4 text-teal-600" />
                        Position Unlocked (Lock)
                      </>
                    )}
                  </button>
                </div>

                <div>
                  <p className="mb-1.5 text-[11px] font-semibold text-slate-600">
                    Snap to Viewport Edge
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {presets.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => positionApi.snapToPreset(preset.id)}
                        className={`min-h-[44px] rounded-xl border px-2 text-xs font-medium ${
                          positionApi.snappedEdge === preset.id
                            ? "border-teal-600 bg-teal-50 text-teal-800 font-semibold"
                            : "border-slate-200 text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex justify-between items-center pt-1">
                  <button
                    type="button"
                    onClick={() => positionApi.resetPosition()}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reset to Default
                  </button>
                  <button
                    type="button"
                    onClick={onClose}
                    className="min-h-[44px] rounded-xl bg-teal-600 px-4 text-xs font-bold text-white hover:bg-teal-700"
                  >
                    Done
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      </div>
    );
  }

  // "profile" dialog: My Profile, Google OAuth Status, Active Sessions, Login History
  const profile = data?.profile;
  const activeSessions = data?.activeSessions ?? [];
  const loginHistory = data?.loginHistory ?? [];
  const security = data?.security;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Account Profile, Sessions and Security"
    >
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl max-h-[90vh] overflow-y-auto space-y-4">
        <div className="flex items-start justify-between border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0B1324] text-teal-400">
              <UserIcon className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">{user.fullName}</h2>
              <p className="text-xs text-slate-500">
                {user.email} · {user.role.toUpperCase()}
                {user.isMainAdmin ? " · Main Admin" : ""}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close profile dialog"
            onClick={onClose}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Sub-tabs */}
        <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
          {(
            [
              { id: "overview", label: "Profile & Google OAuth", icon: UserIcon },
              { id: "sessions", label: `Active Sessions (${activeSessions.length})`, icon: Smartphone },
              { id: "history", label: "Login History", icon: History },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = profileTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setProfileTab(tab.id)}
                className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-colors ${
                  active
                    ? "bg-[#0B1324] text-teal-300"
                    : "border border-slate-200 text-slate-700 hover:bg-slate-50"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {error ? (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => void loadAccountData()}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-rose-300 px-2.5 font-semibold"
            >
              <RefreshCw className="h-3 w-3" />
              Retry
            </button>
          </div>
        ) : null}

        {actionMsg ? (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{actionMsg}</span>
          </div>
        ) : null}

        {loading && !data ? (
          <div className="py-10 text-center text-xs text-slate-500">
            Loading account profile and security records...
          </div>
        ) : profileTab === "overview" ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
              <div>
                <p className="text-[11px] text-slate-500">Staff / Operator Code</p>
                <p className="font-semibold text-slate-900">{profile?.staff_code || "—"}</p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Role &amp; Authority</p>
                <p className="font-semibold text-slate-900">
                  {data?.hierarchy?.account_tier_label ||
                    profile?.role?.toUpperCase() ||
                    user.role.toUpperCase()}
                  {profile?.is_main_admin ? " (Owner)" : ""}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Phone Number</p>
                <p className="font-semibold text-slate-900">{profile?.phone_number || "—"}</p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Govt ID (Redacted)</p>
                <p className="font-mono font-semibold text-slate-900">
                  {profile?.govt_id_masked || "—"}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Personal Email</p>
                <p className="font-semibold text-slate-900">{profile?.personal_email || "—"}</p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Birth Date</p>
                <p className="font-semibold text-slate-900">{profile?.birth_date || "—"}</p>
              </div>
            </div>

            {/* Separate Google Authenticator TOTP card shortcut */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-3.5">
              <div className="space-y-0.5">
                <p className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-teal-600" />
                  Google Authenticator (TOTP 2FA)
                </p>
                <p className="text-[11px] text-slate-600">
                  Status:{" "}
                  <span className="font-semibold">
                    {security?.totpEnabled ? "Enabled" : "Not Enabled"}
                  </span>{" "}
                  · Enforcement:{" "}
                  <span className="font-semibold">
                    {security?.totpEnforced ? "Required at Sign-In" : "Optional"}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenTwoFactorModal();
                }}
                className="min-h-[44px] rounded-xl bg-[#0B1324] px-3.5 text-xs font-semibold text-teal-300 hover:bg-slate-800"
              >
                Manage Authenticator 2FA
              </button>
            </div>

            {/* Separate Google Account OAuth status / linking */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-3.5">
              <div className="space-y-0.5 max-w-md">
                <p className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <Link2 className="h-4 w-4 text-teal-600" />
                  Google Account Sign-In / OAuth Linking
                </p>
                {security?.googleOAuthConfigured && security.runtimeMode === "supabase" ? (
                  <p className="text-[11px] text-slate-600">
                    {security.googleLinked
                      ? "Your Google OAuth identity is linked to this invited portal account."
                      : "Google OAuth provider is configured. Link your matching Google email here."}
                  </p>
                ) : (
                  <p className="text-[11px] text-amber-800">
                    Google OAuth is not enabled in this environment. To enable it on Supabase
                    Cloud, turn on the Google OAuth provider in Supabase Authentication and set{" "}
                    <code className="font-mono">NEXT_PUBLIC_GOOGLE_OAUTH_ENABLED=1</code>.
                  </p>
                )}
              </div>
              {security?.googleOAuthConfigured &&
              security.runtimeMode === "supabase" &&
              !security.googleLinked ? (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleLinkGoogle()}
                  className="min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                >
                  Link Google Account
                </button>
              ) : (
                <span className="rounded-full bg-slate-100 px-3 py-1 text-[11px] font-semibold text-slate-600">
                  {security?.googleLinked ? "Linked" : "Not Configured"}
                </span>
              )}
            </div>

            {profile && data?.hierarchy ? (
              <div className="pt-1 border-t border-slate-200">
                <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-teal-700">
                  Creation Record, Permissions, Invitation Status &amp; Lineage
                </p>
                <UserDetailsHierarchyPanel
                  showAuditTrail={false}
                  details={{
                    profile: {
                      id: profile.id,
                      email: profile.email,
                      personal_email: profile.personal_email ?? "",
                      full_name: profile.full_name,
                      role: profile.role === "admin" ? "admin" : "staff",
                      account_tier: data.hierarchy.account_tier,
                      account_tier_label: data.hierarchy.account_tier_label,
                      permissions: data.hierarchy.permissions,
                      is_active: true,
                      is_main_admin: profile.is_main_admin,
                      staff_code: profile.staff_code,
                      phone_number: profile.phone_number ?? "",
                      address: profile.address ?? "",
                      govt_id_masked: profile.govt_id_masked ?? "",
                      birth_date: profile.birth_date,
                      disabled_at: null,
                      created_at: profile.created_at,
                      activated_at: data.hierarchy.activated_at,
                      updated_at: data.hierarchy.updated_at || profile.created_at,
                    },
                    createdBy: data.hierarchy.createdBy,
                    lastModifiedBy: data.hierarchy.lastModifiedBy,
                    latestInvitation: data.hierarchy.latestInvitation,
                    lastLogin: data.hierarchy.lastLogin,
                    creationAncestors: data.hierarchy.creationAncestors,
                    createdDescendants: data.hierarchy.createdDescendants,
                  }}
                />
              </div>
            ) : null}
          </div>
        ) : profileTab === "sessions" ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-xs text-slate-600">
                Active signed-in browser sessions tracked on the server.
              </p>
              {activeSessions.filter((s) => !s.is_current).length > 0 ? (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleSessionAction({ action: "revoke_other_sessions" })}
                  className="min-h-[38px] rounded-xl border border-rose-300 bg-rose-50 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                >
                  Revoke Other Sessions
                </button>
              ) : null}
            </div>

            {activeSessions.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">No active sessions recorded.</p>
            ) : (
              <div className="space-y-2">
                {activeSessions.map((sess) => (
                  <div
                    key={sess.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 p-3 text-xs"
                  >
                    <div className="space-y-0.5">
                      <p className="font-semibold text-slate-900 flex items-center gap-2">
                        <span>{summarizeUserAgent(sess.user_agent)}</span>
                        {sess.is_current ? (
                          <span className="rounded-full bg-teal-100 px-2 py-0.5 text-[10px] font-bold text-teal-800">
                            Current Session
                          </span>
                        ) : null}
                        {sess.mfa_verified ? (
                          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                            MFA Verified
                          </span>
                        ) : null}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        IP: {sess.ip_address} · Last active:{" "}
                        {new Date(sess.last_seen_at).toLocaleString()}
                      </p>
                    </div>
                    {!sess.is_current ? (
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() =>
                          void handleSessionAction({
                            action: "revoke_session",
                            sessionId: sess.id,
                          })
                        }
                        className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-rose-200 px-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Revoke
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            <p className="text-xs text-slate-600">
              Recent authentication and security activity for your account.
            </p>
            {loginHistory.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">No login events recorded yet.</p>
            ) : (
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                {loginHistory.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-slate-900">{item.action}</p>
                      {item.new_value && typeof item.new_value.method === "string" ? (
                        <p className="text-[11px] text-slate-500">
                          Method: {item.new_value.method}
                        </p>
                      ) : null}
                    </div>
                    <span className="font-mono text-[11px] text-slate-500">
                      {new Date(item.created_at).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
