"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  MapPin,
  Phone,
  Shield,
  ShieldCheck,
  User,
} from "lucide-react";
import { AuthBackdropShell } from "@/components/auth/AuthBackdropShell";
import { clearFastCache } from "@/lib/client/fast-cache";

interface VerifiedInviteInfo {
  email: string;
  fullName: string;
  staffCode: string;
  personalEmail: string;
  phoneNumber: string;
  address: string;
  birthDate: string;
  assignedRole: string;
  assignedRoleLabel: string;
  expiresAt: string;
  invitedBy: {
    full_name: string;
    staff_code: string | null;
    role: string;
    account_tier: string;
  } | null;
}

function AcceptInviteInner() {
  const params = useSearchParams();

  const [token, setToken] = useState(params.get("token") || "");
  const [email, setEmail] = useState(params.get("email") || "");
  const [staffCode, setStaffCode] = useState("");
  const [fullName, setFullName] = useState("");
  const [personalEmail, setPersonalEmail] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [address, setAddress] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [verifiedInvite, setVerifiedInvite] = useState<VerifiedInviteInfo | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const verifyAndPrefill = useCallback(
    async (rawToken: string, optionalEmail?: string) => {
      const cleanTok = rawToken.trim();
      if (!cleanTok) {
        setLookupError("Enter your invitation token to verify details.");
        return;
      }
      setVerifying(true);
      setLookupError(null);
      setError(null);
      try {
        const qs = new URLSearchParams({ token: cleanTok });
        const cleanEmail = optionalEmail?.trim().toLowerCase();
        if (cleanEmail) qs.set("email", cleanEmail);

        const res = await fetch(`/api/auth/accept-invite?${qs.toString()}`, {
          cache: "no-store",
        });
        const json = (await res.json()) as Partial<VerifiedInviteInfo> & {
          valid?: boolean;
          error?: string;
        };

        if (!res.ok || !json.valid) {
          setVerifiedInvite(null);
          setLookupError(json.error || "Unable to verify invitation token.");
          return;
        }

        const info: VerifiedInviteInfo = {
          email: json.email || cleanEmail || "",
          fullName: json.fullName || "",
          staffCode: json.staffCode || "",
          personalEmail: json.personalEmail || "",
          phoneNumber: json.phoneNumber || "",
          address: json.address || "",
          birthDate: json.birthDate || "",
          assignedRole: json.assignedRole || "staff",
          assignedRoleLabel: json.assignedRoleLabel || "Staff / Operator",
          expiresAt: json.expiresAt || "",
          invitedBy: json.invitedBy ?? null,
        };
        setVerifiedInvite(info);
        if (info.email) setEmail(info.email);
        if (info.fullName) setFullName(info.fullName);
        if (info.staffCode) setStaffCode(info.staffCode);
        if (info.personalEmail) setPersonalEmail(info.personalEmail);
        if (info.phoneNumber) setPhoneNumber(info.phoneNumber);
        if (info.address) setAddress(info.address);
        if (info.birthDate) setBirthDate(info.birthDate);
      } catch {
        setLookupError("Network error while verifying invitation token.");
      } finally {
        setVerifying(false);
      }
    },
    []
  );

  useEffect(() => {
    const urlTok = params.get("token") || "";
    const urlEm = params.get("email") || "";
    if (urlTok) {
      setToken(urlTok);
      if (urlEm) setEmail(urlEm);
      void verifyAndPrefill(urlTok, urlEm);
    } else if (urlEm) {
      setEmail(urlEm);
    }
  }, [params, verifyAndPrefill]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/accept-invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          token,
          fullName,
          staffCode,
          personalEmail,
          phoneNumber,
          address,
          birthDate,
          password,
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        redirectTo?: string;
        requiresTwoFactorEnrollment?: boolean;
      };
      if (!res.ok) throw new Error(data.error || "Failed to activate account");
      clearFastCache();
      if (data.requiresTwoFactorEnrollment) {
        window.location.assign(data.redirectTo || "/login?activated=1&mfa_setup=1");
        return;
      }
      window.location.assign(data.redirectTo || "/data-entry");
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
          Portal Account Activation
        </span>
        <h1 className="mt-2.5 text-[26px] font-bold tracking-tight text-slate-950 sm:text-[29px]">
          Activate your account
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Open your invitation link to auto-fill details, or enter your invitation token manually below.
        </p>
      </div>

      {verifiedInvite ? (
        <div
          data-testid="verified-invite-banner"
          className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50/90 p-3 text-xs text-emerald-950 space-y-1"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-bold text-emerald-900">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              Invitation Token Verified
            </span>
            <span
              data-testid="verified-invite-role"
              className="rounded-full bg-[#0B1324] px-2.5 py-0.5 text-[10px] font-bold uppercase text-teal-300"
            >
              Assigned Role: {verifiedInvite.assignedRoleLabel}
            </span>
          </div>
          {verifiedInvite.invitedBy ? (
            <p className="text-[11px] text-emerald-800">
              Invited by <strong>{verifiedInvite.invitedBy.full_name}</strong>
              {verifiedInvite.invitedBy.staff_code
                ? ` (${verifiedInvite.invitedBy.staff_code})`
                : ""}
              {verifiedInvite.expiresAt
                ? ` · Expires ${new Date(verifiedInvite.expiresAt).toLocaleString()}`
                : ""}
            </p>
          ) : null}
        </div>
      ) : null}

      {lookupError ? (
        <div
          role="alert"
          data-testid="invite-lookup-error"
          className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-950"
        >
          {lookupError}
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          data-testid="invite-submit-error"
          className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
        >
          {error}
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="mt-5 space-y-3.5">
        {/* Token + Verify & Auto-Fill Fallback */}
        <div>
          <label htmlFor="inv-token" className="block text-xs font-semibold text-slate-800">
            Invitation Token *
          </label>
          <div className="mt-1.5 flex gap-2">
            <div className="relative flex-1">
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
                onChange={(e) => {
                  setToken(e.target.value);
                  if (verifiedInvite) setVerifiedInvite(null);
                }}
                className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white pl-10 pr-3.5 font-mono text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0B3AE6] focus:outline-none focus:ring-2 focus:ring-[#0B3AE6]/15"
              />
            </div>
            <button
              id="inv-verify-token-btn"
              type="button"
              disabled={verifying || !token.trim()}
              onClick={() => void verifyAndPrefill(token, email)}
              className="min-h-[46px] shrink-0 rounded-xl border border-slate-300 bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-45"
            >
              {verifying ? "Verifying..." : "Verify Token"}
            </button>
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            Paste your token and click <strong>Verify Token</strong> to auto-load your admin-assigned account details.
          </p>
        </div>

        <div>
          <label htmlFor="inv-email" className="block text-xs font-semibold text-slate-800">
            Invited Work Email * {verifiedInvite ? "(Locked to invitation)" : ""}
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
              readOnly={Boolean(verifiedInvite)}
              placeholder="operator@company.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={`w-full min-h-[46px] rounded-xl border border-slate-300 pl-10 pr-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0B3AE6] focus:outline-none focus:ring-2 focus:ring-[#0B3AE6]/15 ${
                verifiedInvite ? "bg-slate-100 text-slate-700 cursor-not-allowed" : "bg-white"
              }`}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="inv-staff-code" className="block text-xs font-semibold text-slate-800">
              User / Staff ID *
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

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="inv-phone" className="block text-xs font-semibold text-slate-800">
              Phone Number
            </label>
            <div className="relative mt-1.5">
              <Phone
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              />
              <input
                id="inv-phone"
                type="tel"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                placeholder="+91 9876543210"
                className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900"
              />
            </div>
          </div>

          <div>
            <label htmlFor="inv-personal-email" className="block text-xs font-semibold text-slate-800">
              Personal Email (Optional)
            </label>
            <div className="relative mt-1.5">
              <Mail
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              />
              <input
                id="inv-personal-email"
                type="email"
                value={personalEmail}
                onChange={(e) => setPersonalEmail(e.target.value)}
                placeholder="personal@gmail.com"
                className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900"
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="inv-birth-date" className="block text-xs font-semibold text-slate-800">
              Date of Birth (Optional)
            </label>
            <div className="relative mt-1.5">
              <Calendar
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              />
              <input
                id="inv-birth-date"
                type="date"
                value={birthDate}
                onChange={(e) => setBirthDate(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900"
              />
            </div>
          </div>

          <div>
            <label htmlFor="inv-address" className="block text-xs font-semibold text-slate-800">
              Address (Optional)
            </label>
            <div className="relative mt-1.5">
              <MapPin
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              />
              <input
                id="inv-address"
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Office / Residential address"
                className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900"
              />
            </div>
          </div>
        </div>

        {verifiedInvite ? (
          <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <ShieldCheck className="h-4 w-4 text-teal-600" />
              Role Assigned by Administrator
            </span>
            <span className="font-bold text-slate-900">{verifiedInvite.assignedRoleLabel}</span>
          </div>
        ) : null}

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
          className="flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#6366F1] to-[#06B6D4] px-4 text-sm font-semibold text-white shadow-[0_8px_22px_-8px_rgba(99,102,241,0.6)] transition-all hover:opacity-95 focus:outline-none focus:ring-2 focus:ring-[#6366F1]/40 disabled:opacity-60"
        >
          <span>{loading ? "Activating..." : "Activate Account"}</span>
          {!loading ? <ArrowRight className="h-4 w-4" /> : null}
        </button>
      </form>

      <div className="mt-6 border-t border-slate-200 dark:border-white/8 pt-4 text-center text-xs text-slate-500 dark:text-[#A1A1AA]">
        Already activated?{" "}
        <Link
          href="/login"
          className="font-semibold text-[#6366F1] dark:text-cyan-400 hover:underline"
        >
          Sign in
        </Link>
      </div>
    </AuthBackdropShell>
  );
}

export default function AcceptInvitePage() {
  return (
    <Suspense fallback={<div className="min-h-screen auth-glass-backdrop" />}>
      <AcceptInviteInner />
    </Suspense>
  );
}
