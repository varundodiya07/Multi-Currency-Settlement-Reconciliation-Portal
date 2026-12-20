"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ShieldCheck, ShieldOff, Smartphone } from "lucide-react";
import { TotpQrCard } from "./TotpQrCard";

interface PersonalTwoFactorCardProps {
  compact?: boolean;
}

/**
 * Shared self-service Google Authenticator (2FA) enable/disable control used inside
 * the Account Security dialog (for Staff/User, Admin & Super Admin) and Admin Settings.
 */
export function PersonalTwoFactorCard({ compact = false }: PersonalTwoFactorCardProps) {
  const [loading, setLoading] = useState(true);
  const [totpEnabled, setTotpEnabled] = useState(false);
  const [totpEnforced, setTotpEnforced] = useState(false);
  const [backupCount, setBackupCount] = useState(0);
  const [setupSecret, setSetupSecret] = useState<string | null>(null);
  const [setupUri, setSetupUri] = useState<string | null>(null);
  const [verifyCode, setVerifyCode] = useState("");
  const [backupCodes, setBackupCodes] = useState<string[]>([]);

  const [disablePrompt, setDisablePrompt] = useState<"disable" | "replace" | null>(null);
  const [disablePassword, setDisablePassword] = useState("");
  const [disableMfaCode, setDisableMfaCode] = useState("");

  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/2fa", { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as {
        totpEnabled: boolean;
        totpEnforced?: boolean;
        backupCodesRemaining: number;
      };
      setTotpEnabled(Boolean(json.totpEnabled));
      setTotpEnforced(Boolean(json.totpEnforced));
      setBackupCount(json.backupCodesRemaining ?? 0);
    } catch {
      // Non-blocking
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
    const handler = () => {
      void loadStatus();
    };
    window.addEventListener("portal:security-updated", handler);
    return () => window.removeEventListener("portal:security-updated", handler);
  }, [loadStatus]);

  const beginSetup = async () => {
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      const res = await fetch("/api/auth/2fa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "begin_totp" }),
      });
      const json = (await res.json()) as { secret?: string; otpauthUri?: string; error?: string };
      if (!res.ok || !json.secret) throw new Error(json.error || "Failed to initialize Google Authenticator");
      setSetupSecret(json.secret);
      setSetupUri(json.otpauthUri || null);
      setVerifyCode("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to initialize Google Authenticator");
    } finally {
      setBusy(false);
    }
  };

  const confirmSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      const res = await fetch("/api/auth/2fa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "confirm_totp", code: verifyCode }),
      });
      const json = (await res.json()) as { backupCodes?: string[]; error?: string };
      if (!res.ok) throw new Error(json.error || "Invalid 6-digit Authenticator code");
      setSetupSecret(null);
      setSetupUri(null);
      setVerifyCode("");
      setBackupCodes(json.backupCodes ?? []);
      setMsg("Google Authenticator enabled! Your next login will ask for a 6-digit code. Save your backup codes below.");
      await loadStatus();
      window.dispatchEvent(new CustomEvent("portal:security-updated"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to verify Authenticator code");
    } finally {
      setBusy(false);
    }
  };

  const submitDisableOrReplace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!disablePrompt) return;
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      const res = await fetch("/api/auth/2fa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "disable_totp",
          currentPassword: disablePassword,
          code: disableMfaCode,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to disable Google Authenticator");
      const mode = disablePrompt;
      setDisablePrompt(null);
      setDisablePassword("");
      setDisableMfaCode("");
      setBackupCodes([]);
      await loadStatus();
      window.dispatchEvent(new CustomEvent("portal:security-updated"));

      if (mode === "replace") {
        await beginSetup();
        setMsg("Previous Google Authenticator removed. Scan the new QR code below to re-link.");
      } else {
        setMsg("Google Authenticator disabled. This account now signs in with Email + Password only.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update Google Authenticator");
    } finally {
      setBusy(false);
    }
  };

  const regenerateBackupCodes = async () => {
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      const res = await fetch("/api/auth/2fa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "regenerate_backup_codes" }),
      });
      const json = (await res.json()) as { backupCodes?: string[]; error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to regenerate backup codes");
      setBackupCodes(json.backupCodes ?? []);
      setMsg("New one-time recovery backup codes generated. Save them safely.");
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to regenerate backup codes");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={compact ? "space-y-3 text-xs" : "rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-3 text-xs"}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-900">
            <ShieldCheck className="h-4 w-4 text-teal-700" />
            Google Authenticator Login (Optional 2FA)
          </h3>
          <p className="mt-0.5 text-[11px] text-slate-500">
            Enable Google Authenticator for 2-step login verification, or keep it off to log in with Email + Password only.
          </p>
        </div>

        <span
          data-testid="self-2fa-status-badge"
          className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
            loading
              ? "bg-slate-100 text-slate-500"
              : totpEnabled
              ? "bg-emerald-100 text-emerald-800"
              : totpEnforced
              ? "bg-amber-100 text-amber-900"
              : "bg-slate-100 text-slate-700"
          }`}
        >
          {loading
            ? "Checking..."
            : totpEnabled
            ? `2FA Enabled (${backupCount} backup left)`
            : totpEnforced
            ? "2FA Required Next Login"
            : "2FA Off (Password Only)"}
        </span>
      </div>

      {error ? (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 font-medium text-rose-800">
          {error}
        </div>
      ) : null}
      {msg ? (
        <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 font-medium text-emerald-900">
          {msg}
        </div>
      ) : null}

      {/* Auth Selection Base Selector (User & Admin Self-Service) */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <button
          type="button"
          disabled={busy || loading}
          onClick={() => {
            if (totpEnabled) {
              setDisablePrompt("disable");
              setDisablePassword("");
              setDisableMfaCode("");
              setError(null);
            }
          }}
          className={`flex items-center justify-between rounded-xl border px-3 py-2.5 text-left transition-colors ${
            !totpEnabled && !totpEnforced
              ? "border-teal-500 bg-teal-50/70 text-slate-900"
              : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
          }`}
        >
          <div>
            <p className="font-bold">Email &amp; Password Only</p>
            <p className="text-[10px] text-slate-500">Single-step login without OTP</p>
          </div>
          <span className="text-[10px] font-bold uppercase text-teal-700">
            {!totpEnabled && !totpEnforced ? "Active" : totpEnabled ? "Switch Off" : "Optional"}
          </span>
        </button>

        <button
          type="button"
          disabled={busy || loading || totpEnabled}
          onClick={() => {
            if (!totpEnabled && !setupSecret) void beginSetup();
          }}
          className={`flex items-center justify-between rounded-xl border px-3 py-2.5 text-left transition-colors ${
            totpEnabled || totpEnforced
              ? "border-teal-500 bg-teal-50/70 text-slate-900"
              : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
          }`}
        >
          <div>
            <p className="font-bold">Google Authenticator (2FA)</p>
            <p className="text-[10px] text-slate-500">Time-based 6-digit app code</p>
          </div>
          <span className="text-[10px] font-bold uppercase text-teal-700">
            {totpEnabled ? "Active" : totpEnforced ? "Required" : "Enable"}
          </span>
        </button>
      </div>

      {!totpEnabled && !setupSecret ? (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy || loading}
            onClick={beginSetup}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-teal-600 px-3.5 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
          >
            <Smartphone className="h-3.5 w-3.5" />
            {busy ? "Preparing QR..." : "Enable Google Authenticator"}
          </button>
        </div>
      ) : null}

      {setupSecret ? (
        <form onSubmit={confirmSetup} className="space-y-3 rounded-xl border border-teal-200 bg-slate-50 p-3.5">
          <TotpQrCard secret={setupSecret} otpauthUri={setupUri} secretTestId="self-totp-secret" />
          <div className="flex flex-wrap items-center gap-2">
            <input
              id="self-totp-code"
              type="text"
              inputMode="numeric"
              pattern="[0-9]{6}"
              minLength={6}
              maxLength={6}
              required
              value={verifyCode}
              onChange={(e) => setVerifyCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="Enter 6-digit code"
              className="min-h-[40px] w-48 rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs"
            />
            <button
              type="submit"
              disabled={busy || verifyCode.length !== 6}
              className="min-h-[40px] rounded-lg bg-teal-600 px-3.5 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-40"
            >
              {busy ? "Verifying..." : "Verify & Enable 2FA"}
            </button>
            <button
              type="button"
              onClick={() => {
                setSetupSecret(null);
                setSetupUri(null);
              }}
              className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      {totpEnabled ? (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={regenerateBackupCodes}
            className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Regenerate Backup Codes
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setDisablePrompt("replace");
              setDisablePassword("");
              setDisableMfaCode("");
              setError(null);
            }}
            className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-teal-300 bg-teal-50 px-3 font-semibold text-teal-900 hover:bg-teal-100 disabled:opacity-50"
          >
            <Smartphone className="h-3.5 w-3.5" />
            Replace Authenticator
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setDisablePrompt("disable");
              setDisablePassword("");
              setDisableMfaCode("");
              setError(null);
            }}
            className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-3 font-semibold text-rose-800 hover:bg-rose-100 disabled:opacity-50"
          >
            <ShieldOff className="h-3.5 w-3.5" />
            Disable Google Authenticator
          </button>
        </div>
      ) : null}

      {disablePrompt && totpEnabled ? (
        <form onSubmit={submitDisableOrReplace} className="rounded-xl border border-amber-300 bg-amber-50/70 p-3 space-y-2.5">
          <p className="font-semibold text-amber-950">
            {disablePrompt === "disable"
              ? "Confirm your current password and live Google Authenticator code to disable 2FA (login will return to Email + Password only):"
              : "Confirm your current password and live Google Authenticator code to unlink your old device and pair a new QR:"}
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              id="self-disable-2fa-pass"
              type="password"
              required
              value={disablePassword}
              onChange={(e) => setDisablePassword(e.target.value)}
              placeholder="Current password"
              className="min-h-[40px] rounded-lg border border-amber-300 bg-white px-3 text-xs"
            />
            <input
              id="self-disable-2fa-code"
              type="text"
              autoComplete="one-time-code"
              required
              value={disableMfaCode}
              onChange={(e) => setDisableMfaCode(e.target.value)}
              placeholder="6-digit Authenticator or backup code"
              className="min-h-[40px] rounded-lg border border-amber-300 bg-white px-3 font-mono text-xs"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={busy || !disablePassword || !disableMfaCode.trim()}
              className={`min-h-[40px] rounded-lg px-3.5 font-semibold text-white disabled:opacity-40 ${
                disablePrompt === "disable" ? "bg-rose-600 hover:bg-rose-700" : "bg-teal-600 hover:bg-teal-700"
              }`}
            >
              {busy
                ? "Updating..."
                : disablePrompt === "disable"
                ? "Confirm Disable 2FA"
                : "Remove & Pair New QR"}
            </button>
            <button
              type="button"
              onClick={() => {
                setDisablePrompt(null);
                setDisablePassword("");
                setDisableMfaCode("");
              }}
              className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 font-medium text-slate-700"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      {backupCodes.length > 0 ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 space-y-1">
          <p className="font-bold text-amber-950">Save Your One-Time Recovery Backup Codes:</p>
          <div className="grid grid-cols-2 gap-1 font-mono text-[11px] text-amber-900 sm:grid-cols-4">
            {backupCodes.map((c) => (
              <span key={c}>{c}</span>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
