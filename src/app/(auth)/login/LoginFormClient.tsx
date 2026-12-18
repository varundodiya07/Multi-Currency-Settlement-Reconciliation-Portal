"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LockKeyhole, ShieldCheck, Mail } from "lucide-react";

export function LoginFormClient({ initialError }: { initialError?: string }) {
  const router = useRouter();
  const [mode, setMode] = useState<"password" | "otp">("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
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
    <div className="flex min-h-screen items-center justify-center bg-[#0B1324] px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-white p-6 shadow-2xl sm:p-8">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#0B1324] text-teal-400">
            <LockKeyhole className="h-5 w-5" />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-teal-700">
              Internal Settlement Team
            </p>
            <h1 className="text-lg font-bold text-slate-900">
              Settlement &amp; Reconciliation Portal
            </h1>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1 text-xs">
          <button
            type="button"
            onClick={() => {
              setMode("password");
              setError(null);
            }}
            className={`min-h-[36px] rounded-lg font-semibold transition-colors ${
              mode === "password" ? "bg-white text-slate-900 shadow-xs" : "text-slate-600"
            }`}
          >
            Password (+ 2FA)
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("otp");
              setRequiresTwoFactor(false);
              setError(null);
            }}
            className={`min-h-[36px] rounded-lg font-semibold transition-colors ${
              mode === "otp" ? "bg-white text-slate-900 shadow-xs" : "text-slate-600"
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
              <label htmlFor="login-email" className="block text-xs font-semibold text-slate-700">
                Email Address
              </label>
              <input
                id="login-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="login-password" className="block text-xs font-semibold text-slate-700">
                Password
              </label>
              <input
                id="login-password"
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm focus:border-teal-600 focus:outline-none"
              />
            </div>

            {requiresTwoFactor ? (
              <div className="rounded-xl border border-teal-200 bg-teal-50 p-3 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-teal-900">
                  <ShieldCheck className="h-4 w-4 text-teal-700" />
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
                  className="w-full min-h-[42px] rounded-lg border border-teal-300 bg-white px-3 text-sm font-mono"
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
                  className="inline-block font-semibold text-teal-700 hover:underline"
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
                  className="w-full min-h-[42px] rounded-lg border border-amber-300 bg-white px-3 text-sm font-mono"
                />
              </div>
            ) : null}

            <button
              type="submit"
              disabled={loading}
              className="flex w-full min-h-[44px] items-center justify-center rounded-xl bg-teal-600 px-4 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-60"
            >
              {loading
                ? "Verifying..."
                : enrollData
                ? "Verify Authenticator & Complete Login"
                : requiresTwoFactor
                ? "Verify 2FA & Sign In"
                : "Sign In"}
            </button>

            <div className="text-right">
              <Link
                href="/forgot-password"
                className="text-xs font-semibold text-teal-700 hover:underline"
              >
                Forgot password?
              </Link>
            </div>
          </form>
        ) : (
          <form onSubmit={verifyEmailOtp} className="mt-5 space-y-4">
            <div>
              <label htmlFor="otp-email" className="block text-xs font-semibold text-slate-700">
                Invited Email Address
              </label>
              <div className="mt-1 flex gap-2">
                <input
                  id="otp-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                />
                <button
                  type="button"
                  disabled={loading || !email.trim()}
                  onClick={requestEmailOtp}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-slate-900 px-3 text-xs font-semibold text-white disabled:opacity-50"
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
              <label htmlFor="otp-code" className="block text-xs font-semibold text-slate-700">
                6-Digit One-Time OTP
              </label>
              <input
                id="otp-code"
                type="text"
                required
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value)}
                placeholder="123456"
                className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
              />
            </div>

            <button
              type="submit"
              disabled={loading || !otpCode.trim()}
              className="flex w-full min-h-[44px] items-center justify-center rounded-xl bg-teal-600 px-4 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-60"
            >
              {loading ? "Verifying OTP..." : "Verify OTP & Sign In"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
