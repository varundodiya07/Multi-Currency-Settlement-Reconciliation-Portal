"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { ShieldCheck, Lock } from "lucide-react";

export function SetupFormClient({ requiresToken }: { requiresToken: boolean }) {
  const router = useRouter();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [address, setAddress] = useState("");
  const [govtId, setGovtId] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [password, setPassword] = useState("");
  const [masterResetPin, setMasterResetPin] = useState("");
  const [setupToken, setSetupToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName,
          email,
          phoneNumber,
          address,
          govtId,
          birthDate,
          password,
          masterResetPin,
          setupToken: requiresToken ? setupToken : undefined,
        }),
      });
      const data = (await res.json()) as { error?: string; redirectTo?: string };
      if (!res.ok) {
        throw new Error(data.error || "Setup failed");
      }
      router.push(data.redirectTo || "/dashboard");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to initialize Admin");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#0B1324] px-4 py-10">
      <div className="w-full max-w-lg rounded-2xl border border-slate-800 bg-white p-6 shadow-2xl sm:p-8">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-teal-600 text-white">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-teal-700">
              One-Time Initial Setup
            </p>
            <h1 className="text-lg font-bold text-slate-900">
              Register Main Administrator (Owner)
            </h1>
          </div>
        </div>

        <p className="mt-3 text-xs leading-relaxed text-slate-600">
          Enter complete Main Admin identity details below. The Main Admin owns system-wide governance, Staff-to-Admin promotions, permanent wipe authorization, and sensitive portal approvals. Once completed, this setup screen locks permanently.
        </p>

        {error ? (
          <div
            role="alert"
            className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
          >
            {error}
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="mt-5 space-y-3.5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="setup-name" className="block text-xs font-semibold text-slate-700">
                Full Name *
              </label>
              <input
                id="setup-name"
                type="text"
                required
                minLength={2}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Mehul Parmar"
                className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="setup-email" className="block text-xs font-semibold text-slate-700">
                Work Email *
              </label>
              <input
                id="setup-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@company.internal"
                className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm focus:border-teal-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="setup-phone" className="block text-xs font-semibold text-slate-700">
                Phone Number *
              </label>
              <input
                id="setup-phone"
                type="tel"
                required
                minLength={7}
                maxLength={24}
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                placeholder="+91 9876543210"
                className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="setup-birth-date" className="block text-xs font-semibold text-slate-700">
                Birth Date *
              </label>
              <input
                id="setup-birth-date"
                type="date"
                required
                value={birthDate}
                onChange={(e) => setBirthDate(e.target.value)}
                className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm focus:border-teal-600 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="setup-govt-id" className="block text-xs font-semibold text-slate-700">
              Government ID Number (PAN / Aadhaar / Passport) *
            </label>
            <input
              id="setup-govt-id"
              type="text"
              required
              minLength={4}
              maxLength={64}
              value={govtId}
              onChange={(e) => setGovtId(e.target.value)}
              placeholder="Stored AES-256-GCM encrypted & masked"
              className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm focus:border-teal-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="setup-address" className="block text-xs font-semibold text-slate-700">
              Residential / Business Address *
            </label>
            <input
              id="setup-address"
              type="text"
              required
              minLength={5}
              maxLength={300}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Full registered address"
              className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm focus:border-teal-600 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="setup-password" className="block text-xs font-semibold text-slate-700">
                Password (min 10 chars) *
              </label>
              <input
                id="setup-password"
                type="password"
                required
                minLength={10}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="setup-master-pin" className="block text-xs font-semibold text-slate-700">
                10-Digit Master Security PIN *
              </label>
              <input
                id="setup-master-pin"
                type="password"
                inputMode="numeric"
                pattern="[0-9]{10}"
                minLength={10}
                maxLength={10}
                required
                placeholder="10 digits (0-9)"
                value={masterResetPin}
                onChange={(e) => setMasterResetPin(e.target.value.replace(/\D/g, "").slice(0, 10))}
                className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 font-mono text-sm focus:border-teal-600 focus:outline-none"
              />
            </div>
          </div>
          <p className="text-[11px] text-slate-500">
            This 10-digit PIN is required alongside your Main Admin password &amp; Authenticator App to promote Staff or run a permanent wipe.
          </p>

          {requiresToken ? (
            <div>
              <label htmlFor="setup-token" className="block text-xs font-semibold text-slate-700">
                Initial Setup Token *
              </label>
              <input
                id="setup-token"
                type="password"
                required
                value={setupToken}
                onChange={(e) => setSetupToken(e.target.value)}
                className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm focus:border-teal-600 focus:outline-none"
              />
            </div>
          ) : null}

          <button
            type="submit"
            disabled={submitting}
            className="flex w-full min-h-[44px] items-center justify-center gap-2 rounded-xl bg-teal-600 px-4 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-60"
          >
            <Lock className="h-4 w-4" />
            {submitting ? "Creating Main Admin..." : "Initialize Main Admin & Continue"}
          </button>
        </form>
      </div>
    </div>
  );
}
