"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Calendar,
  CreditCard,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  MapPin,
  Phone,
  User,
} from "lucide-react";
import { AuthBackdropShell } from "@/components/auth/AuthBackdropShell";

export function SetupFormClient({ requiresToken }: { requiresToken: boolean }) {
  const router = useRouter();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [address, setAddress] = useState("");
  const [govtId, setGovtId] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [masterResetPin, setMasterResetPin] = useState("");
  const [showMasterPin, setShowMasterPin] = useState(false);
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
    <AuthBackdropShell maxWidthClass="max-w-[540px]">
      <div>
        <span className="inline-flex items-center rounded-full bg-blue-50 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#0B3AE6]">
          One-Time Initial Setup
        </span>
        <h1 className="mt-2.5 text-[24px] font-bold tracking-tight text-slate-950 sm:text-[28px]">
          Register Main Administrator
        </h1>
        <p className="mt-1 text-xs leading-relaxed text-slate-500 sm:text-sm">
          Enter complete owner identity details below. Once initialized, this registration page locks permanently.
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

      <form onSubmit={handleSubmit} className="mt-5 space-y-3.5">
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          <div>
            <label htmlFor="setup-name" className="block text-xs font-semibold text-slate-800">
              Full Name *
            </label>
            <div className="relative mt-1">
              <User
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              />
              <input
                id="setup-name"
                type="text"
                required
                minLength={2}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Mehul Parmar"
                className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0B3AE6] focus:outline-none focus:ring-2 focus:ring-[#0B3AE6]/15"
              />
            </div>
          </div>

          <div>
            <label htmlFor="setup-email" className="block text-xs font-semibold text-slate-800">
              Work email *
            </label>
            <div className="relative mt-1">
              <Mail
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              />
              <input
                id="setup-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@company.com"
                className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0B3AE6] focus:outline-none focus:ring-2 focus:ring-[#0B3AE6]/15"
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          <div>
            <label htmlFor="setup-phone" className="block text-xs font-semibold text-slate-800">
              Phone Number *
            </label>
            <div className="relative mt-1">
              <Phone
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              />
              <input
                id="setup-phone"
                type="tel"
                required
                minLength={7}
                maxLength={24}
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                placeholder="+91 9876543210"
                className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0B3AE6] focus:outline-none focus:ring-2 focus:ring-[#0B3AE6]/15"
              />
            </div>
          </div>

          <div>
            <label htmlFor="setup-birth-date" className="block text-xs font-semibold text-slate-800">
              Date of Birth *
            </label>
            <div className="relative mt-1">
              <Calendar
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              />
              <input
                id="setup-birth-date"
                type="date"
                required
                value={birthDate}
                onChange={(e) => setBirthDate(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 focus:border-[#0B3AE6] focus:outline-none focus:ring-2 focus:ring-[#0B3AE6]/15"
              />
            </div>
          </div>
        </div>

        <div>
          <label htmlFor="setup-govt-id" className="block text-xs font-semibold text-slate-800">
            Government ID Number (PAN / Aadhaar / Passport) *
          </label>
          <div className="relative mt-1">
            <CreditCard
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            />
            <input
              id="setup-govt-id"
              type="text"
              required
              minLength={4}
              maxLength={64}
              value={govtId}
              onChange={(e) => setGovtId(e.target.value)}
              placeholder="Stored AES-256-GCM encrypted & masked"
              className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0B3AE6] focus:outline-none focus:ring-2 focus:ring-[#0B3AE6]/15"
            />
          </div>
        </div>

        <div>
          <label htmlFor="setup-address" className="block text-xs font-semibold text-slate-800">
            Residential / Business Address *
          </label>
          <div className="relative mt-1">
            <MapPin
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            />
            <input
              id="setup-address"
              type="text"
              required
              minLength={5}
              maxLength={300}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Full registered address"
              className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0B3AE6] focus:outline-none focus:ring-2 focus:ring-[#0B3AE6]/15"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          <div>
            <label htmlFor="setup-password" className="block text-xs font-semibold text-slate-800">
              Password (min 10 chars) *
            </label>
            <div className="relative mt-1">
              <Lock
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              />
              <input
                id="setup-password"
                type={showPassword ? "text" : "password"}
                required
                minLength={10}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Min 10 characters"
                className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pl-9 pr-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0B3AE6] focus:outline-none focus:ring-2 focus:ring-[#0B3AE6]/15"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute right-1 top-1/2 flex h-[38px] w-[38px] -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:text-slate-700"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="setup-master-pin" className="block text-xs font-semibold text-slate-800">
              10-Digit Master Security PIN *
            </label>
            <div className="relative mt-1">
              <KeyRound
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              />
              <input
                id="setup-master-pin"
                type={showMasterPin ? "text" : "password"}
                inputMode="numeric"
                pattern="[0-9]{10}"
                minLength={10}
                maxLength={10}
                required
                placeholder="10 digits (0-9)"
                value={masterResetPin}
                onChange={(e) => setMasterResetPin(e.target.value.replace(/\D/g, "").slice(0, 10))}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pl-9 pr-10 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0B3AE6] focus:outline-none focus:ring-2 focus:ring-[#0B3AE6]/15"
              />
              <button
                type="button"
                onClick={() => setShowMasterPin((prev) => !prev)}
                aria-label={showMasterPin ? "Hide master PIN" : "Show master PIN"}
                className="absolute right-1 top-1/2 flex h-[38px] w-[38px] -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:text-slate-700"
              >
                {showMasterPin ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </div>
        <p className="text-[11px] leading-relaxed text-slate-500">
          This 10-digit PIN is required alongside your Main Admin password &amp; Authenticator App to promote Staff, change Main Admin email, or run a permanent wipe.
        </p>

        {requiresToken ? (
          <div>
            <label htmlFor="setup-token" className="block text-xs font-semibold text-slate-800">
              Initial Setup Token *
            </label>
            <div className="relative mt-1">
              <KeyRound
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              />
              <input
                id="setup-token"
                type="password"
                required
                value={setupToken}
                onChange={(e) => setSetupToken(e.target.value)}
                placeholder="Paste INITIAL_SETUP_TOKEN from server settings"
                className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0B3AE6] focus:outline-none focus:ring-2 focus:ring-[#0B3AE6]/15"
              />
            </div>
          </div>
        ) : null}

        <button
          type="submit"
          disabled={submitting}
          className="flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#6366F1] to-[#06B6D4] px-4 text-sm font-semibold text-white shadow-[0_8px_22px_-8px_rgba(99,102,241,0.6)] transition-all hover:opacity-95 focus:outline-none focus:ring-2 focus:ring-[#6366F1]/40 disabled:opacity-60"
        >
          <span>{submitting ? "Creating Main Admin..." : "Initialize Main Admin & Continue"}</span>
          {!submitting ? <ArrowRight className="h-4 w-4" /> : null}
        </button>
      </form>
    </AuthBackdropShell>
  );
}
