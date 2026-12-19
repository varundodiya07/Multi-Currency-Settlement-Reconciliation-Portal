"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowRight, Eye, EyeOff, KeyRound, Lock, Mail, Shield, User } from "lucide-react";
import { AuthBackdropShell } from "@/components/auth/AuthBackdropShell";

function AcceptInviteInner() {
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState(params.get("email") || "");
  const [token, setToken] = useState(params.get("token") || "");
  const [staffCode, setStaffCode] = useState("");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const em = params.get("email") || "";
    const tok = params.get("token") || "";
    if (!em || !tok) return;
    fetch(`/api/auth/accept-invite?email=${encodeURIComponent(em)}&token=${encodeURIComponent(tok)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json: { valid?: boolean; fullName?: string; staffCode?: string } | null) => {
        if (json?.valid) {
          if (json.fullName) setFullName(json.fullName);
          if (json.staffCode) setStaffCode(json.staffCode);
        }
      })
      .catch(() => undefined);
  }, [params]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/accept-invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, token, fullName, staffCode, password }),
      });
      const data = (await res.json()) as { error?: string; redirectTo?: string };
      if (!res.ok) throw new Error(data.error || "Failed to activate account");
      router.push(data.redirectTo || "/data-entry");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to accept invite");
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthBackdropShell>
      <div>
        <span className="inline-flex items-center rounded-full bg-blue-50 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#0B3AE6]">
          Staff Account Activation
        </span>
        <h1 className="mt-2.5 text-[26px] font-bold tracking-tight text-slate-950 sm:text-[29px]">
          Activate your account
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Confirm your operator details and create a password.
        </p>
      </div>

      {error ? (
        <div
          role="alert"
          className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
        >
          {error}
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="mt-5 space-y-4">
        <div>
          <label htmlFor="inv-email" className="block text-xs font-semibold text-slate-800">
            Invited email *
          </label>
          <div className="relative mt-1.5">
            <Mail
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            />
            <input
              id="inv-email"
              type="email"
              required
              placeholder="operator@company.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white pl-10 pr-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0B3AE6] focus:outline-none focus:ring-2 focus:ring-[#0B3AE6]/15"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          <div>
            <label htmlFor="inv-staff-code" className="block text-xs font-semibold text-slate-800">
              Staff ID *
            </label>
            <div className="relative mt-1.5">
              <Shield
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              />
              <input
                id="inv-staff-code"
                type="text"
                required
                minLength={2}
                value={staffCode}
                onChange={(e) => setStaffCode(e.target.value.toUpperCase())}
                placeholder="STF-101"
                className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white pl-9 pr-3 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0B3AE6] focus:outline-none focus:ring-2 focus:ring-[#0B3AE6]/15"
              />
            </div>
          </div>

          <div>
            <label htmlFor="inv-full-name" className="block text-xs font-semibold text-slate-800">
              Full Name *
            </label>
            <div className="relative mt-1.5">
              <User
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              />
              <input
                id="inv-full-name"
                type="text"
                required
                minLength={2}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Operator Name"
                className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0B3AE6] focus:outline-none focus:ring-2 focus:ring-[#0B3AE6]/15"
              />
            </div>
          </div>
        </div>

        <div>
          <label htmlFor="inv-token" className="block text-xs font-semibold text-slate-800">
            Invitation Token *
          </label>
          <div className="relative mt-1.5">
            <KeyRound
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            />
            <input
              id="inv-token"
              type="text"
              required
              placeholder="Paste invitation token"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white pl-10 pr-3.5 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0B3AE6] focus:outline-none focus:ring-2 focus:ring-[#0B3AE6]/15"
            />
          </div>
        </div>

        <div>
          <label htmlFor="inv-pass" className="block text-xs font-semibold text-slate-800">
            Choose Password (min 10 chars) *
          </label>
          <div className="relative mt-1.5">
            <Lock
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            />
            <input
              id="inv-pass"
              type={showPassword ? "text" : "password"}
              required
              minLength={10}
              placeholder="Create a strong password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white pl-10 pr-11 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0B3AE6] focus:outline-none focus:ring-2 focus:ring-[#0B3AE6]/15"
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              className="absolute right-1 top-1/2 flex h-[40px] w-[40px] -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:text-slate-700"
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>

        <button
          type="submit"
          disabled={loading}
          className="flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#0B3AE6] px-4 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#082FC0] focus:outline-none focus:ring-2 focus:ring-[#0B3AE6]/40 disabled:opacity-60"
        >
          <span>{loading ? "Activating..." : "Activate Account"}</span>
          {!loading ? <ArrowRight className="h-4 w-4" /> : null}
        </button>
      </form>

      <div className="mt-6 border-t border-slate-100 pt-4 text-center text-xs text-slate-500">
        Already activated?{" "}
        <Link
          href="/login"
          className="font-semibold text-[#0B3AE6] hover:text-[#082FC0] hover:underline"
        >
          Sign in
        </Link>
      </div>
    </AuthBackdropShell>
  );
}

export default function AcceptInvitePage() {
  return (
    <Suspense
      fallback={
        <div
          className="min-h-screen"
          style={{
            background:
              "radial-gradient(circle at 50% 42%, #FFFDF9 0%, #FAF7F0 54%, #F2EEE4 100%)",
          }}
        />
      }
    >
      <AcceptInviteInner />
    </Suspense>
  );
}
