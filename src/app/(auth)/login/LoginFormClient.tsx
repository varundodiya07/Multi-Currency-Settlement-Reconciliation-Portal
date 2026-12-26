"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Eye, EyeOff, Lock, Mail, ShieldCheck } from "lucide-react";
import { AuthBackdropShell } from "@/components/auth/AuthBackdropShell";
import { TotpQrCard } from "@/components/auth/TotpQrCard";
import { clearFastCache } from "@/lib/client/fast-cache";

const REMEMBER_EMAIL_KEY = "settlement_remembered_email";

export function LoginFormClient({
  initialError,
  activated = false,
  mfaSetup = false,
}: {
  initialError?: string;
  activated?: boolean;
  mfaSetup?: boolean;
}) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [requiresTwoFactor, setRequiresTwoFactor] = useState(false);
  const [enrollData, setEnrollData] = useState<{
    challengeId: string;
    secret: string;
    otpauthUri: string;
  } | null>(null);

  const [error, setError] = useState<string | null>(
    initialError === "account_disabled"
      ? "Your account was disabled by an administrator. Sign-in and access have been revoked."
      : initialError === "invalid_link" || initialError === "auth_callback_failed"
      ? "Your invitation or password reset link is invalid or expired. Ask an administrator for a fresh link."
      : null
  );
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(REMEMBER_EMAIL_KEY);
      if (saved) {
        setEmail(saved);
        setRememberMe(true);
      }
    } catch {
      // Ignore storage access errors in private contexts
    }
  }, []);

  const persistRememberPreference = (targetEmail: string, shouldRemember: boolean) => {
    try {
      if (shouldRemember && targetEmail.trim()) {
        window.localStorage.setItem(REMEMBER_EMAIL_KEY, targetEmail.trim().toLowerCase());
      } else {
        window.localStorage.removeItem(REMEMBER_EMAIL_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          password,
          rememberMe,
          ...((requiresTwoFactor || enrollData) && otpCode.trim()
            ? { otpCode: otpCode.trim() }
            : {}),
          ...(enrollData?.challengeId ? { enrollChallengeId: enrollData.challengeId } : {}),
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        redirectTo?: string;
        requiresTwoFactor?: boolean;
        requiresAdminTotpEnrollment?: boolean;
        challengeId?: string;
        secret?: string;
        otpauthUri?: string;
      };
      if (data.requiresAdminTotpEnrollment) {
        if (data.challengeId && data.secret && data.otpauthUri) {
          setEnrollData({
            challengeId: data.challengeId,
            secret: data.secret,
            otpauthUri: data.otpauthUri,
          });
        }
        setRequiresTwoFactor(false);
        if (data.error) setError(data.error);
        return;
      }
      if (data.requiresTwoFactor) {
        setRequiresTwoFactor(true);
        setEnrollData(null);
        if (data.error) setError(data.error);
        return;
      }
      if (!res.ok) {
        throw new Error(data.error || "Sign in failed");
      }
      clearFastCache();
      persistRememberPreference(email, rememberMe);
      router.push(data.redirectTo || "/data-entry");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthBackdropShell>
      <div>
        <div className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50/90 dark:bg-indigo-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#6366F1] dark:text-indigo-300">
          <ShieldCheck className="h-3.5 w-3.5" />
          Email &amp; Password Sign-In · Role-Based 2FA
        </div>
        <h1 className="mt-2.5 text-[28px] font-bold tracking-[-0.02em] text-slate-950 dark:text-[#FAFAFA] sm:text-[31px]">
          Welcome back
        </h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-[#A1A1AA]">
          Sign in with your work email and password. Google Authenticator verification prompts automatically only when enabled for your account.
        </p>
      </div>

      {activated && !error ? (
        <div
          role="status"
          className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-900"
        >
          {mfaSetup
            ? "Account activated! Sign in with your email and new password to complete your required Google Authenticator setup."
            : "Account activated successfully! You can now sign in with your email and new password."}
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
        >
          {error}
        </div>
      ) : null}

      <form onSubmit={handlePasswordSubmit} className="mt-6 space-y-4">
        <div>
          <label htmlFor="login-email" className="block text-sm font-semibold text-slate-800">
            Work email
          </label>
          <div className="relative mt-1.5">
            <Mail
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            />
            <input
              id="login-email"
              type="email"
              required
              autoComplete="email"
              placeholder="you@company.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white pl-10 pr-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0B3AE6] focus:outline-none focus:ring-2 focus:ring-[#0B3AE6]/15"
            />
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="login-password" className="block text-sm font-semibold text-slate-800">
              Password
            </label>
            <Link
              href="/forgot-password"
              className="text-xs font-semibold text-[#0B3AE6] hover:text-[#082FC0] hover:underline"
            >
              Forgot password?
            </Link>
          </div>
          <div className="relative mt-1.5">
            <Lock
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            />
            <input
              id="login-password"
              type={showPassword ? "text" : "password"}
              required
              autoComplete="current-password"
              placeholder="••••••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white pl-10 pr-11 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0B3AE6] focus:outline-none focus:ring-2 focus:ring-[#0B3AE6]/15"
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              className="absolute right-1 top-1/2 flex h-[40px] w-[40px] -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#0B3AE6]/30"
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>

        <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-2.5 text-sm text-slate-700 select-none">
          <input
            id="login-remember"
            type="checkbox"
            checked={rememberMe}
            onChange={(e) => setRememberMe(e.target.checked)}
            className="h-4 w-4 rounded border-slate-300 accent-[#0B3AE6] focus:ring-[#0B3AE6]"
          />
          <span>Remember me</span>
        </label>

        {requiresTwoFactor ? (
          <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3.5 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
              <ShieldCheck className="h-4 w-4 text-[#0B3AE6]" />
              Google Authenticator Verification Required
            </div>
            <input
              id="login-2fa"
              type="text"
              autoComplete="one-time-code"
              required
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value)}
              placeholder="Enter 6-digit Authenticator code (or backup code)"
              className="w-full min-h-[44px] rounded-xl border border-blue-300 bg-white px-3 text-sm font-mono focus:border-[#0B3AE6] focus:outline-none"
            />
            <p className="text-[11px] text-slate-600">
              Open Google Authenticator or enter one of your saved backup codes.
            </p>
          </div>
        ) : null}

        {enrollData ? (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 space-y-2.5 text-xs">
            <div className="flex items-center gap-1.5 font-bold text-amber-950">
              <ShieldCheck className="h-4 w-4 text-amber-700" />
              Google Authenticator Pairing Required
            </div>
            <p className="text-amber-900">
              An Administrator enabled 2FA for your account. Scan this QR code in Google Authenticator (or copy the setup key), then enter the live 6-digit code:
            </p>
            <TotpQrCard
              secret={enrollData.secret}
              otpauthUri={enrollData.otpauthUri}
              secretTestId="login-enroll-secret"
            />
            <input
              id="login-enroll-2fa"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              minLength={6}
              maxLength={6}
              required
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="Enter live 6-digit code"
              className="w-full min-h-[44px] rounded-xl border border-amber-300 bg-white px-3 text-sm font-mono focus:border-[#0B3AE6] focus:outline-none"
            />
          </div>
        ) : null}

        <button
          type="submit"
          disabled={loading}
          className="flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#6366F1] to-[#06B6D4] px-4 text-sm font-semibold text-white shadow-[0_8px_22px_-8px_rgba(99,102,241,0.6)] transition-all hover:opacity-95 focus:outline-none focus:ring-2 focus:ring-[#6366F1]/40 disabled:opacity-60"
        >
          <span>
            {loading
              ? "Verifying..."
              : enrollData
              ? "Verify Authenticator & Complete Login"
              : requiresTwoFactor
              ? "Verify 2FA & Sign In"
              : "Sign In"}
          </span>
          {!loading ? <ArrowRight className="h-4 w-4" /> : null}
        </button>
      </form>

      <div className="mt-6 border-t border-slate-200 dark:border-white/8 pt-4 text-center text-xs text-slate-500 dark:text-[#A1A1AA]">
        Have an invitation link or token?{" "}
        <Link
          href="/accept-invite"
          className="font-semibold text-[#6366F1] dark:text-cyan-400 hover:underline"
        >
          Activate Account
        </Link>
      </div>
    </AuthBackdropShell>
  );
}
