"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Eye, EyeOff, Lock, Mail, ShieldCheck } from "lucide-react";
import { AuthBackdropShell } from "@/components/auth/AuthBackdropShell";

const REMEMBER_EMAIL_KEY = "settlement_remembered_email";

export function LoginFormClient({ initialError }: { initialError?: string }) {
  const router = useRouter();
  const [mode, setMode] = useState<"password" | "otp">("password");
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
  const [otpSentMsg, setOtpSentMsg] = useState<string | null>(null);
  const [devOtpPreview, setDevOtpPreview] = useState<string | null>(null);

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
      persistRememberPreference(email, rememberMe);
      router.push(data.redirectTo || "/data-entry");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setLoading(false);
    }
  };

  const requestEmailOtp = async () => {
    setError(null);
    setOtpSentMsg(null);
    setDevOtpPreview(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "request_email_otp", email }),
      });
      const data = (await res.json()) as {
        message?: string;
        devOtpPreview?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "Failed to send OTP");
      setOtpSentMsg(data.message || "OTP sent");
      if (data.devOtpPreview) setDevOtpPreview(data.devOtpPreview);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to issue OTP");
    } finally {
      setLoading(false);
    }
  };

  const verifyEmailOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verify_email_otp", email, code: otpCode }),
      });
      const data = (await res.json()) as { error?: string; redirectTo?: string };
      if (!res.ok) throw new Error(data.error || "Invalid OTP");
      router.push(data.redirectTo || "/data-entry");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "OTP verification failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthBackdropShell>
      <div>
        <h1 className="text-[28px] font-bold tracking-tight text-slate-950 sm:text-[31px]">
          Welcome back
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Sign in to manage your settlements.
        </p>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1 text-xs">
        <button
          type="button"
          onClick={() => {
            setMode("password");
            setError(null);
          }}
          className={`min-h-[38px] rounded-lg font-semibold transition-all ${
            mode === "password"
              ? "bg-white text-slate-950 shadow-xs"
              : "text-slate-600 hover:text-slate-900"
          }`}
        >
          Password (+ 2FA)
        </button>
        <button
          type="button"
          onClick={() => {
            setMode("otp");
            setRequiresTwoFactor(false);
            setEnrollData(null);
            setError(null);
          }}
          className={`min-h-[38px] rounded-lg font-semibold transition-all ${
            mode === "otp"
              ? "bg-white text-slate-950 shadow-xs"
              : "text-slate-600 hover:text-slate-900"
          }`}
        >
          Email One-Time OTP
        </button>
      </div>

      {error ? (
        <div
          role="alert"
          className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
        >
          {error}
        </div>
      ) : null}

      {mode === "password" ? (
        <form onSubmit={handlePasswordSubmit} className="mt-5 space-y-4">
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
                Authenticator App Verification Required
              </div>
              <input
                id="login-2fa"
                type="text"
                inputMode="numeric"
                required
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value)}
                placeholder="Enter 6-digit Authenticator code (or backup code)"
                className="w-full min-h-[44px] rounded-xl border border-blue-300 bg-white px-3 text-sm font-mono focus:border-[#0B3AE6] focus:outline-none"
              />
            </div>
          ) : null}

          {enrollData ? (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 space-y-2 text-xs">
              <div className="flex items-center gap-1.5 font-bold text-amber-950">
                <ShieldCheck className="h-4 w-4 text-amber-700" />
                Link Your Personal Authenticator App to Login
              </div>
              <p className="text-amber-900">
                Administrators must link their own Authenticator App before logging in. Add this key to Google Authenticator / Authy, then enter the live 6-digit code:
              </p>
              <code
                data-testid="login-enroll-secret"
                className="block break-all rounded-lg border border-amber-200 bg-white px-2.5 py-2 font-mono text-xs font-bold text-slate-900"
              >
                {enrollData.secret}
              </code>
              <a
                href={enrollData.otpauthUri}
                className="inline-block font-semibold text-[#0B3AE6] hover:underline"
              >
                Open in Authenticator App
              </a>
              <input
                id="login-enroll-2fa"
                type="text"
                inputMode="numeric"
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
            className="flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#0B3AE6] px-4 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#082FC0] focus:outline-none focus:ring-2 focus:ring-[#0B3AE6]/40 disabled:opacity-60"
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
      ) : (
        <form onSubmit={verifyEmailOtp} className="mt-5 space-y-4">
          <div>
            <label htmlFor="otp-email" className="block text-sm font-semibold text-slate-800">
              Invited email
            </label>
            <div className="mt-1.5 flex gap-2">
              <div className="relative flex-1">
                <Mail
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                />
                <input
                  id="otp-email"
                  type="email"
                  required
                  placeholder="you@company.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white pl-10 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0B3AE6] focus:outline-none focus:ring-2 focus:ring-[#0B3AE6]/15"
                />
              </div>
              <button
                type="button"
                disabled={loading || !email.trim()}
                onClick={requestEmailOtp}
                className="inline-flex min-h-[46px] items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <Mail className="h-3.5 w-3.5" />
                Send OTP
              </button>
            </div>
          </div>

          {otpSentMsg ? (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-950">
              {otpSentMsg}
              {devOtpPreview ? (
                <p className="mt-1 font-mono font-bold">
                  Local Dev OTP Code: {devOtpPreview}
                </p>
              ) : null}
            </div>
          ) : null}

          <div>
            <label htmlFor="otp-code" className="block text-sm font-semibold text-slate-800">
              6-Digit One-Time OTP
            </label>
            <input
              id="otp-code"
              type="text"
              required
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value)}
              placeholder="123456"
              className="mt-1.5 w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-mono focus:border-[#0B3AE6] focus:outline-none focus:ring-2 focus:ring-[#0B3AE6]/15"
            />
          </div>

          <button
            type="submit"
            disabled={loading || !otpCode.trim()}
            className="flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#0B3AE6] px-4 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#082FC0] disabled:opacity-60"
          >
            <span>{loading ? "Verifying OTP..." : "Verify OTP & Sign In"}</span>
            {!loading ? <ArrowRight className="h-4 w-4" /> : null}
          </button>
        </form>
      )}

      <div className="mt-6 border-t border-slate-100 pt-4 text-center text-xs text-slate-500">
        Have an invitation link or token?{" "}
        <Link
          href="/accept-invite"
          className="font-semibold text-[#0B3AE6] hover:text-[#082FC0] hover:underline"
        >
          Activate account
        </Link>
      </div>
    </AuthBackdropShell>
  );
}
