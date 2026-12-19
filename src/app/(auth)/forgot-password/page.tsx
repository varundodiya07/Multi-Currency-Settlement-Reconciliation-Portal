"use client";

import React, { useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Mail } from "lucide-react";
import { AuthBackdropShell } from "@/components/auth/AuthBackdropShell";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const json = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) throw new Error(json.error || "Unable to process request");
      setMessage(
        json.message || "Check your email or ask your Administrator for a reset link."
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Request failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthBackdropShell>
      <div>
        <span className="inline-flex items-center rounded-full bg-blue-50 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#0B3AE6]">
          Account Recovery
        </span>
        <h1 className="mt-2.5 text-[26px] font-bold tracking-tight text-slate-950 sm:text-[29px]">
          Reset your password
        </h1>
        <p className="mt-1 text-xs leading-relaxed text-slate-500 sm:text-sm">
          Enter your provisioned portal email. In cloud deployments a reset email is sent; in offline mode an Admin can generate a one-time reset link.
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

      {message ? (
        <div
          role="status"
          className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-900"
        >
          {message}
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="mt-5 space-y-4">
        <div>
          <label htmlFor="fp-email" className="block text-sm font-semibold text-slate-800">
            Work email
          </label>
          <div className="relative mt-1.5">
            <Mail
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            />
            <input
              id="fp-email"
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

        <button
          type="submit"
          disabled={loading}
          className="flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#0B3AE6] px-4 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#082FC0] focus:outline-none focus:ring-2 focus:ring-[#0B3AE6]/40 disabled:opacity-60"
        >
          <span>{loading ? "Requesting..." : "Request Password Reset"}</span>
          {!loading ? <ArrowRight className="h-4 w-4" /> : null}
        </button>
      </form>

      <div className="mt-6 border-t border-slate-100 pt-4 text-center">
        <Link
          href="/login"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0B3AE6] hover:text-[#082FC0] hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Sign In
        </Link>
      </div>
    </AuthBackdropShell>
  );
}
