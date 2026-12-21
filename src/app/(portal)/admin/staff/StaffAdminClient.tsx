"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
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
  RefreshCw,
  Send,
  Ban,
  GitBranch,
  Clock,
} from "lucide-react";
import { adminFetch } from "@/lib/client/admin-approval";
import {
  invalidateFastCache,
  readFastCache,
  writeFastCache,
} from "@/lib/client/fast-cache";
import { broadcastPortalSync } from "@/lib/client/use-realtime";
import {
  DEFAULT_TIER_PANELS,
  DEFAULT_TIER_PERMISSIONS,
  PORTAL_PANEL_DEFINITIONS,
  normalizeAllowedPanels,
  normalizePermissions,
  PERMISSION_DEFINITIONS,
  type AccountTier,
  type PortalPanelId,
  type UserPermissions,
} from "@/lib/domain/permissions";
import { formatDisplayDateTime } from "@/lib/domain/time";
import { TotpQrCard } from "@/components/auth/TotpQrCard";
import {
  UserDetailsHierarchyPanel,
  type UserHierarchyDetailsPayload,
} from "@/components/auth/UserDetailsHierarchyPanel";
import { AdminTableSkeleton } from "@/components/Skeletons";
import { ErrorBanner, LoadingPanel } from "@/components/StateViews";
import { StatusBadge } from "@/components/StatusBadge";

interface StaffUserRow {
  id: string;
  email: string;
  personal_email?: string;
  full_name: string;
  role: "admin" | "staff";
  account_tier: AccountTier;
  permissions: UserPermissions;
  allowed_panels?: PortalPanelId[];
  is_active: boolean;
  is_main_admin: boolean;
  staff_code: string | null;
  phone_number: string;
  address: string;
  govt_id_masked: string;
  birth_date: string | null;
  disabled_at: string | null;
  created_at: string;
  activated_at: string | null;
  created_by: string | null;
  creator_name: string | null;
  creator_staff_code: string | null;
  creator_role: string | null;
  creator_tier: string | null;
  modifier_name: string | null;
  invite_pending: boolean;
  invite_status: "pending" | "activated" | "expired" | "revoked" | "none";
  inv_expires_at: string | null;
  inv_resent_count: number;
  inv_creator_name: string | null;
  last_login_at: string | null;
  last_login_ip: string | null;
  totp_enabled?: boolean;
  totp_enforced?: boolean;
}

interface ActorCapabilities {
  isMainAdmin: boolean;
  isSuperAdmin: boolean;
  accountTier: AccountTier;
  permissions: UserPermissions;
  allowedPanels?: PortalPanelId[];
}

const EXPIRY_OPTIONS = [
  { value: 1, label: "1 Hour (High Security)" },
  { value: 6, label: "6 Hours" },
  { value: 24, label: "24 Hours (1 Day)" },
  { value: 48, label: "48 Hours (Default)" },
  { value: 72, label: "72 Hours (3 Days)" },
  { value: 168, label: "168 Hours (7 Days)" },
  { value: 720, label: "720 Hours (30 Days)" },
];

export function StaffAdminClient({
  currentUserId,
  currentUserIsMainAdmin,
  currentUserIsSuperAdmin = false,
  currentUserPermissions,
  initialData = null,
}: {
  currentUserId: string;
  currentUserIsMainAdmin: boolean;
  currentUserIsSuperAdmin?: boolean;
  currentUserPermissions?: UserPermissions;
  initialData?: {
    users: StaffUserRow[];
    mainAdminTotpEnabled: boolean;
    actorCapabilities?: ActorCapabilities;
  } | null;
}) {
  const router = useRouter();
  const [users, setUsers] = useState<StaffUserRow[]>(initialData?.users ?? []);
  const [mainAdminTotpEnabled, setMainAdminTotpEnabled] = useState(
    initialData ? Boolean(initialData.mainAdminTotpEnabled) : true
  );
  const [actorCaps, setActorCaps] = useState<ActorCapabilities>(() => {
    if (initialData?.actorCapabilities) {
      return {
        ...initialData.actorCapabilities,
        permissions: normalizePermissions(
          initialData.actorCapabilities.accountTier,
          initialData.actorCapabilities.permissions
        ),
      };
    }
    const fallbackTier = currentUserIsSuperAdmin || currentUserIsMainAdmin ? "super_admin" : "admin";
    return {
      isMainAdmin: currentUserIsMainAdmin,
      isSuperAdmin: currentUserIsSuperAdmin || currentUserIsMainAdmin,
      accountTier: fallbackTier,
      permissions: normalizePermissions(fallbackTier, currentUserPermissions),
    };
  });
  const [loading, setLoading] = useState(!initialData);
  const [error, setError] = useState<string | null>(null);
  const skipInitialLoadRef = useRef(Boolean(initialData));

  // Invite form state
  const [staffCode, setStaffCode] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [personalEmail, setPersonalEmail] = useState("");
  const [role, setRole] = useState<AccountTier>("staff");
  const [expiryHours, setExpiryHours] = useState<number>(48);
  const [invitePerms, setInvitePerms] = useState<UserPermissions>({
    ...DEFAULT_TIER_PERMISSIONS.admin,
  });
  const [invitePanels, setInvitePanels] = useState<PortalPanelId[]>([
    ...DEFAULT_TIER_PANELS.staff,
  ]);
  const [inviteRequire2FA, setInviteRequire2FA] = useState<boolean>(false);
  const [phoneNumber, setPhoneNumber] = useState("");
  const [address, setAddress] = useState("");
  const [govtId, setGovtId] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [inviteAdminPass, setInviteAdminPass] = useState("");
  const [inviteMasterPin, setInviteMasterPin] = useState("");
  const [inviteAuthCode, setInviteAuthCode] = useState("");
  const [inviting, setInviting] = useState(false);

  // Generated invite link + token display state
  const [createdInviteLink, setCreatedInviteLink] = useState<string | null>(null);
  const [createdInviteToken, setCreatedInviteToken] = useState<string | null>(null);
  const [createdInviteExpiresAt, setCreatedInviteExpiresAt] = useState<string | null>(null);
  const [createdLinkLabel, setCreatedLinkLabel] = useState("One-Time Invitation Link Created");
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);

  // Profile & Delegated Permissions Edit Modal
  const [editingUser, setEditingUser] = useState<StaffUserRow | null>(null);
  const [editNameVal, setEditNameVal] = useState("");
  const [editCodeVal, setEditCodeVal] = useState("");
  const [editPersonalEmailVal, setEditPersonalEmailVal] = useState("");
  const [editPhoneVal, setEditPhoneVal] = useState("");
  const [editAddressVal, setEditAddressVal] = useState("");
  const [editBirthDateVal, setEditBirthDateVal] = useState("");
  const [editGovtIdVal, setEditGovtIdVal] = useState("");
  const [editPermsVal, setEditPermsVal] = useState<UserPermissions>({
    ...DEFAULT_TIER_PERMISSIONS.admin,
  });
  const [editPanelsVal, setEditPanelsVal] = useState<PortalPanelId[]>([
    ...DEFAULT_TIER_PANELS.staff,
  ]);
  const [editRequire2FAVal, setEditRequire2FAVal] = useState<boolean>(false);

  // Main Admin Email Change Modal (3-Factor Verified)
  const [emailTarget, setEmailTarget] = useState<StaffUserRow | null>(null);
  const [newEmailVal, setNewEmailVal] = useState("");
  const [emailPass, setEmailPass] = useState("");
  const [emailPin, setEmailPin] = useState("");
  const [emailTotp, setEmailTotp] = useState("");
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  // Strict Promotion Modal (Staff -> Admin / Super Admin)
  const [promoteTarget, setPromoteTarget] = useState<StaffUserRow | null>(null);
  const [promoteTier, setPromoteTier] = useState<"admin" | "super_admin">("admin");
  const [promoPass, setPromoPass] = useState("");
  const [promoPin, setPromoPin] = useState("");
  const [promoTotp, setPromoTotp] = useState("");
  const [promoBusy, setPromoBusy] = useState(false);
  const [promoError, setPromoError] = useState<string | null>(null);

  const [busyId, setBusyId] = useState<string | null>(null);

  // Admin Managing Staff Google Authenticator Modal
  const [authTarget, setAuthTarget] = useState<StaffUserRow | null>(null);
  const [authQrSecret, setAuthQrSecret] = useState<string | null>(null);
  const [authQrUri, setAuthQrUri] = useState<string | null>(null);
  const [authVerifyCode, setAuthVerifyCode] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Revoke Invitation Modal
  const [revokeTarget, setRevokeTarget] = useState<StaffUserRow | null>(null);
  const [revokeReason, setRevokeReason] = useState("");
  const [revokeBusy, setRevokeBusy] = useState(false);

  // User Details, Creation History & Audit Drawer
  const [detailsUser, setDetailsUser] = useState<StaffUserRow | null>(null);
  const [detailsData, setDetailsData] = useState<UserHierarchyDetailsPayload | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const [detailRegenExpiry, setDetailRegenExpiry] = useState<number>(48);

  const isMainAdmin = actorCaps.isMainAdmin || currentUserIsMainAdmin;
  const isSuperAdmin = isMainAdmin || actorCaps.isSuperAdmin;
  const canCreateSuperAdmin = isSuperAdmin;
  const canCreateAdmin = isSuperAdmin || Boolean(actorCaps.permissions.can_create_admin);
  const canCreateStaff = isSuperAdmin || Boolean(actorCaps.permissions.can_create_staff);
  const canManageInvitations = isSuperAdmin || Boolean(actorCaps.permissions.can_manage_invitations);
  const canManageRoles = isSuperAdmin || Boolean(actorCaps.permissions.can_manage_roles);

  const loadUsers = useCallback(async () => {
    setError(null);
    const cached = readFastCache<{
      users: StaffUserRow[];
      mainAdminTotpEnabled: boolean;
      actorCapabilities?: ActorCapabilities;
    }>("admin:staff");
    if (cached) {
      setUsers(cached.users ?? []);
      setMainAdminTotpEnabled(Boolean(cached.mainAdminTotpEnabled));
      if (cached.actorCapabilities) {
        setActorCaps({
          ...cached.actorCapabilities,
          permissions: normalizePermissions(
            cached.actorCapabilities.accountTier,
            cached.actorCapabilities.permissions
          ),
        });
      }
      setLoading(false);
    }
    try {
      const res = await fetch("/api/admin/staff", { cache: "no-store" });
      const json = (await res.json()) as {
        users?: StaffUserRow[];
        mainAdminTotpEnabled?: boolean;
        actorCapabilities?: ActorCapabilities;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || "Failed to load staff");
      setUsers(json.users ?? []);
      setMainAdminTotpEnabled(Boolean(json.mainAdminTotpEnabled));
      if (json.actorCapabilities) {
        setActorCaps({
          ...json.actorCapabilities,
          permissions: normalizePermissions(
            json.actorCapabilities.accountTier,
            json.actorCapabilities.permissions
          ),
        });
      }
      writeFastCache("admin:staff", {
        users: json.users ?? [],
        mainAdminTotpEnabled: Boolean(json.mainAdminTotpEnabled),
        actorCapabilities: json.actorCapabilities,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load staff");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!initialData) return;
    writeFastCache("admin:staff", {
      users: initialData.users ?? [],
      mainAdminTotpEnabled: Boolean(initialData.mainAdminTotpEnabled),
      actorCapabilities: initialData.actorCapabilities,
    });
  }, [initialData]);

  useEffect(() => {
    if (skipInitialLoadRef.current) {
      skipInitialLoadRef.current = false;
      return;
    }
    void loadUsers();
  }, [loadUsers]);

  const loadUserDetails = useCallback(async (u: StaffUserRow) => {
    setDetailsUser(u);
    setDetailsLoading(true);
    setDetailsError(null);
    setDetailsData(null);
    try {
      const res = await fetch(`/api/admin/staff/${encodeURIComponent(u.id)}/details`, {
        cache: "no-store",
      });
      const j = (await res.json()) as UserHierarchyDetailsPayload & { error?: string };
      if (!res.ok) throw new Error(j.error || "Failed to load user details");
      setDetailsData(j);
    } catch (err) {
      setDetailsError(err instanceof Error ? err.message : "Failed to load user details");
    } finally {
      setDetailsLoading(false);
    }
  }, []);

  const detailsUserRef = useRef<StaffUserRow | null>(null);
  detailsUserRef.current = detailsUser;

  useEffect(() => {
    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent<{ topic?: string; topics?: string[] }>).detail;
      const topics = detail?.topics ?? (detail?.topic ? [detail.topic] : []);
      if (
        topics.length === 0 ||
        topics.some((t) =>
          ["profiles", "user_invitations", "audit", "factory_reset", "reconnect"].includes(t)
        )
      ) {
        invalidateFastCache("admin:staff");
        void loadUsers();
        if (detailsUserRef.current) {
          void loadUserDetails(detailsUserRef.current);
        }
      }
    };
    window.addEventListener("portal:realtime-sync", handler);
    return () => window.removeEventListener("portal:realtime-sync", handler);
  }, [loadUsers, loadUserDetails]);

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setInviting(true);
    setError(null);
    setActionMsg(null);
    setCreatedInviteLink(null);
    setCreatedInviteToken(null);
    setCreatedInviteExpiresAt(null);
    try {
      const serverRole: "admin" | "staff" = role === "staff" ? "staff" : "admin";
      const boundedPerms: Partial<UserPermissions> | undefined =
        role === "admin"
          ? {
              can_create_super_admin: false,
              can_create_admin: canCreateAdmin ? invitePerms.can_create_admin : false,
              can_create_staff: actorCaps.permissions.can_create_staff ? invitePerms.can_create_staff : false,
              can_manage_invitations: actorCaps.permissions.can_manage_invitations
                ? invitePerms.can_manage_invitations
                : false,
              can_manage_roles: actorCaps.permissions.can_manage_roles ? invitePerms.can_manage_roles : false,
              can_view_audit: actorCaps.permissions.can_view_audit ? invitePerms.can_view_audit : false,
              can_manage_settings: actorCaps.permissions.can_manage_settings
                ? invitePerms.can_manage_settings
                : false,
              can_enter_transactions: true,
              can_log_chargebacks: true,
            }
          : undefined;

      const res = await adminFetch("/api/admin/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          staffCode,
          email,
          personalEmail,
          fullName,
          role: serverRole,
          accountTier: role,
          permissions: boundedPerms,
          allowedPanels: invitePanels,
          requireTwoFactor: inviteRequire2FA,
          expiryHours,
          phoneNumber,
          address,
          govtId,
          birthDate,
          ...(role !== "staff"
            ? {
                adminPassword: inviteAdminPass,
                ...(isMainAdmin
                  ? {
                      masterResetPin: inviteMasterPin,
                      authenticatorCode: inviteAuthCode,
                    }
                  : {}),
              }
            : {}),
        }),
      });
      const json = (await res.json()) as {
        invitePath?: string;
        inviteUrl?: string;
        token?: string;
        expiresAt?: string;
        expiryHours?: number;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || "Invite failed");

      const link = json.invitePath
        ? `${window.location.origin}${json.invitePath}`
        : json.inviteUrl ?? null;
      setCreatedLinkLabel(
        `One-Time Invitation Created (${role === "super_admin" ? "Super Admin" : role === "admin" ? "Administrator" : "Staff"} · ${json.expiryHours ?? expiryHours}h expiry)`
      );
      setCreatedInviteLink(link);
      setCreatedInviteToken(json.token ?? null);
      setCreatedInviteExpiresAt(json.expiresAt ?? null);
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
      setExpiryHours(48);
      setInvitePerms({ ...DEFAULT_TIER_PERMISSIONS.admin });
      setInvitePanels([...DEFAULT_TIER_PANELS.staff]);
      setInviteRequire2FA(false);
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invite failed");
    } finally {
      setInviting(false);
    }
  };

  const runInvitationAction = async (
    u: StaffUserRow,
    action: "resend" | "regenerate" | "revoke",
    opts?: { expiryHours?: number; reason?: string }
  ) => {
    setBusyId(u.id);
    setError(null);
    setActionMsg(null);
    if (action !== "revoke") {
      setCreatedInviteLink(null);
      setCreatedInviteToken(null);
      setCreatedInviteExpiresAt(null);
    }
    try {
      const res = await adminFetch("/api/admin/invitations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          userId: u.id,
          ...(action === "regenerate" ? { expiryHours: opts?.expiryHours ?? 48 } : {}),
          ...(opts?.reason ? { reason: opts.reason } : {}),
        }),
      });
      const json = (await res.json()) as {
        invitePath?: string;
        inviteUrl?: string;
        token?: string;
        expiresAt?: string;
        expiryHours?: number;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || `Failed to ${action} invitation`);

      if (action === "revoke") {
        setActionMsg(`Invitation token revoked for ${u.email}. Token can no longer be activated.`);
        setRevokeTarget(null);
        setRevokeReason("");
      } else {
        const link = json.invitePath
          ? `${window.location.origin}${json.invitePath}`
          : json.inviteUrl ?? null;
        setCreatedLinkLabel(
          action === "resend"
            ? `Resent Pending Invitation Link & Token for ${u.email}`
            : `Regenerated One-Time Invitation (${json.expiryHours ?? opts?.expiryHours ?? 48}h) for ${u.email}`
        );
        setCreatedInviteLink(link);
        setCreatedInviteToken(json.token ?? null);
        setCreatedInviteExpiresAt(json.expiresAt ?? null);
        setActionMsg(
          action === "resend"
            ? `Invitation resent for ${u.email}. Previous pending token stays active until expiry.`
            : `Fresh single-use invitation generated for ${u.email}; previous pending token invalidated.`
        );
      }

      await loadUsers();
      if (detailsUser?.id === u.id) {
        await loadUserDetails(u);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : `Invitation ${action} failed`);
    } finally {
      setBusyId(null);
      setRevokeBusy(false);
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
      setPromoteTier("admin");
      setPromoPass("");
      setPromoPin("");
      setPromoTotp("");
      setPromoError(null);
      return;
    }

    // Demoting an Admin -> Staff
    setBusyId(u.id);
    try {
      const res = await adminFetch(`/api/admin/staff/${u.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: "staff", accountTier: "staff" }),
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
      const res = await adminFetch(`/api/admin/staff/${promoteTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          role: "admin",
          accountTier: promoteTier,
          ...(isMainAdmin
            ? {
                adminPassword: promoPass,
                masterResetPin: promoPin,
                authenticatorCode: promoTotp,
              }
            : {}),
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
    setEditPermsVal(normalizePermissions(u.account_tier, u.permissions));
    setEditPanelsVal(
      u.is_main_admin
        ? [...DEFAULT_TIER_PANELS.super_admin]
        : normalizeAllowedPanels(u.account_tier, u.allowed_panels)
    );
    setEditRequire2FAVal(Boolean(u.totp_enforced || u.totp_enabled));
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
          ...(editingUser.account_tier === "admin" && !editingUser.is_main_admin && canManageRoles
            ? { permissions: editPermsVal }
            : {}),
          ...(!editingUser.is_main_admin
            ? { allowedPanels: editPanelsVal }
            : {}),
          requireTwoFactor: editRequire2FAVal,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Profile update failed");
      setEditingUser(null);
      broadcastPortalSync("profiles", editingUser.id);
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
    if (["pending", "expired", "revoked"].includes(u.invite_status) || u.invite_pending) {
      await runInvitationAction(u, "regenerate", { expiryHours: 48 });
      return;
    }

    setBusyId(u.id);
    setError(null);
    setCreatedInviteLink(null);
    setCreatedInviteToken(null);
    setCreatedInviteExpiresAt(null);
    try {
      const res = await adminFetch(`/api/admin/staff/${u.id}/reset-link`, {
        method: "POST",
      });
      const json = (await res.json()) as {
        invitePath?: string;
        inviteUrl?: string;
        token?: string;
        expiresAt?: string;
        kind?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || "Unable to issue link");
      const link = json.invitePath
        ? `${window.location.origin}${json.invitePath}`
        : json.inviteUrl ?? null;
      setCreatedLinkLabel(
        json.kind === "invite_reissued"
          ? `Fresh One-Time Invite Link Created for ${u.email}`
          : `One-Time Password Reset Link Created for ${u.email}`
      );
      setCreatedInviteLink(link);
      setCreatedInviteToken(json.token ?? null);
      setCreatedInviteExpiresAt(json.expiresAt ?? null);
      await loadUsers();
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
          Hierarchical onboarding with single-use encrypted invitation tokens, configurable expiry, permission delegation, creation lineage tracking, and server-verified activation.
        </p>
      </div>

      {error ? <ErrorBanner message={error} onRetry={loadUsers} /> : null}
      {actionMsg ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-900">
          {actionMsg}
        </div>
      ) : null}

      {/* Invite New User */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-slate-900">
            Invite Team Member / Generate One-Time Activation Link &amp; Token
          </h2>
          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700">
            <Clock className="h-3 w-3 text-teal-700" />
            Single-Use Cryptographic Token
          </span>
        </div>

        <form onSubmit={handleInvite} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <label htmlFor="st-code" className="block text-xs font-semibold text-slate-700">
                User / Staff ID *
              </label>
              <input
                id="st-code"
                type="text"
                required
                minLength={2}
                value={staffCode}
                onChange={(e) => setStaffCode(e.target.value.toUpperCase())}
                placeholder="STF-101"
                className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm font-mono uppercase"
              />
            </div>
            <div>
              <label htmlFor="st-name" className="block text-xs font-semibold text-slate-700">
                Full Name *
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
                Work Email Address *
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
                Assigned Role *
              </label>
              <select
                id="st-role"
                value={role}
                onChange={(e) => {
                  const nextRole = e.target.value as AccountTier;
                  setRole(nextRole);
                  const actorOwned = actorCaps.allowedPanels;
                  setInvitePanels(
                    DEFAULT_TIER_PANELS[nextRole].filter(
                      (p) => isSuperAdmin || !actorOwned || actorOwned.includes(p)
                    )
                  );
                }}
                className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
              >
                {canCreateStaff ? <option value="staff">Staff / Operator</option> : null}
                {canCreateAdmin ? (
                  <option value="admin">
                    Administrator {isMainAdmin ? "(Main Admin Verify)" : "(Delegated)"}
                  </option>
                ) : null}
                {canCreateSuperAdmin ? (
                  <option value="super_admin">Super Admin (Full Authority)</option>
                ) : null}
              </select>
            </div>
            <div>
              <label htmlFor="st-expiry-hours" className="block text-xs font-semibold text-slate-700">
                Token Expiry *
              </label>
              <select
                id="st-expiry-hours"
                value={expiryHours}
                onChange={(e) => setExpiryHours(Number(e.target.value) || 48)}
                className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
              >
                {EXPIRY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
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

          {/* Per-User Panel Access Selection & Login Auth Selection Base */}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-12 text-xs">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2 lg:col-span-8">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-bold text-slate-900">
                  Visible Portal Panels (User Shows Only Checked Tabs)
                </p>
                <span className="text-[11px] text-slate-500">
                  {role === "staff"
                    ? "Staff accounts may access Bank, Data Entry & Chargeback only"
                    : "Admin may access any selected panel"}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                {PORTAL_PANEL_DEFINITIONS.map((panel) => {
                  const allowedByRole = DEFAULT_TIER_PANELS[role].includes(panel.id);
                  const actorHas =
                    isSuperAdmin ||
                    !actorCaps.allowedPanels ||
                    actorCaps.allowedPanels.includes(panel.id);
                  const enabled = allowedByRole && actorHas;
                  const checked = enabled && invitePanels.includes(panel.id);
                  return (
                    <label
                      key={panel.id}
                      className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 ${
                        enabled
                          ? "border-slate-200 bg-white text-slate-800 cursor-pointer"
                          : "border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed"
                      }`}
                    >
                      <input
                        type="checkbox"
                        disabled={!enabled}
                        checked={checked}
                        onChange={(e) => {
                          setInvitePanels((prev) => {
                            if (e.target.checked) {
                              return prev.includes(panel.id) ? prev : [...prev, panel.id];
                            }
                            const next = prev.filter((id) => id !== panel.id);
                            return next.length > 0 ? next : prev;
                          });
                        }}
                        className="h-3.5 w-3.5 accent-teal-600"
                      />
                      <div className="min-w-0">
                        <p className="font-semibold leading-tight truncate">{panel.label}</p>
                        {!allowedByRole ? (
                          <p className="text-[10px] text-slate-400">Admin only</p>
                        ) : null}
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2 lg:col-span-4">
              <p className="font-bold text-slate-900">Login Authentication Mode</p>
              <div className="space-y-1.5">
                <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-2 cursor-pointer">
                  <input
                    type="radio"
                    name="invite-auth-mode"
                    checked={!inviteRequire2FA}
                    onChange={() => setInviteRequire2FA(false)}
                    className="h-3.5 w-3.5 accent-teal-600"
                  />
                  <div>
                    <p className="font-semibold text-slate-900">Email &amp; Password Only</p>
                    <p className="text-[10px] text-slate-500">User can still opt into 2FA later</p>
                  </div>
                </label>
                <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-2 cursor-pointer">
                  <input
                    type="radio"
                    name="invite-auth-mode"
                    checked={inviteRequire2FA}
                    onChange={() => setInviteRequire2FA(true)}
                    className="h-3.5 w-3.5 accent-teal-600"
                  />
                  <div>
                    <p className="font-semibold text-slate-900">Require Google Auth (2FA)</p>
                    <p className="text-[10px] text-slate-500">Prompts QR setup on sign-in</p>
                  </div>
                </label>
              </div>
            </div>
          </div>

          {role === "admin" ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-bold text-slate-900">
                  Delegated Administrator Permissions (Bounded by Your Own Authority)
                </p>
                <span className="text-[11px] text-slate-500">
                  Super Admin creation &amp; Main Owner powers remain exclusive to Super Admin.
                </span>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {PERMISSION_DEFINITIONS.filter((d) => d.key !== "can_create_super_admin").map((def) => {
                  const actorHolds = isSuperAdmin || Boolean(actorCaps.permissions[def.key]);
                  const lockedOp =
                    def.key === "can_enter_transactions" || def.key === "can_log_chargebacks";
                  return (
                    <label
                      key={def.key}
                      className={`flex items-start gap-2 rounded-lg border px-2.5 py-2 ${
                        actorHolds
                          ? "border-slate-200 bg-white text-slate-800 cursor-pointer"
                          : "border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed"
                      }`}
                    >
                      <input
                        type="checkbox"
                        disabled={!actorHolds || lockedOp}
                        checked={actorHolds ? Boolean(invitePerms[def.key]) : false}
                        onChange={(e) =>
                          setInvitePerms((prev) => ({
                            ...prev,
                            [def.key]: e.target.checked,
                          }))
                        }
                        className="mt-0.5 h-3.5 w-3.5 accent-teal-600"
                      />
                      <div>
                        <p className="font-semibold leading-tight">{def.label}</p>
                        <p className="text-[10px] text-slate-500">{def.description}</p>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>
          ) : null}

          {role !== "staff" && isMainAdmin ? (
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
          ) : role !== "staff" ? (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs">
              <label htmlFor="st-actor-password" className="block font-semibold text-amber-950 mb-1">
                Confirm Your Account Password to Issue {role === "super_admin" ? "Super Admin" : "Administrator"} Invite *
              </label>
              <input
                id="st-actor-password"
                type="password"
                required
                value={inviteAdminPass}
                onChange={(e) => setInviteAdminPass(e.target.value)}
                placeholder="Confirm Your Account Password"
                className="w-full max-w-sm min-h-[40px] rounded-lg border border-amber-300 bg-white px-3"
              />
            </div>
          ) : null}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={inviting || (!canCreateStaff && !canCreateAdmin && !canCreateSuperAdmin)}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-teal-600 px-5 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
            >
              <UserPlus className="h-4 w-4" />
              {inviting ? "Creating Invite..." : "Generate One-Time Invite"}
            </button>
          </div>
        </form>

        {createdInviteLink ? (
          <div className="mt-4 rounded-xl border border-teal-200 bg-teal-50 p-3.5 text-xs text-teal-950 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold">
                {createdLinkLabel}
              </p>
              {createdInviteExpiresAt ? (
                <span className="rounded bg-white px-2 py-0.5 text-[11px] font-semibold text-teal-900 border border-teal-200">
                  Expires {formatDisplayDateTime(createdInviteExpiresAt)}
                </span>
              ) : null}
            </div>
            <div>
              <p className="text-[11px] font-medium text-teal-900 mb-1">
                Direct One-Time Activation Link (auto-fills all creator details):
              </p>
              <div className="flex flex-wrap items-center gap-2">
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
                  {copiedInvite ? "Copied" : "Copy Link"}
                </button>
              </div>
            </div>
            {createdInviteToken ? (
              <div>
                <p className="text-[11px] font-medium text-teal-900 mb-1">
                  Manual Activation Token (backup if the user opens Activate Account manually):
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <code
                    data-testid="generated-invite-token"
                    className="flex-1 break-all rounded bg-white px-2.5 py-1.5 font-mono text-[11px] border border-teal-200"
                  >
                    {createdInviteToken}
                  </code>
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(createdInviteToken);
                      setCopiedToken(true);
                      setTimeout(() => setCopiedToken(false), 2000);
                    }}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-teal-300 bg-white px-3 font-semibold text-teal-900 hover:bg-teal-100"
                  >
                    {copiedToken ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedToken ? "Copied" : "Copy Token"}
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </section>

      {loading && users.length === 0 ? (
        <AdminTableSkeleton />
      ) : (
        <section id="governance-roles" className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
          <div className="divide-y divide-slate-200">
            {users.map((u) => {
              const isTargetProtected = u.is_main_admin || (u.account_tier === "super_admin" && !isSuperAdmin);
              const canEditRow = u.is_main_admin
                ? isMainAdmin && u.id === currentUserId
                : !isTargetProtected;
              const canMutateRoleRow =
                !u.is_main_admin &&
                u.id !== currentUserId &&
                !isTargetProtected &&
                (u.role === "staff" ? canCreateAdmin || isSuperAdmin : canManageRoles || isSuperAdmin);

              return (
                <div
                  key={u.id}
                  className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-slate-900">{u.full_name}</span>
                      {u.is_main_admin ? (
                        <>
                          <span className="rounded bg-amber-500 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-950">
                            Main Admin (Owner)
                          </span>
                          <span className="rounded bg-slate-900 px-2 py-0.5 text-[10px] font-bold uppercase text-teal-300">
                            Super Admin
                          </span>
                        </>
                      ) : u.account_tier === "super_admin" ? (
                        <span className="rounded bg-indigo-950 px-2 py-0.5 text-[10px] font-bold uppercase text-teal-300">
                          Super Admin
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
                      {u.invite_status === "pending" ? (
                        <StatusBadge value="pending" label="Invite Pending" />
                      ) : u.invite_status === "activated" ? (
                        <span className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                          Activated
                        </span>
                      ) : u.invite_status === "expired" ? (
                        <StatusBadge value="overdue" label="Invite Expired" />
                      ) : u.invite_status === "revoked" ? (
                        <StatusBadge value="inactive" label="Invite Revoked" />
                      ) : null}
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
                    <p className="text-[11px] text-slate-500">
                      Created by:{" "}
                      <span className="font-semibold text-slate-700">
                        {u.creator_name
                          ? `${u.creator_name} (${u.creator_staff_code || u.creator_tier || u.creator_role})`
                          : "Initial Portal Setup"}
                      </span>{" "}
                      on {formatDisplayDateTime(u.created_at)}
                      {u.activated_at
                        ? ` · Activated ${formatDisplayDateTime(u.activated_at)}`
                        : u.inv_expires_at && u.invite_status === "pending"
                        ? ` · Invite expires ${formatDisplayDateTime(u.inv_expires_at)}`
                        : ""}
                      {u.last_login_at
                        ? ` · Last login ${formatDisplayDateTime(u.last_login_at)}`
                        : " · No logins yet"}
                      {u.modifier_name ? ` · Last edited by ${u.modifier_name}` : ""}
                    </p>
                    {u.address ? (
                      <p className="text-[11px] text-slate-500">Address: {u.address}</p>
                    ) : null}
                    <div className="flex flex-wrap items-center gap-1 pt-0.5">
                      <span className="text-[10px] font-semibold text-slate-500 mr-0.5">
                        Panels:
                      </span>
                      {PORTAL_PANEL_DEFINITIONS.map((panel) => {
                        const activePanel = (
                          u.is_main_admin
                            ? DEFAULT_TIER_PANELS.super_admin
                            : normalizeAllowedPanels(u.account_tier, u.allowed_panels)
                        ).includes(panel.id);
                        return (
                          <span
                            key={panel.id}
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                              activePanel
                                ? "bg-teal-50 text-teal-800 border border-teal-200"
                                : "bg-slate-100 text-slate-400 line-through"
                            }`}
                          >
                            {panel.label}
                          </span>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void loadUserDetails(u)}
                      className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                    >
                      <GitBranch className="h-3.5 w-3.5 text-teal-700" />
                      User Details &amp; History
                    </button>
                    <button
                      type="button"
                      disabled={!canEditRow}
                      onClick={() => openEditProfile(u)}
                      className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      Edit Profile
                    </button>
                    {u.is_main_admin && isMainAdmin && u.id === currentUserId ? (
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
                    {canManageInvitations &&
                    u.is_active &&
                    !u.is_main_admin &&
                    !isTargetProtected &&
                    u.invite_status === "pending" ? (
                      <button
                        type="button"
                        disabled={busyId === u.id}
                        onClick={() => void runInvitationAction(u, "resend")}
                        className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-teal-300 bg-teal-50 px-3 text-xs font-semibold text-teal-900 hover:bg-teal-100 disabled:opacity-40"
                      >
                        <Send className="h-3.5 w-3.5" />
                        Resend Invite
                      </button>
                    ) : null}
                    {u.is_active && (!u.is_main_admin || u.id === currentUserId) && !isTargetProtected ? (
                      <button
                        type="button"
                        disabled={busyId === u.id}
                        onClick={() => void issueResetOrInviteLink(u)}
                        className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-teal-300 bg-teal-50 px-3 text-xs font-semibold text-teal-900 hover:bg-teal-100 disabled:opacity-40"
                      >
                        {["pending", "expired", "revoked"].includes(u.invite_status) || u.invite_pending ? (
                          <RefreshCw className="h-3.5 w-3.5" />
                        ) : (
                          <KeyRound className="h-3.5 w-3.5" />
                        )}
                        {["pending", "expired", "revoked"].includes(u.invite_status) || u.invite_pending
                          ? "Regenerate Invite"
                          : "Reset Password Link"}
                      </button>
                    ) : null}
                    {canManageInvitations &&
                    !u.is_main_admin &&
                    !isTargetProtected &&
                    u.invite_status === "pending" ? (
                      <button
                        type="button"
                        disabled={busyId === u.id}
                        onClick={() => {
                          setRevokeTarget(u);
                          setRevokeReason("");
                        }}
                        className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-3 text-xs font-semibold text-rose-800 hover:bg-rose-100 disabled:opacity-40"
                      >
                        <Ban className="h-3.5 w-3.5" />
                        Revoke Invite
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={!canMutateRoleRow || busyId === u.id}
                      onClick={() => handleRoleAction(u)}
                      className="min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      Switch to {u.role === "admin" ? "Staff" : "Admin"}
                    </button>
                    <button
                      type="button"
                      disabled={u.is_main_admin || u.id === currentUserId || isTargetProtected || busyId === u.id}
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
                    !isTargetProtected &&
                    (u.role === "staff" || isMainAdmin || isSuperAdmin) ? (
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
                                setActionMsg(
                                  `Google Authenticator disabled for ${u.email} (Password-only login active).`
                                );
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
                      disabled={u.is_main_admin || u.id === currentUserId || isTargetProtected || busyId === u.id}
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

      {/* User Details, Creation Hierarchy & Audit Log Modal */}
      {detailsUser ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="User Details and Creation Hierarchy"
        >
          <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 bg-[#0B1324] px-5 py-3.5 text-white">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-teal-300">
                  Identity, Permissions, Lineage &amp; Audit History
                </p>
                <h2 className="text-base font-bold">
                  {detailsUser.full_name} ({detailsUser.email})
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close User Details"
                onClick={() => {
                  setDetailsUser(null);
                  setDetailsData(null);
                }}
                className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {canManageInvitations && !detailsUser.is_main_admin && (isSuperAdmin || detailsUser.account_tier !== "super_admin") ? (
                <div className="rounded-xl border border-teal-200 bg-teal-50/70 p-3 text-xs space-y-2">
                  <p className="font-bold text-slate-900">Invitation &amp; Activation Security Controls</p>
                  <div className="flex flex-wrap items-center gap-2">
                    {detailsUser.invite_status === "pending" ? (
                      <button
                        type="button"
                        disabled={busyId === detailsUser.id}
                        onClick={() => void runInvitationAction(detailsUser, "resend")}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-teal-700 px-3 font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                      >
                        <Send className="h-3.5 w-3.5" />
                        Resend Pending Invite
                      </button>
                    ) : null}
                    {detailsUser.invite_status !== "activated" ? (
                      <div className="inline-flex flex-wrap items-center gap-1.5">
                        <select
                          aria-label="Regenerate expiry hours"
                          value={detailRegenExpiry}
                          onChange={(e) => setDetailRegenExpiry(Number(e.target.value) || 48)}
                          className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                        >
                          {EXPIRY_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={busyId === detailsUser.id}
                          onClick={() =>
                            void runInvitationAction(detailsUser, "regenerate", {
                              expiryHours: detailRegenExpiry,
                            })
                          }
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-teal-300 bg-white px-3 font-semibold text-teal-900 hover:bg-teal-100 disabled:opacity-50"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          Regenerate Token
                        </button>
                      </div>
                    ) : null}
                    {detailsUser.invite_status === "pending" ? (
                      <button
                        type="button"
                        disabled={busyId === detailsUser.id}
                        onClick={() => {
                          setRevokeTarget(detailsUser);
                          setRevokeReason("");
                        }}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-3 font-semibold text-rose-800 hover:bg-rose-100 disabled:opacity-50"
                      >
                        <Ban className="h-3.5 w-3.5" />
                        Revoke Token
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {detailsLoading ? (
                <LoadingPanel label="Loading complete user hierarchy and audit trail..." />
              ) : detailsError ? (
                <ErrorBanner
                  message={detailsError}
                  onRetry={() => void loadUserDetails(detailsUser)}
                />
              ) : detailsData ? (
                <UserDetailsHierarchyPanel details={detailsData} showAuditTrail />
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {/* Revoke Invitation Confirmation Modal */}
      {revokeTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Revoke Invitation Token"
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setRevokeBusy(true);
              await runInvitationAction(revokeTarget, "revoke", { reason: revokeReason });
            }}
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl space-y-3 text-xs"
          >
            <div className="flex items-start justify-between border-b border-slate-200 pb-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-rose-700">
                  Invitation Security Control
                </p>
                <h2 className="text-base font-bold text-slate-900">
                  Revoke Pending Invitation — {revokeTarget.full_name}
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close revoke dialog"
                onClick={() => setRevokeTarget(null)}
                className="text-slate-500 hover:text-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-rose-900">
              Revoking immediately invalidates the active invitation link and token for{" "}
              <strong className="font-mono">{revokeTarget.email}</strong>. This action is logged permanently.
            </p>
            <div>
              <label htmlFor="revoke-invite-reason" className="block font-semibold text-slate-700">
                Reason for Revocation (Optional)
              </label>
              <input
                id="revoke-invite-reason"
                type="text"
                value={revokeReason}
                onChange={(e) => setRevokeReason(e.target.value)}
                placeholder="e.g. Wrong role selected or onboarding cancelled"
                className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 px-3"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRevokeTarget(null)}
                className="min-h-[40px] rounded-xl border border-slate-300 px-4 font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={revokeBusy}
                className="min-h-[40px] rounded-xl bg-rose-600 px-4 font-bold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {revokeBusy ? "Revoking..." : "Confirm Revoke Invitation"}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Profile & Delegated Permissions Edit Modal */}
      {editingUser ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4" role="dialog" aria-modal="true">
          <form
            onSubmit={saveEditProfile}
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl space-y-3 text-xs"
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
            {!editingUser.is_main_admin ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                <p className="font-bold text-slate-900">Visible Portal Panels</p>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                  {PORTAL_PANEL_DEFINITIONS.map((panel) => {
                    const allowedByTier = DEFAULT_TIER_PANELS[editingUser.account_tier].includes(
                      panel.id
                    );
                    const actorHas =
                      isSuperAdmin ||
                      !actorCaps.allowedPanels ||
                      actorCaps.allowedPanels.includes(panel.id);
                    const enabled = allowedByTier && actorHas;
                    return (
                      <label key={panel.id} className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          disabled={!enabled}
                          checked={enabled && editPanelsVal.includes(panel.id)}
                          onChange={(e) => {
                            setEditPanelsVal((prev) => {
                              if (e.target.checked) {
                                return prev.includes(panel.id) ? prev : [...prev, panel.id];
                              }
                              const next = prev.filter((id) => id !== panel.id);
                              return next.length > 0 ? next : prev;
                            });
                          }}
                          className="h-3.5 w-3.5 accent-teal-600"
                        />
                        <span className={enabled ? "text-slate-800" : "text-slate-400"}>
                          {panel.label}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ) : null}

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
              <p className="font-bold text-slate-900">Login Authentication Mode (Auth Selection)</p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-2 cursor-pointer">
                  <input
                    type="radio"
                    name="edit-auth-mode"
                    checked={!editRequire2FAVal}
                    onChange={() => setEditRequire2FAVal(false)}
                    className="h-3.5 w-3.5 accent-teal-600"
                  />
                  <span className="font-medium text-slate-800">Email &amp; Password Only</span>
                </label>
                <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-2 cursor-pointer">
                  <input
                    type="radio"
                    name="edit-auth-mode"
                    checked={editRequire2FAVal}
                    onChange={() => setEditRequire2FAVal(true)}
                    className="h-3.5 w-3.5 accent-teal-600"
                  />
                  <span className="font-medium text-slate-800">Require Google Auth (2FA)</span>
                </label>
              </div>
            </div>

            {editingUser.account_tier === "admin" && !editingUser.is_main_admin && canManageRoles ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                <p className="font-bold text-slate-900">Assigned Administrator Permissions</p>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {PERMISSION_DEFINITIONS.filter((d) => d.key !== "can_create_super_admin").map((def) => {
                    const actorHolds = isSuperAdmin || Boolean(actorCaps.permissions[def.key]);
                    const lockedOp =
                      def.key === "can_enter_transactions" || def.key === "can_log_chargebacks";
                    return (
                      <label key={def.key} className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          disabled={!actorHolds || lockedOp}
                          checked={actorHolds ? Boolean(editPermsVal[def.key]) : false}
                          onChange={(e) =>
                            setEditPermsVal((prev) => ({
                              ...prev,
                              [def.key]: e.target.checked,
                            }))
                          }
                          className="h-3.5 w-3.5 accent-teal-600"
                        />
                        <span className={actorHolds ? "text-slate-800" : "text-slate-400"}>
                          {def.label}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ) : null}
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

      {/* Main Admin 3-Credential Verification Modal for Promoting Staff -> Admin / Super Admin */}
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
                  Role Escalation Control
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
            {isSuperAdmin ? (
              <div>
                <label htmlFor="promo-target-tier" className="block font-semibold text-slate-700">
                  Target Role Tier
                </label>
                <select
                  id="promo-target-tier"
                  value={promoteTier}
                  onChange={(e) => setPromoteTier(e.target.value as "admin" | "super_admin")}
                  className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-xs"
                >
                  <option value="admin">Administrator (Delegated Permissions)</option>
                  <option value="super_admin">Super Admin (Full Authority)</option>
                </select>
              </div>
            ) : null}
            <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-950">
              {isMainAdmin ? (
                <>
                  Promoting Staff to Administrator requires all three Main Admin keys: your{" "}
                  <strong>Login Password</strong>, your <strong>10-Digit Master Setup PIN</strong>, and your{" "}
                  <strong>6-Digit Authenticator App Code</strong>.
                </>
              ) : (
                "Promoting Staff to Administrator requires Main Admin Authenticator approval and respects your assigned delegation permissions."
              )}
            </p>
            {promoError ? (
              <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 font-medium text-rose-800">
                {promoError}
              </div>
            ) : null}
            {isMainAdmin ? (
              <>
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
              </>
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
                  (isMainAdmin &&
                    (!promoPass ||
                      promoPin.length !== 10 ||
                      (mainAdminTotpEnabled && promoTotp.length !== 6)))
                }
                className="min-h-[40px] rounded-xl bg-teal-600 px-4 font-bold text-white hover:bg-teal-700 disabled:opacity-40"
              >
                {promoBusy ? "Verifying..." : "Verify & Promote to Admin"}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Main Admin 3-Factor Email Change Modal */}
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
              <p className="font-semibold text-slate-900">Option 1: Require Setup on Next Login</p>
              <p className="text-[11px] text-slate-600">
                When {authTarget.full_name} next signs in with Email + Password, they will automatically see a QR code to pair their Authenticator app.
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
                    setActionMsg(`2FA setup enforcement enabled for ${authTarget.email} on next login.`);
                    setAuthTarget(null);
                    await loadUsers();
                  } catch (err) {
                    setAuthError(err instanceof Error ? err.message : "Failed to enable enforcement");
                  } finally {
                    setAuthBusy(false);
                  }
                }}
                className="min-h-[38px] rounded-lg bg-[#0B1324] px-3.5 font-semibold text-teal-300 hover:bg-slate-800 disabled:opacity-50"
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
