"use client";

import React, { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { KeyRound } from "lucide-react";

function AcceptInviteInner() {
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState(params.get("email") || "");
  const [token, setToken] = useState(params.get("token") || "");
  const [staffCode, setStaffCode] = useState("");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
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
    <div className="flex min-h-screen items-center justify-center bg-[#0B1324] px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-white p-6 shadow-2xl sm:p-8">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-teal-600 text-white">
            <KeyRound className="h-5 w-5" />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-teal-700">
              Staff Account Activation
            </p>
            <h1 className="text-lg font-bold text-slate-900">Confirm Details &amp; Password</h1>
          </div>
        </div>

        {error ? (
          <div
            role="alert"
            className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
          >
            {error}
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="mt-5 space-y-3.5">
          <div>
            <label htmlFor="inv-email" className="block text-xs font-semibold text-slate-700">
              Invited Email *
            </label>
            <input
              id="inv-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="inv-staff-code" className="block text-xs font-semibold text-slate-700">
                Staff ID *
              </label>
              <input
                id="inv-staff-code"
                type="text"
                required
                minLength={2}
                value={staffCode}
                onChange={(e) => setStaffCode(e.target.value.toUpperCase())}
                placeholder="STF-101"
                className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 font-mono text-sm"
              />
            </div>
            <div>
              <label htmlFor="inv-full-name" className="block text-xs font-semibold text-slate-700">
                Staff Full Name *
              </label>
              <input
                id="inv-full-name"
                type="text"
                required
                minLength={2}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Operator Name"
                className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
          </div>
          <div>
            <label htmlFor="inv-token" className="block text-xs font-semibold text-slate-700">
              Invitation Token *
            </label>
            <input
              id="inv-token"
              type="text"
              required
              value={token}
              onChange={(e) => setToken(e.target.value)}
              className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
            />
          </div>
          <div>
            <label htmlFor="inv-pass" className="block text-xs font-semibold text-slate-700">
              Choose Password (min 10 chars) *
            </label>
            <input
              id="inv-pass"
              type="password"
              required
              minLength={10}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="flex w-full min-h-[44px] items-center justify-center rounded-xl bg-teal-600 px-4 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-60"
          >
            {loading ? "Activating..." : "Activate Account"}
          </button>
        </form>
      </div>
    </div>
  );
}

export default function AcceptInvitePage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#0B1324]" />}>
      <AcceptInviteInner />
    </Suspense>
  );
}
