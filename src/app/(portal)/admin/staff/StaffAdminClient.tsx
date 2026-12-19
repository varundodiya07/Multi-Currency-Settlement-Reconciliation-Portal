"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  UserPlus,
  Copy,
  Check,
  KeyRound,
  Edit3,
  MailCheck,
  ShieldCheck,
  ShieldOff,
  Smartphone,
  Trash2,
  X,
} from "lucide-react";
import { adminFetch } from "@/lib/client/admin-approval";
import { formatDisplayDateTime } from "@/lib/domain/time";
import { TotpQrCard } from "@/components/auth/TotpQrCard";
import { ErrorBanner, LoadingPanel } from "@/components/StateViews";
import { StatusBadge } from "@/components/StatusBadge";

interface StaffUserRow {
  id: string;
  email: string;
  personal_email?: string;
  full_name: string;
  role: "admin" | "staff";
  is_active: boolean;
  is_main_admin: boolean;
  staff_code: string | null;
  phone_number: string;
  address: string;
  govt_id_masked: string;
  birth_date: string | null;
  disabled_at: string | null;
  created_at: string;
  invite_pending: boolean;
  totp_enabled?: boolean;
  totp_enforced?: boolean;
}

export function StaffAdminClient({
  currentUserId,
  currentUserIsMainAdmin,
}: {
  currentUserId: string;
  currentUserIsMainAdmin: boolean;
}) {
  const router = useRouter();
  const [users, setUsers] = useState<StaffUserRow[]>([]);
  const [mainAdminTotpEnabled, setMainAdminTotpEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Invite form (Staff requires: Email, Full Name, Staff ID + Password on activation; optional details supported)
  const [staffCode, setStaffCode] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [personalEmail, setPersonalEmail] = useState("");
  const [role, setRole] = useState<"staff" | "admin">("staff");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [address, setAddress] = useState("");
  const [govtId, setGovtId] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [inviteAdminPass, setInviteAdminPass] = useState("");
  const [inviteMasterPin, setInviteMasterPin] = useState("");
  const [inviteAuthCode, setInviteAuthCode] = useState("");
  const [inviting, setInviting] = useState(false);

  const [createdInviteLink, setCreatedInviteLink] = useState<string | null>(null);
  const [createdLinkLabel, setCreatedLinkLabel] = useState("One-Time Invitation Link Created");
  const [copiedInvite, setCopiedInvite] = useState(false);

  // Profile Edit Drawer/Row
  const [editingUser, setEditingUser] = useState<StaffUserRow | null>(null);
  const [editNameVal, setEditNameVal] = useState("");
  const [editCodeVal, setEditCodeVal] = useState("");
  const [editPersonalEmailVal, setEditPersonalEmailVal] = useState("");
  const [editPhoneVal, setEditPhoneVal] = useState("");
  const [editAddressVal, setEditAddressVal] = useState("");
  const [editBirthDateVal, setEditBirthDateVal] = useState("");
  const [editGovtIdVal, setEditGovtIdVal] = useState("");

  // Main Admin Email Change Modal (3-Factor Verified: Login Password + 10-Digit PIN + Authenticator Code)
  const [emailTarget, setEmailTarget] = useState<StaffUserRow | null>(null);
  const [newEmailVal, setNewEmailVal] = useState("");
  const [emailPass, setEmailPass] = useState("");
  const [emailPin, setEmailPin] = useState("");
  const [emailTotp, setEmailTotp] = useState("");
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  // Strict 3-Factor Staff -> Admin Promotion Modal (Main Admin only)
  const [promoteTarget, setPromoteTarget] = useState<StaffUserRow | null>(null);
  const [promoPass, setPromoPass] = useState("");
  const [promoPin, setPromoPin] = useState("");
  const [promoTotp, setPromoTotp] = useState("");
  const [promoBusy, setPromoBusy] = useState(false);
  const [promoError, setPromoError] = useState<string | null>(null);

  const [busyId, setBusyId] = useState<string | null>(null);

  // Admin / Super Admin Managing Staff (or Promoted Admin) Google Authenticator Modal
  const [authTarget, setAuthTarget] = useState<StaffUserRow | null>(null);
  const [authQrSecret, setAuthQrSecret] = useState<string | null>(null);
  const [authQrUri, setAuthQrUri] = useState<string | null>(null);
  const [authVerifyCode, setAuthVerifyCode] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch("/api/admin/staff", { cache: "no-store" });
      const json = (await res.json()) as {
        users?: StaffUserRow[];
        mainAdminTotpEnabled?: boolean;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || "Failed to load staff");
      setUsers(json.users ?? []);
      setMainAdminTotpEnabled(Boolean(json.mainAdminTotpEnabled));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load staff");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setInviting(true);
    setError(null);
    setCreatedInviteLink(null);
    try {
      const res = await adminFetch("/api/admin/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          staffCode,
          email,
          personalEmail,
          fullName,
          role,
          phoneNumber,
          address,
          govtId,
          birthDate,
          ...(role === "admin"
            ? {
                adminPassword: inviteAdminPass,
                masterResetPin: inviteMasterPin,
                authenticatorCode: inviteAuthCode,
              }
            : {}),
        }),
      });
      const json = (await res.json()) as {
        invitePath?: string;
        inviteUrl?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || "Invite failed");

      const link = json.inviteUrl
        ? json.inviteUrl
        : json.invitePath
        ? `${window.location.origin}${json.invitePath}`
        : null;
      setCreatedLinkLabel("One-Time Invitation Link Created");
      setCreatedInviteLink(link);
      setStaffCode("");
      setEmail("");
      setPersonalEmail("");
      setFullName("");
      setPhoneNumber("");
      setAddress("");
      setGovtId("");
      setBirthDate("");
      setInviteAdminPass("");
      setInviteMasterPin("");
      setInviteAuthCode("");
      setRole("staff");
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invite failed");
    } finally {
      setInviting(false);
    }
  };

  const toggleActive = async (u: StaffUserRow) => {
    setError(null);
    setBusyId(u.id);
    try {
      const res = await adminFetch(`/api/admin/staff/${u.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !u.is_active }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Update failed");
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Update failed");
    } finally {
      setBusyId(null);
    }
  };

  const handleRoleAction = async (u: StaffUserRow) => {
    setError(null);
    if (u.role === "staff") {
      setPromoteTarget(u);
      setPromoPass("");
      setPromoPin("");
      setPromoTotp("");
      setPromoError(null);
      return;
    }

    // Demoting a Promoted Admin -> Staff
    setBusyId(u.id);
    try {
      const res = await adminFetch(`/api/admin/staff/${u.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: "staff" }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Role update failed");
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Role update failed");
    } finally {
      setBusyId(null);
    }
  };

  const submitPromotion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!promoteTarget) return;
    setPromoBusy(true);
    setPromoError(null);
    try {
      const res = await fetch(`/api/admin/staff/${promoteTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          role: "admin",
          adminPassword: promoPass,
          masterResetPin: promoPin,
          authenticatorCode: promoTotp,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Promotion authorization failed");
      setPromoteTarget(null);
      await loadUsers();
    } catch (err) {
      setPromoError(err instanceof Error ? err.message : "Promotion failed");
    } finally {
      setPromoBusy(false);
    }
  };

  const openEditProfile = (u: StaffUserRow) => {
    setEditingUser(u);
    setEditNameVal(u.full_name);
    setEditCodeVal(u.staff_code ?? "");
    setEditPersonalEmailVal(u.personal_email ?? "");
    setEditPhoneVal(u.phone_number ?? "");
    setEditAddressVal(u.address ?? "");
    setEditBirthDateVal(u.birth_date ?? "");
    setEditGovtIdVal("");
  };

  const saveEditProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setBusyId(editingUser.id);
    setError(null);
    try {
      const res = await adminFetch(`/api/admin/staff/${editingUser.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: editNameVal,
          staffCode: editCodeVal || undefined,
          personalEmail: editPersonalEmailVal,
          phoneNumber: editPhoneVal,
          address: editAddressVal,
          birthDate: editBirthDateVal,
          ...(editGovtIdVal.trim() ? { govtId: editGovtIdVal.trim() } : {}),
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Profile update failed");
      setEditingUser(null);
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Profile update failed");
    } finally {
      setBusyId(null);
    }
  };

  const submitMainAdminEmailChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!emailTarget) return;
    setEmailBusy(true);
    setEmailError(null);
    setActionMsg(null);
    try {
      const res = await fetch(`/api/admin/staff/${emailTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          newEmail: newEmailVal,
          adminPassword: emailPass,
          masterResetPin: emailPin,
          authenticatorCode: emailTotp,
        }),
      });
      const json = (await res.json()) as { error?: string; user?: { email?: string } };
      if (!res.ok) throw new Error(json.error || "Failed to update Main Admin email");
      setEmailTarget(null);
      setActionMsg(`Main Admin login email updated to ${json.user?.email ?? newEmailVal}.`);
      await loadUsers();
      router.refresh();
    } catch (err) {
      setEmailError(err instanceof Error ? err.message : "Failed to update email");
    } finally {
      setEmailBusy(false);
    }
  };

  const issueResetOrInviteLink = async (u: StaffUserRow) => {
    setBusyId(u.id);
    setError(null);
    setCreatedInviteLink(null);
    try {
      const res = await adminFetch(`/api/admin/staff/${u.id}/reset-link`, {
        method: "POST",
      });
      const json = (await res.json()) as {
        invitePath?: string;
        inviteUrl?: string;
        kind?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || "Unable to issue link");
      const link = json.inviteUrl
        ? json.inviteUrl
        : json.invitePath
        ? `${window.location.origin}${json.invitePath}`
        : null;
      setCreatedLinkLabel(
        json.kind === "invite_reissued"
          ? `Fresh One-Time Invite Link Created for ${u.email}`
          : `One-Time Password Reset Link Created for ${u.email}`
      );
      setCreatedInviteLink(link);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate link");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wider text-teal-700">
          Admin Account Menu
        </p>
        <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">
          Staff &amp; Admin Governance Directory
        </h1>
        <p className="mt-0.5 text-xs text-slate-500">
          Staff onboarding requires only Email, Password, Staff ID, and Staff Full Name (optional personal info supported). Promoting Staff to Admin strictly requires Main Admin Login Password + 10-Digit Master PIN + Main Admin 6-Digit Authenticator Code.
        </p>
      </div>

      {error ? <ErrorBanner message={error} onRetry={loadUsers} /> : null}
      {actionMsg ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-900">
          {actionMsg}
        </div>
      ) : null}

      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
        <h2 className="text-sm font-bold text-slate-900">Invite New Staff / Operator</h2>
        <form onSubmit={handleInvite} className="mt-3 space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <div>
              <label htmlFor="st-code" className="block text-xs font-semibold text-slate-700">
                Staff ID *
              </label>
              <input
                id="st-code"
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
              <label htmlFor="st-name" className="block text-xs font-semibold text-slate-700">
                Staff Full Name *
              </label>
              <input
                id="st-name"
                type="text"
                required
                minLength={2}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Operator Name"
                className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="st-email" className="block text-xs font-semibold text-slate-700">
                Email Address *
              </label>
              <input
                id="st-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="staff@company.internal"
                className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="st-role" className="block text-xs font-semibold text-slate-700">
                Initial Role
              </label>
              <select
                id="st-role"
                value={role}
                onChange={(e) => setRole(e.target.value as "staff" | "admin")}
                className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
              >
                <option value="staff">Staff / Operator</option>
                {currentUserIsMainAdmin ? (
                  <option value="admin">Administrator (Main Admin Verify)</option>
                ) : null}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5 text-xs">
            <div>
              <label htmlFor="st-personal-email" className="block text-xs font-semibold text-slate-700">
                Personal Email (Optional)
              </label>
              <input
                id="st-personal-email"
                type="email"
                value={personalEmail}
                onChange={(e) => setPersonalEmail(e.target.value)}
                placeholder="personal@gmail.com"
                className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 px-3"
              />
            </div>
            <div>
              <label htmlFor="st-phone" className="block text-xs font-semibold text-slate-700">
                Phone Number (Optional)
              </label>
              <input
                id="st-phone"
                type="tel"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                placeholder="+91 9876543210"
                className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 px-3"
              />
            </div>
            <div>
              <label htmlFor="st-govt-id" className="block text-xs font-semibold text-slate-700">
                Govt ID (Optional)
              </label>
              <input
                id="st-govt-id"
                type="text"
                value={govtId}
                onChange={(e) => setGovtId(e.target.value)}
                placeholder="PAN / Aadhaar / Passport"
                className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 px-3"
              />
            </div>
            <div>
              <label htmlFor="st-birth-date" className="block text-xs font-semibold text-slate-700">
                Date of Birth (Optional)
              </label>
              <input
                id="st-birth-date"
                type="date"
                value={birthDate}
                onChange={(e) => setBirthDate(e.target.value)}
                className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 px-3"
              />
            </div>
            <div>
              <label htmlFor="st-address" className="block text-xs font-semibold text-slate-700">
                Address (Optional)
              </label>
              <input
                id="st-address"
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Residential / Office address"
                className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 px-3"
              />
            </div>
          </div>

          {role === "admin" && currentUserIsMainAdmin ? (
            <div className="grid grid-cols-1 gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3 sm:grid-cols-3 text-xs">
              <input
                type="password"
                required
                value={inviteAdminPass}
                onChange={(e) => setInviteAdminPass(e.target.value)}
                placeholder="Main Admin Login Password"
                className="min-h-[40px] rounded-lg border border-amber-300 bg-white px-3"
              />
              <input
                type="password"
                inputMode="numeric"
                pattern="[0-9]{10}"
                maxLength={10}
                required
                value={inviteMasterPin}
                onChange={(e) => setInviteMasterPin(e.target.value.replace(/\D/g, "").slice(0, 10))}
                placeholder="Main Admin 10-Digit PIN"
                className="min-h-[40px] rounded-lg border border-amber-300 bg-white px-3 font-mono"
              />
              {mainAdminTotpEnabled ? (
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                  value={inviteAuthCode}
                  onChange={(e) => setInviteAuthCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="Main Admin 6-Digit Auth Code"
                  className="min-h-[40px] rounded-lg border border-amber-300 bg-white px-3 font-mono"
                />
              ) : null}
            </div>
          ) : null}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={inviting}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-teal-600 px-5 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
            >
              <UserPlus className="h-4 w-4" />
              {inviting ? "Creating Invite..." : "Generate One-Time Invite"}
            </button>
          </div>
        </form>

        {createdInviteLink ? (
          <div className="mt-4 rounded-xl border border-teal-200 bg-teal-50 p-3 text-xs text-teal-950">
            <p className="font-semibold">
              {createdLinkLabel} (share securely; never stored in logs):
            </p>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <code
                data-testid="generated-invite-link"
                className="flex-1 break-all rounded bg-white px-2.5 py-1.5 text-[11px] border border-teal-200"
              >
                {createdInviteLink}
              </code>
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(createdInviteLink);
                  setCopiedInvite(true);
                  setTimeout(() => setCopiedInvite(false), 2000);
                }}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-teal-700 px-3 font-semibold text-white"
              >
                {copiedInvite ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedInvite ? "Copied" : "Copy"}
              </button>
            </div>
          </div>
        ) : null}
      </section>

      {loading ? (
        <LoadingPanel label="Loading team accounts..." />
      ) : (
        <section id="governance-roles" className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
          <div className="divide-y divide-slate-200">
            {users.map((u) => {
              const canEditRow = u.is_main_admin ? currentUserIsMainAdmin && u.id === currentUserId : true;
              return (
                <div
                  key={u.id}
                  className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-slate-900">{u.full_name}</span>
                      {u.is_main_admin ? (
                        <span className="rounded bg-amber-500 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-950">
                          Main Admin (Owner)
                        </span>
                      ) : (
                        <span className="rounded bg-slate-900 px-2 py-0.5 text-[10px] font-bold uppercase text-teal-300">
                          {u.role === "admin" ? "Promoted Admin" : "staff"}
                        </span>
                      )}
                      {u.staff_code ? (
                        <span className="rounded border border-slate-300 bg-slate-50 px-2 py-0.5 font-mono text-[10px] font-bold text-slate-700">
                          ID: {u.staff_code}
                        </span>
                      ) : null}
                      <StatusBadge value={u.is_active ? "active" : "inactive"} />
                      <span
                        className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                          u.totp_enabled
                            ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                            : u.totp_enforced
                            ? "bg-amber-50 text-amber-900 border border-amber-200"
                            : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        {u.totp_enabled
                          ? "2FA Enabled"
                          : u.totp_enforced
                          ? "2FA Required Next Login"
                          : "2FA Off (Password Only)"}
                      </span>
                      {u.invite_pending ? <StatusBadge value="pending" label="Invite Pending" /> : null}
                    </div>

                    <p className="text-xs text-slate-600">
                      {u.email}
                      {u.personal_email ? ` · Personal: ${u.personal_email}` : ""}
                      {u.phone_number ? ` · Phone: ${u.phone_number}` : ""}
                      {u.birth_date ? ` · Date of Birth: ${u.birth_date}` : ""}
                      {u.govt_id_masked ? ` · Govt ID: ${u.govt_id_masked}` : ""}
                      {!u.is_active && u.disabled_at
                        ? ` · Disabled ${formatDisplayDateTime(u.disabled_at)}`
                        : ""}
                    </p>
                    {u.address ? (
                      <p className="text-[11px] text-slate-500">Address: {u.address}</p>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={!canEditRow}
                      onClick={() => openEditProfile(u)}
                      className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      Edit Profile
                    </button>
                    {u.is_main_admin && currentUserIsMainAdmin && u.id === currentUserId ? (
                      <button
                        type="button"
                        onClick={() => {
                          setEmailTarget(u);
                          setNewEmailVal("");
                          setEmailPass("");
                          setEmailPin("");
                          setEmailTotp("");
                          setEmailError(null);
                        }}
                        className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-950 hover:bg-amber-100"
                      >
                        <MailCheck className="h-3.5 w-3.5 text-amber-700" />
                        Change Main Admin Email
                      </button>
                    ) : null}
                    {u.is_active && (!u.is_main_admin || u.id === currentUserId) ? (
                      <button
                        type="button"
                        disabled={busyId === u.id}
                        onClick={() => issueResetOrInviteLink(u)}
                        className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-teal-300 bg-teal-50 px-3 text-xs font-semibold text-teal-900 hover:bg-teal-100 disabled:opacity-40"
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                        {u.invite_pending ? "Regenerate Invite" : "Reset Password Link"}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={
                        u.is_main_admin ||
                        u.id === currentUserId ||
                        busyId === u.id ||
                        (u.role === "staff" && !currentUserIsMainAdmin)
                      }
                      onClick={() => handleRoleAction(u)}
                      className="min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      Switch to {u.role === "admin" ? "Staff" : "Admin"}
                    </button>
                    <button
                      type="button"
                      disabled={u.is_main_admin || u.id === currentUserId || busyId === u.id}
                      onClick={() => toggleActive(u)}
                      className={`min-h-[40px] rounded-lg px-3 text-xs font-semibold disabled:opacity-40 ${
                        u.is_active
                          ? "border border-rose-300 bg-rose-50 text-rose-800 hover:bg-rose-100"
                          : "bg-teal-600 text-white hover:bg-teal-700"
                      }`}
                    >
                      {u.is_active ? "Disable Access" : "Recover Access"}
                    </button>
                    {!u.is_main_admin &&
                    u.id !== currentUserId &&
                    (u.role === "staff" || currentUserIsMainAdmin) ? (
                      <>
                        {!u.totp_enabled ? (
                          <button
                            type="button"
                            disabled={busyId === u.id}
                            onClick={() => {
                              setAuthTarget(u);
                              setAuthQrSecret(null);
                              setAuthQrUri(null);
                              setAuthVerifyCode("");
                              setAuthError(null);
                            }}
                            className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-teal-300 bg-teal-50 px-3 text-xs font-semibold text-teal-900 hover:bg-teal-100 disabled:opacity-40"
                          >
                            <Smartphone className="h-3.5 w-3.5" />
                            Enable 2FA
                          </button>
                        ) : null}
                        {u.totp_enabled || u.totp_enforced ? (
                          <button
                            type="button"
                            disabled={busyId === u.id}
                            onClick={async () => {
                              setBusyId(u.id);
                              setError(null);
                              setActionMsg(null);
                              try {
                                const res = await fetch("/api/auth/2fa", {
                                  method: "POST",
                                  headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({ action: "disable_totp", targetUserId: u.id }),
                                });
                                const j = (await res.json()) as { error?: string };
                                if (!res.ok) throw new Error(j.error || "Failed to disable 2FA");
                                setActionMsg(`Google Authenticator disabled for ${u.email} (Password-only login active).`);
                                await loadUsers();
                              } catch (err) {
                                setError(err instanceof Error ? err.message : "Failed to disable 2FA");
                              } finally {
                                setBusyId(null);
                              }
                            }}
                            className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-40"
                          >
                            <ShieldOff className="h-3.5 w-3.5" />
                            Disable 2FA
                          </button>
                        ) : null}
                      </>
                    ) : null}
                    <button
                      type="button"
                      disabled={u.is_main_admin || u.id === currentUserId || busyId === u.id}
                      onClick={async () => {
                        setBusyId(u.id);
                        setError(null);
                        try {
                          const res = await adminFetch(`/api/admin/staff/${encodeURIComponent(u.id)}`, {
                            method: "DELETE",
                          });
                          const j = (await res.json()) as { error?: string };
                          if (!res.ok) throw new Error(j.error || "Delete failed");
                          await loadUsers();
                        } catch (err) {
                          setError(err instanceof Error ? err.message : "Delete failed");
                        } finally {
                          setBusyId(null);
                        }
                      }}
                      className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Edit User Profile Modal */}
      {editingUser ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Edit User Profile"
        >
          <form
            onSubmit={saveEditProfile}
            className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-2xl space-y-3 text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-base font-bold text-slate-900">
                Edit Profile — {editingUser.email}
              </h2>
              <button
                type="button"
                aria-label="Close edit profile"
                onClick={() => setEditingUser(null)}
                className="text-slate-500 hover:text-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block font-semibold text-slate-700">Full Name *</label>
                <input
                  type="text"
                  required
                  minLength={2}
                  value={editNameVal}
                  onChange={(e) => setEditNameVal(e.target.value)}
                  className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 px-3"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700">Staff / Admin ID *</label>
                <input
                  type="text"
                  required
                  minLength={2}
                  value={editCodeVal}
                  onChange={(e) => setEditCodeVal(e.target.value.toUpperCase())}
                  className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 px-3 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700">Personal Email (Optional)</label>
                <input
                  id="edit-personal-email"
                  type="email"
                  value={editPersonalEmailVal}
                  onChange={(e) => setEditPersonalEmailVal(e.target.value)}
                  placeholder="personal@gmail.com"
                  className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 px-3"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700">Phone Number (Optional)</label>
                <input
                  type="tel"
                  value={editPhoneVal}
                  onChange={(e) => setEditPhoneVal(e.target.value)}
                  className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 px-3"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700">Date of Birth (Optional)</label>
                <input
                  type="date"
                  value={editBirthDateVal}
                  onChange={(e) => setEditBirthDateVal(e.target.value)}
                  className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 px-3"
                />
              </div>
            </div>
            <div>
              <label className="block font-semibold text-slate-700">
                New Government ID (leave blank to keep existing {editingUser.govt_id_masked || "none"})
              </label>
              <input
                type="text"
                value={editGovtIdVal}
                onChange={(e) => setEditGovtIdVal(e.target.value)}
                placeholder="Update Govt ID..."
                className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 px-3"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700">Residential / Business Address</label>
              <input
                type="text"
                value={editAddressVal}
                onChange={(e) => setEditAddressVal(e.target.value)}
                className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 px-3"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="min-h-[40px] rounded-xl border border-slate-300 px-4 font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId === editingUser.id}
                className="min-h-[40px] rounded-xl bg-teal-600 px-4 font-bold text-white hover:bg-teal-700"
              >
                Save Profile
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Main Admin 3-Credential Verification Modal for Promoting Staff -> Admin */}
      {promoteTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Promote Staff to Admin Authorization"
        >
          <form
            onSubmit={submitPromotion}
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl space-y-3.5 text-xs"
          >
            <div className="flex items-start justify-between border-b border-slate-200 pb-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-amber-700">
                  Main Admin Escalation Control
                </p>
                <h2 className="inline-flex items-center gap-1.5 text-base font-bold text-slate-900">
                  <ShieldCheck className="h-4 w-4 text-teal-700" />
                  Promote {promoteTarget.full_name} to Admin
                </h2>
              </div>
              <button
                type="button"
                aria-label="Cancel Promotion"
                onClick={() => setPromoteTarget(null)}
                className="text-slate-500 hover:text-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-950">
              Promoting Staff to Administrator requires all three Main Admin keys: your <strong>Login Password</strong>, your <strong>10-Digit Master Setup PIN</strong>, and your <strong>6-Digit Authenticator App Code</strong>. Sensitive Admin actions for promoted Admins remain governed by your Main Admin Authenticator App.
            </p>
            {promoError ? (
              <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 font-medium text-rose-800">
                {promoError}
              </div>
            ) : null}
            <div>
              <label htmlFor="promo-admin-pass" className="block font-semibold text-slate-700">
                Main Admin Login Password *
              </label>
              <input
                id="promo-admin-pass"
                type="password"
                required
                value={promoPass}
                onChange={(e) => setPromoPass(e.target.value)}
                className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="promo-master-pin" className="block font-semibold text-slate-700">
                Main Admin 10-Digit Master Setup PIN *
              </label>
              <input
                id="promo-master-pin"
                type="password"
                inputMode="numeric"
                pattern="[0-9]{10}"
                minLength={10}
                maxLength={10}
                required
                value={promoPin}
                onChange={(e) => setPromoPin(e.target.value.replace(/\D/g, "").slice(0, 10))}
                placeholder="10-digit PIN"
                className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 px-3 font-mono text-sm"
              />
            </div>
            {mainAdminTotpEnabled ? (
              <div>
                <label htmlFor="promo-auth-code" className="block font-semibold text-slate-700">
                  Main Admin 6-Digit Authenticator App Code *
                </label>
                <input
                  id="promo-auth-code"
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  minLength={6}
                  maxLength={6}
                  required
                  value={promoTotp}
                  onChange={(e) => setPromoTotp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="6-digit live code"
                  className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 px-3 font-mono text-sm"
                />
              </div>
            ) : null}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPromoteTarget(null)}
                className="min-h-[40px] rounded-xl border border-slate-300 px-4 font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  promoBusy ||
                  !promoPass ||
                  promoPin.length !== 10 ||
                  (mainAdminTotpEnabled && promoTotp.length !== 6)
                }
                className="min-h-[40px] rounded-xl bg-teal-600 px-4 font-bold text-white hover:bg-teal-700 disabled:opacity-40"
              >
                {promoBusy ? "Verifying..." : "Verify & Promote to Admin"}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Main Admin 3-Factor Email Change Modal (Password + 10-Digit PIN + Authenticator Code) */}
      {emailTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Change Main Admin Email Authorization"
        >
          <form
            onSubmit={submitMainAdminEmailChange}
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl space-y-3.5 text-xs"
          >
            <div className="flex items-start justify-between border-b border-slate-200 pb-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-amber-700">
                  3-Factor Identity Verification
                </p>
                <h2 className="inline-flex items-center gap-1.5 text-base font-bold text-slate-900">
                  <MailCheck className="h-4 w-4 text-teal-700" />
                  Change Main Admin Login Email
                </h2>
              </div>
              <button
                type="button"
                aria-label="Cancel Email Change"
                onClick={() => setEmailTarget(null)}
                className="text-slate-500 hover:text-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-950">
              Current email: <strong className="font-mono">{emailTarget.email}</strong>. Updating your Main Admin login email requires your <strong>Login Password</strong>, your <strong>10-Digit Master PIN</strong>, and your <strong>6-Digit Authenticator App Code</strong>.
            </p>
            {emailError ? (
              <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 font-medium text-rose-800">
                {emailError}
              </div>
            ) : null}
            <div>
              <label htmlFor="change-email-new" className="block font-semibold text-slate-700">
                New Main Admin Login Email *
              </label>
              <input
                id="change-email-new"
                type="email"
                required
                value={newEmailVal}
                onChange={(e) => setNewEmailVal(e.target.value)}
                placeholder="new.admin@company.com"
                className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="change-email-pass" className="block font-semibold text-slate-700">
                Current Main Admin Password *
              </label>
              <input
                id="change-email-pass"
                type="password"
                required
                value={emailPass}
                onChange={(e) => setEmailPass(e.target.value)}
                className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="change-email-pin" className="block font-semibold text-slate-700">
                10-Digit Master Security PIN *
              </label>
              <input
                id="change-email-pin"
                type="password"
                inputMode="numeric"
                pattern="[0-9]{10}"
                minLength={10}
                maxLength={10}
                required
                value={emailPin}
                onChange={(e) => setEmailPin(e.target.value.replace(/\D/g, "").slice(0, 10))}
                placeholder="10-digit PIN"
                className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 px-3 font-mono text-sm"
              />
            </div>
            {mainAdminTotpEnabled ? (
              <div>
                <label htmlFor="change-email-totp" className="block font-semibold text-slate-700">
                  Live 6-Digit Authenticator App Code *
                </label>
                <input
                  id="change-email-totp"
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  minLength={6}
                  maxLength={6}
                  required
                  value={emailTotp}
                  onChange={(e) => setEmailTotp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="6-digit Authenticator code"
                  className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 px-3 font-mono text-sm"
                />
              </div>
            ) : null}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEmailTarget(null)}
                className="min-h-[40px] rounded-xl border border-slate-300 px-4 font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  emailBusy ||
                  !newEmailVal ||
                  !emailPass ||
                  emailPin.length !== 10 ||
                  (mainAdminTotpEnabled && emailTotp.length !== 6)
                }
                className="min-h-[40px] rounded-xl bg-teal-600 px-4 font-bold text-white hover:bg-teal-700 disabled:opacity-40"
              >
                {emailBusy ? "Verifying..." : "Verify & Update Main Email"}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Admin / Super Admin Enable Staff Google Authenticator Modal */}
      {authTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Enable User Google Authenticator"
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl space-y-3.5 text-xs">
            <div className="flex items-start justify-between border-b border-slate-200 pb-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-teal-700">
                  Google Authenticator 2FA Control
                </p>
                <h2 className="text-base font-bold text-slate-900">
                  Enable 2FA — {authTarget.full_name}
                </h2>
                <p className="text-[11px] text-slate-500">{authTarget.email}</p>
              </div>
              <button
                type="button"
                aria-label="Close Staff 2FA dialog"
                onClick={() => setAuthTarget(null)}
                className="text-slate-500 hover:text-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {authError ? (
              <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 font-medium text-rose-800">
                {authError}
              </div>
            ) : null}

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
              <p className="font-semibold text-slate-900">Option 1: Require Setup on User&apos;s Next Login</p>
              <p className="text-[11px] text-slate-600">
                Forces this account to scan a Google Authenticator QR code immediately when they sign in next.
              </p>
              <button
                type="button"
                disabled={authBusy}
                onClick={async () => {
                  setAuthBusy(true);
                  setAuthError(null);
                  try {
                    const res = await fetch("/api/auth/2fa", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ action: "enforce_totp", targetUserId: authTarget.id }),
                    });
                    const j = (await res.json()) as { error?: string };
                    if (!res.ok) throw new Error(j.error || "Failed to require 2FA");
                    setActionMsg(`2FA required on next login for ${authTarget.email}.`);
                    setAuthTarget(null);
                    await loadUsers();
                  } catch (err) {
                    setAuthError(err instanceof Error ? err.message : "Failed to enforce 2FA");
                  } finally {
                    setAuthBusy(false);
                  }
                }}
                className="min-h-[38px] rounded-lg bg-slate-900 px-3.5 font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {authBusy ? "Saving..." : "Require 2FA on Next Login"}
              </button>
            </div>

            <div className="rounded-xl border border-teal-200 bg-teal-50/50 p-3 space-y-2.5">
              <p className="font-semibold text-slate-900">Option 2: Pair QR Code Now</p>
              {!authQrSecret ? (
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={async () => {
                    setAuthBusy(true);
                    setAuthError(null);
                    try {
                      const res = await fetch("/api/auth/2fa", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ action: "begin_totp", targetUserId: authTarget.id }),
                      });
                      const j = (await res.json()) as { secret?: string; otpauthUri?: string; error?: string };
                      if (!res.ok || !j.secret) throw new Error(j.error || "Failed to generate QR");
                      setAuthQrSecret(j.secret);
                      setAuthQrUri(j.otpauthUri || null);
                    } catch (err) {
                      setAuthError(err instanceof Error ? err.message : "Failed to generate QR");
                    } finally {
                      setAuthBusy(false);
                    }
                  }}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
                >
                  <Smartphone className="h-3.5 w-3.5" />
                  Generate QR Code for User
                </button>
              ) : (
                <form
                  className="space-y-2.5"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setAuthBusy(true);
                    setAuthError(null);
                    try {
                      const res = await fetch("/api/auth/2fa", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          action: "confirm_totp",
                          targetUserId: authTarget.id,
                          code: authVerifyCode,
                        }),
                      });
                      const j = (await res.json()) as { error?: string };
                      if (!res.ok) throw new Error(j.error || "Invalid 6-digit code");
                      setActionMsg(`Google Authenticator enabled and verified for ${authTarget.email}.`);
                      setAuthTarget(null);
                      await loadUsers();
                    } catch (err) {
                      setAuthError(err instanceof Error ? err.message : "Verification failed");
                    } finally {
                      setAuthBusy(false);
                    }
                  }}
                >
                  <TotpQrCard
                    secret={authQrSecret}
                    otpauthUri={authQrUri}
                    secretTestId="staff-manage-totp-secret"
                  />
                  <div className="flex gap-2">
                    <input
                      id="staff-manage-totp-code"
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]{6}"
                      minLength={6}
                      maxLength={6}
                      required
                      value={authVerifyCode}
                      onChange={(e) => setAuthVerifyCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                      placeholder="Enter 6-digit code"
                      className="flex-1 min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 font-mono"
                    />
                    <button
                      type="submit"
                      disabled={authBusy || authVerifyCode.length !== 6}
                      className="min-h-[38px] rounded-lg bg-teal-600 px-3.5 font-semibold text-white hover:bg-teal-700 disabled:opacity-40"
                    >
                      Verify &amp; Enable
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
