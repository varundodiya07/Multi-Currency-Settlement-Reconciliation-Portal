"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AlertCircle, ArrowRight, Eye, EyeOff, Lock } from "lucide-react";
import { AuthBackdropShell } from "@/components/auth/AuthBackdropShell";
import { clearFastCache } from "@/lib/client/fast-cache";

function UpdatePasswordInner() {
  const searchParams = useSearchParams();
  const resetToken = searchParams.get("resetToken") || "";

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [checkingSession, setCheckingSession] = useState(!resetToken);
  const [hasValidSession, setHasValidSession] = useState(Boolean(resetToken));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (resetToken) {
      setHasValidSession(true);
      setCheckingSession(false);
      return;
    }
    let active = true;
    fetch("/api/auth/me", { cache: "no-store" })
      .then((res) => {
        if (!active) return;
        setHasValidSession(res.ok);
        if (!res.ok) {
          setError(
            "Your recovery session is missing or has expired. Request a new password reset link."
          );
        }
      })
      .catch(() => {
        if (active) {
          setHasValidSession(false);
        }
      })
      .finally(() => {
        if (active) setCheckingSession(false);
      });
    return () => {
      active = false;
    };
  }, [resetToken]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/auth/update-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          newPassword,
          ...(resetToken ? { resetToken } : {}),
        }),
      });
      const json = (await res.json()) as { error?: string; redirectTo?: string };
      if (!res.ok) throw new Error(json.error || "Unable to update password");
      clearFastCache();
      window.location.assign(json.redirectTo || "/data-entry");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update password");
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthBackdropShell>
      <div>
        <span className="inline-flex items-center rounded-full bg-blue-50 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#0B3AE6]">
          Account Security
        </span>
        <h1 className="mt-2.5 text-[26px] font-bold tracking-tight text-slate-950 sm:text-[29px]">
          Set new password
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Choose a strong password of at least 10 characters.
        </p>
      </div>

      {error ? (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      {!checkingSession && !hasValidSession ? (
        <div className="mt-5 flex flex-col gap-2.5 sm:flex-row">
          <Link
            href="/forgot-password"
            className="flex min-h-[46px] flex-1 items-center justify-center rounded-xl bg-[#0B3AE6] px-4 text-sm font-semibold text-white hover:bg-[#082FC0]"
          >
            Request Fresh Reset Link
          </Link>
          <Link
            href="/login"
            className="flex min-h-[46px] items-center justify-center rounded-xl border border-slate-300 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Back to Login
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label htmlFor="up-pass" className="block text-sm font-semibold text-slate-800">
              New Password (min 10 chars)
            </label>
            <div className="relative mt-1.5">
              <Lock
                aria-hidden="true"
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              />
              <input
                id="up-pass"
                type={showNewPassword ? "text" : "password"}
                required
                minLength={10}
                placeholder="Min 10 characters"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white pl-10 pr-11 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0B3AE6] focus:outline-none focus:ring-2 focus:ring-[#0B3AE6]/15"
              />
              <button
                type="button"
                onClick={() => setShowNewPassword((prev) => !prev)}
                aria-label={showNewPassword ? "Hide new password" : "Show new password"}
                className="absolute right-1 top-1/2 flex h-[40px] w-[40px] -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:text-slate-700"
              >
                {showNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="up-confirm" className="block text-sm font-semibold text-slate-800">
              Confirm Password
            </label>
            <div className="relative mt-1.5">
              <Lock
                aria-hidden="true"
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              />
              <input
                id="up-confirm"
                type={showConfirmPassword ? "text" : "password"}
                required
                minLength={10}
                placeholder="Re-enter password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white pl-10 pr-11 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0B3AE6] focus:outline-none focus:ring-2 focus:ring-[#0B3AE6]/15"
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword((prev) => !prev)}
                aria-label={showConfirmPassword ? "Hide confirm password" : "Show confirm password"}
                className="absolute right-1 top-1/2 flex h-[40px] w-[40px] -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:text-slate-700"
              >
                {showConfirmPassword ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading || checkingSession}
            className="flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#6366F1] to-[#06B6D4] px-4 text-sm font-semibold text-white shadow-[0_8px_22px_-8px_rgba(99,102,241,0.6)] transition-all hover:opacity-95 focus:outline-none focus:ring-2 focus:ring-[#6366F1]/40 disabled:opacity-60"
          >
            <span>
              {checkingSession
                ? "Verifying recovery session..."
                : loading
                  ? "Updating..."
                  : "Save Password & Continue"}
            </span>
            {!loading && !checkingSession ? <ArrowRight className="h-4 w-4" /> : null}
          </button>
        </form>
      )}
    </AuthBackdropShell>
  );
}

export default function UpdatePasswordPage() {
  return (
    <Suspense
      fallback={
        <AuthBackdropShell>
          <p className="text-sm text-slate-500">Loading recovery workspace...</p>
        </AuthBackdropShell>
      }
    >
      <UpdatePasswordInner />
    </Suspense>
  );
}
