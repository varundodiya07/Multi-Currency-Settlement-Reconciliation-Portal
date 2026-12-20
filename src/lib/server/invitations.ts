import crypto from "node:crypto";
import type { AccountTier, SessionUser, UserPermissions } from "@/lib/types";
import {
  DEFAULT_TIER_PANELS,
  formatTierLabel,
  normalizeAllowedPanels,
  normalizePermissions,
  resolveAccountTier,
  type PortalPanelId,
} from "@/lib/domain/permissions";
import { decryptSensitiveValue, encryptSensitiveValue } from "./crypto";
import { writeSystemAudit } from "./db";
import { execServiceQuery } from "./local-pg";
import { isLocalDevDbMode } from "./runtime";
import { createSupabaseAdminClient } from "./supabase";

export interface InvitationPrefillData {
  email: string;
  personalEmail: string;
  fullName: string;
  staffCode: string;
  phoneNumber: string;
  address: string;
  birthDate: string;
  assignedRole: AccountTier;
  assignedRoleLabel: string;
  assignedPanels?: PortalPanelId[];
}

export interface UserSummaryRef {
  id: string;
  full_name: string;
  email: string;
  staff_code: string | null;
  role: "admin" | "staff";
  account_tier: AccountTier;
  is_main_admin: boolean;
}

export interface HierarchyNode extends UserSummaryRef {
  created_at: string;
  activated_at: string | null;
  is_active: boolean;
  depth: number;
  children: HierarchyNode[];
}

export type EffectiveInvitationStatus = "pending" | "activated" | "revoked" | "expired";

export function computeEffectiveInviteStatus(
  status: string,
  expiresAtIso: string | null | undefined
): EffectiveInvitationStatus {
  if (status === "activated") return "activated";
  if (status === "revoked") return "revoked";
  if (status === "expired") return "expired";
  if (expiresAtIso && Date.parse(expiresAtIso) <= Date.now()) return "expired";
  return "pending";
}

export function buildInvitationLink(origin: string, rawToken: string, email: string): string {
  const path = `/accept-invite?email=${encodeURIComponent(email)}&token=${encodeURIComponent(rawToken)}`;
  return `${origin.replace(/\/+$/, "")}${path}`;
}

export async function createInvitationRecord(params: {
  userId: string;
  email: string;
  assignedTier: AccountTier;
  assignedPermissions: UserPermissions;
  assignedPanels?: PortalPanelId[];
  prefillData: InvitationPrefillData;
  expiryHours: number;
  createdBy: string;
  regeneratedFromId?: string | null;
}): Promise<{ id: string; rawToken: string; expiresAt: string; expiryHours: number }> {
  const safeHours = Math.min(720, Math.max(1, Math.round(params.expiryHours || 48)));
  const rawToken = crypto.randomBytes(24).toString("base64url");
  const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
  const tokenEncrypted = encryptSensitiveValue(rawToken);
  const expiresAt = new Date(Date.now() + safeHours * 3600 * 1000).toISOString();
  const id = crypto.randomUUID();
  const emailLower = params.email.trim().toLowerCase();
  const normalizedPanels =
    params.assignedPanels && params.assignedPanels.length > 0
      ? params.assignedPanels
      : [...DEFAULT_TIER_PANELS[params.assignedTier]];

  if (isLocalDevDbMode()) {
    await execServiceQuery(
      `INSERT INTO public.user_invitations (
         id, user_id, email, assigned_role, assigned_permissions, assigned_panels, prefill_data,
         token_hash, token_encrypted, status, expiry_hours, expires_at,
         created_by, regenerated_from_id, resent_count, last_sent_at
       )
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, $8, $9, 'pending', $10, $11::timestamptz, $12, $13, 0, now())`,
      [
        id,
        params.userId,
        emailLower,
        params.assignedTier,
        JSON.stringify(params.assignedPermissions),
        JSON.stringify(normalizedPanels),
        JSON.stringify(params.prefillData),
        tokenHash,
        tokenEncrypted,
        safeHours,
        expiresAt,
        params.createdBy,
        params.regeneratedFromId ?? null,
      ]
    );
    return { id, rawToken, expiresAt, expiryHours: safeHours };
  }

  const admin = createSupabaseAdminClient();
  const { error } = await admin.from("user_invitations").insert({
    id,
    user_id: params.userId,
    email: emailLower,
    assigned_role: params.assignedTier,
    assigned_permissions: params.assignedPermissions,
    assigned_panels: normalizedPanels,
    prefill_data: params.prefillData,
    token_hash: tokenHash,
    token_encrypted: tokenEncrypted,
    status: "pending",
    expiry_hours: safeHours,
    expires_at: expiresAt,
    created_by: params.createdBy,
    regenerated_from_id: params.regeneratedFromId ?? null,
    resent_count: 0,
    last_sent_at: new Date().toISOString(),
  });
  if (error) throw new Error(error.message);
  return { id, rawToken, expiresAt, expiryHours: safeHours };
}

type JoinedInviteLookupRow = {
  id: string;
  user_id: string;
  email: string;
  assigned_role: AccountTier;
  assigned_permissions: Record<string, unknown> | null;
  assigned_panels: unknown;
  prefill_data: Record<string, unknown> | null;
  status: string;
  expires_at: string;
  expiry_hours: number;
  created_by: string | null;
  activated_at: string | null;
  revoked_at: string | null;
  profile_full_name: string;
  profile_staff_code: string | null;
  profile_personal_email: string;
  profile_phone_number: string;
  profile_address: string;
  profile_birth_date: string | null;
  profile_is_active: boolean;
  profile_role: "admin" | "staff";
  profile_account_tier: string | null;
  profile_allowed_panels: unknown;
  creator_name: string | null;
  creator_staff_code: string | null;
  creator_role: string | null;
  creator_tier: string | null;
};

export async function lookupInvitationByToken(
  rawToken: string,
  optionalEmail?: string
): Promise<
  | {
      valid: true;
      invitationId: string;
      userId: string;
      email: string;
      assignedRole: AccountTier;
      assignedRoleLabel: string;
      assignedPermissions: UserPermissions;
      assignedPanels: PortalPanelId[];
      expiresAt: string;
      prefill: InvitationPrefillData;
      invitedBy: {
        full_name: string;
        staff_code: string | null;
        role: string;
        account_tier: string;
      } | null;
    }
  | {
      valid: false;
      status: "invalid" | "mismatch" | "activated" | "revoked" | "expired" | "disabled";
      httpStatus: number;
      error: string;
    }
> {
  const cleanToken = rawToken.trim();
  if (!cleanToken || cleanToken.length < 12) {
    return {
      valid: false,
      status: "invalid",
      httpStatus: 400,
      error: "Enter a valid invitation token.",
    };
  }

  const tokenHash = crypto.createHash("sha256").update(cleanToken).digest("hex");
  let row: JoinedInviteLookupRow | null = null;

  if (isLocalDevDbMode()) {
    const res = await execServiceQuery<JoinedInviteLookupRow>(
      `SELECT ui.id, ui.user_id, ui.email, ui.assigned_role, ui.assigned_permissions, ui.assigned_panels,
              ui.prefill_data, ui.status, ui.expires_at::text AS expires_at, ui.expiry_hours,
              ui.created_by, ui.activated_at::text AS activated_at, ui.revoked_at::text AS revoked_at,
              p.full_name AS profile_full_name, p.staff_code AS profile_staff_code,
              COALESCE(p.personal_email, '') AS profile_personal_email,
              p.phone_number AS profile_phone_number, p.address AS profile_address,
              p.birth_date::text AS profile_birth_date, p.is_active AS profile_is_active,
              p.role AS profile_role, p.account_tier AS profile_account_tier,
              p.allowed_panels AS profile_allowed_panels,
              cr.full_name AS creator_name, cr.staff_code AS creator_staff_code,
              cr.role AS creator_role, cr.account_tier AS creator_tier
       FROM public.user_invitations ui
       JOIN public.profiles p ON p.id = ui.user_id
       LEFT JOIN public.profiles cr ON cr.id = ui.created_by
       WHERE ui.token_hash = $1
       LIMIT 1`,
      [tokenHash]
    );
    row = res.rows[0] ?? null;
  } else {
    const admin = createSupabaseAdminClient();
    const { data: inv } = await admin
      .from("user_invitations")
      .select(
        "id, user_id, email, assigned_role, assigned_permissions, assigned_panels, prefill_data, status, expires_at, expiry_hours, created_by, activated_at, revoked_at"
      )
      .eq("token_hash", tokenHash)
      .single();

    if (inv) {
      const [{ data: prof }, creatorRes] = await Promise.all([
        admin
          .from("profiles")
          .select(
            "full_name, staff_code, personal_email, phone_number, address, birth_date, is_active, role, account_tier, allowed_panels"
          )
          .eq("id", inv.user_id)
          .single(),
        inv.created_by
          ? admin
              .from("profiles")
              .select("full_name, staff_code, role, account_tier")
              .eq("id", inv.created_by)
              .single()
          : Promise.resolve({ data: null }),
      ]);
      if (prof) {
        row = {
          id: String(inv.id),
          user_id: String(inv.user_id),
          email: String(inv.email),
          assigned_role: inv.assigned_role as AccountTier,
          assigned_permissions: (inv.assigned_permissions as Record<string, unknown>) ?? null,
          assigned_panels: (inv as { assigned_panels?: unknown }).assigned_panels ?? null,
          prefill_data: (inv.prefill_data as Record<string, unknown>) ?? null,
          status: String(inv.status),
          expires_at: String(inv.expires_at),
          expiry_hours: Number(inv.expiry_hours ?? 48),
          created_by: inv.created_by ? String(inv.created_by) : null,
          activated_at: inv.activated_at ? String(inv.activated_at) : null,
          revoked_at: inv.revoked_at ? String(inv.revoked_at) : null,
          profile_full_name: String(prof.full_name ?? ""),
          profile_staff_code: prof.staff_code ? String(prof.staff_code) : null,
          profile_personal_email: String(prof.personal_email ?? ""),
          profile_phone_number: String(prof.phone_number ?? ""),
          profile_address: String(prof.address ?? ""),
          profile_birth_date: prof.birth_date ? String(prof.birth_date) : null,
          profile_is_active: Boolean(prof.is_active),
          profile_role: prof.role as "admin" | "staff",
          profile_account_tier: prof.account_tier ? String(prof.account_tier) : null,
          profile_allowed_panels: (prof as { allowed_panels?: unknown }).allowed_panels ?? null,
          creator_name: creatorRes.data?.full_name ? String(creatorRes.data.full_name) : null,
          creator_staff_code: creatorRes.data?.staff_code ? String(creatorRes.data.staff_code) : null,
          creator_role: creatorRes.data?.role ? String(creatorRes.data.role) : null,
          creator_tier: creatorRes.data?.account_tier ? String(creatorRes.data.account_tier) : null,
        };
      }
    }
  }

  if (!row) {
    return {
      valid: false,
      status: "invalid",
      httpStatus: 404,
      error: "Invalid invitation token. Please verify the link or request a new invitation.",
    };
  }

  const submittedEmail = optionalEmail?.trim().toLowerCase();
  if (submittedEmail && submittedEmail !== row.email.toLowerCase()) {
    return {
      valid: false,
      status: "mismatch",
      httpStatus: 403,
      error: "This invitation token is not valid for the provided email address.",
    };
  }

  if (row.status === "activated" || row.activated_at) {
    return {
      valid: false,
      status: "activated",
      httpStatus: 410,
      error: "This single-use invitation token has already been used. Sign in with your password.",
    };
  }

  if (row.status === "revoked" || row.revoked_at) {
    return {
      valid: false,
      status: "revoked",
      httpStatus: 410,
      error: "This invitation was revoked by an Administrator and can no longer be used.",
    };
  }

  if (row.status === "expired" || Date.parse(row.expires_at) <= Date.now()) {
    if (row.status === "pending") {
      if (isLocalDevDbMode()) {
        await execServiceQuery(
          `UPDATE public.user_invitations SET status = 'expired', updated_at = now() WHERE id = $1 AND status = 'pending'`,
          [row.id]
        ).catch(() => undefined);
      } else {
        const admin = createSupabaseAdminClient();
        await admin
          .from("user_invitations")
          .update({ status: "expired", updated_at: new Date().toISOString() })
          .eq("id", row.id)
          .eq("status", "pending");
      }
    }
    return {
      valid: false,
      status: "expired",
      httpStatus: 410,
      error: "This invitation token has expired. Ask your Administrator to regenerate a new link.",
    };
  }

  if (!row.profile_is_active) {
    return {
      valid: false,
      status: "disabled",
      httpStatus: 403,
      error: "This invited account is currently disabled.",
    };
  }

  const tier = resolveAccountTier({
    role: row.profile_role,
    account_tier: row.assigned_role || row.profile_account_tier,
  });
  const roleLabel = formatTierLabel(tier, false);
  const pf = row.prefill_data ?? {};
  const assignedPanels = normalizeAllowedPanels(
    tier,
    row.assigned_panels ?? row.profile_allowed_panels ?? pf.assignedPanels
  );

  const prefill: InvitationPrefillData = {
    email: row.email,
    personalEmail: String(pf.personalEmail ?? row.profile_personal_email ?? ""),
    fullName: String(pf.fullName ?? row.profile_full_name ?? ""),
    staffCode: String(pf.staffCode ?? row.profile_staff_code ?? ""),
    phoneNumber: String(pf.phoneNumber ?? row.profile_phone_number ?? ""),
    address: String(pf.address ?? row.profile_address ?? ""),
    birthDate: String(pf.birthDate ?? row.profile_birth_date ?? ""),
    assignedRole: tier,
    assignedRoleLabel: roleLabel,
    assignedPanels,
  };

  return {
    valid: true,
    invitationId: row.id,
    userId: row.user_id,
    email: row.email,
    assignedRole: tier,
    assignedRoleLabel: roleLabel,
    assignedPermissions: normalizePermissions(tier, row.assigned_permissions),
    assignedPanels,
    expiresAt: row.expires_at,
    prefill,
    invitedBy: row.creator_name
      ? {
          full_name: row.creator_name,
          staff_code: row.creator_staff_code,
          role: row.creator_role ?? "admin",
          account_tier: row.creator_tier ?? "admin",
        }
      : null,
  };
}

export async function resendInvitationForUser(params: {
  userId: string;
  actor: SessionUser;
  origin: string;
}): Promise<
  | { ok: true; invitePath: string; inviteUrl: string; token: string; expiresAt: string; resentCount: number }
  | { ok: false; httpStatus: number; error: string }
> {
  type ResendInviteRow = {
    id: string;
    email: string;
    status: string;
    expires_at: string;
    token_encrypted: string | null;
    resent_count: number;
  };
  let row: ResendInviteRow | null = null;

  if (isLocalDevDbMode()) {
    const res = await execServiceQuery<ResendInviteRow>(
      `SELECT id, email, status, expires_at::text AS expires_at, token_encrypted, resent_count
       FROM public.user_invitations
       WHERE user_id = $1 AND status = 'pending'
       ORDER BY created_at DESC LIMIT 1`,
      [params.userId]
    );
    row = res.rows[0] ?? null;
  } else {
    const admin = createSupabaseAdminClient();
    const { data } = await admin
      .from("user_invitations")
      .select("id, email, status, expires_at, token_encrypted, resent_count")
      .eq("user_id", params.userId)
      .eq("status", "pending")
      .order("created_at", { ascending: false })
      .limit(1)
      .single();
    if (data) row = data as ResendInviteRow;
  }

  if (!row) {
    return {
      ok: false,
      httpStatus: 400,
      error: "No active pending invitation found for this user. Use Regenerate Invitation instead.",
    };
  }
  if (Date.parse(row.expires_at) <= Date.now()) {
    return {
      ok: false,
      httpStatus: 400,
      error: "The latest invitation has expired. Click Regenerate Invitation to issue a fresh token.",
    };
  }
  if (!row.token_encrypted) {
    return {
      ok: false,
      httpStatus: 400,
      error: "Active invitation token is no longer retrievable; regenerate a new token instead.",
    };
  }

  const rawToken = decryptSensitiveValue(row.token_encrypted);
  const nextCount = Number(row.resent_count ?? 0) + 1;

  if (isLocalDevDbMode()) {
    await execServiceQuery(
      `UPDATE public.user_invitations
       SET resent_count = $1, last_sent_at = now(), updated_at = now()
       WHERE id = $2`,
      [nextCount, row.id]
    );
  } else {
    const admin = createSupabaseAdminClient();
    await admin
      .from("user_invitations")
      .update({
        resent_count: nextCount,
        last_sent_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", row.id);
  }

  await writeSystemAudit(params.actor, "user.invite_resent", "profiles", params.userId, null, {
    invitation_id: row.id,
    email: row.email,
    resent_count: nextCount,
    expires_at: row.expires_at,
  });

  const invitePath = `/accept-invite?email=${encodeURIComponent(row.email)}&token=${encodeURIComponent(rawToken)}`;
  return {
    ok: true,
    invitePath,
    inviteUrl: buildInvitationLink(params.origin, rawToken, row.email),
    token: rawToken,
    expiresAt: row.expires_at,
    resentCount: nextCount,
  };
}

export async function revokeInvitationForUser(params: {
  userId: string;
  actor: SessionUser;
  reason?: string;
}): Promise<{ revokedCount: number }> {
  const cleanReason = (params.reason ?? "Revoked by administrator").trim().slice(0, 240);
  let revokedIds: string[] = [];

  if (isLocalDevDbMode()) {
    const res = await execServiceQuery<{ id: string }>(
      `UPDATE public.user_invitations
       SET status = 'revoked', revoked_at = now(), revoked_by = $1,
           revoke_reason = $2, token_encrypted = NULL, updated_at = now()
       WHERE user_id = $3 AND status = 'pending'
       RETURNING id`,
      [params.actor.id, cleanReason, params.userId]
    );
    revokedIds = res.rows.map((r) => r.id);
  } else {
    const admin = createSupabaseAdminClient();
    const { data } = await admin
      .from("user_invitations")
      .update({
        status: "revoked",
        revoked_at: new Date().toISOString(),
        revoked_by: params.actor.id,
        revoke_reason: cleanReason,
        token_encrypted: null,
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", params.userId)
      .eq("status", "pending")
      .select("id");
    revokedIds = (data ?? []).map((r) => String(r.id));
  }

  if (revokedIds.length > 0) {
    await writeSystemAudit(params.actor, "user.invite_revoked", "profiles", params.userId, null, {
      revoked_invitation_ids: revokedIds,
      reason: cleanReason,
    });
  }

  return { revokedCount: revokedIds.length };
}

export async function regenerateInvitationForUser(params: {
  userId: string;
  actor: SessionUser;
  origin: string;
  expiryHours?: number;
  reason?: string;
}): Promise<
  | {
      ok: true;
      invitePath: string;
      inviteUrl: string;
      token: string;
      expiresAt: string;
      expiryHours: number;
    }
  | { ok: false; httpStatus: number; error: string }
> {
  type TargetRow = {
    id: string;
    email: string;
    personal_email: string;
    full_name: string;
    staff_code: string | null;
    phone_number: string;
    address: string;
    birth_date: string | null;
    role: "admin" | "staff";
    account_tier: string | null;
    permissions: Record<string, unknown> | null;
    allowed_panels: unknown;
    is_active: boolean;
    is_main_admin: boolean;
  };
  let target: TargetRow | null = null;
  let prevInviteId: string | null = null;

  if (isLocalDevDbMode()) {
    const [uRes, invRes] = await Promise.all([
      execServiceQuery<TargetRow>(
        `SELECT id, email, COALESCE(personal_email, '') AS personal_email, full_name, staff_code,
                phone_number, address, birth_date::text AS birth_date, role, account_tier, permissions,
                allowed_panels, is_active, COALESCE(is_main_admin, false) AS is_main_admin
         FROM public.profiles WHERE id = $1 LIMIT 1`,
        [params.userId]
      ),
      execServiceQuery<{ id: string }>(
        `SELECT id FROM public.user_invitations WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [params.userId]
      ),
    ]);
    target = uRes.rows[0] ?? null;
    prevInviteId = invRes.rows[0]?.id ?? null;
  } else {
    const admin = createSupabaseAdminClient();
    const [{ data: u }, { data: inv }] = await Promise.all([
      admin
        .from("profiles")
        .select(
          "id, email, personal_email, full_name, staff_code, phone_number, address, birth_date, role, account_tier, permissions, allowed_panels, is_active, is_main_admin"
        )
        .eq("id", params.userId)
        .single(),
      admin
        .from("user_invitations")
        .select("id")
        .eq("user_id", params.userId)
        .order("created_at", { ascending: false })
        .limit(1)
        .single(),
    ]);
    if (u) target = u as unknown as TargetRow;
    if (inv?.id) prevInviteId = String(inv.id);
  }

  if (!target) {
    return { ok: false, httpStatus: 404, error: "User not found" };
  }
  if (!target.is_active) {
    return {
      ok: false,
      httpStatus: 400,
      error: "Reactivate this account before regenerating an invitation link.",
    };
  }

  const tier = resolveAccountTier({
    role: target.role,
    is_main_admin: target.is_main_admin,
    account_tier: target.account_tier,
  });

  if (tier === "super_admin" && !params.actor.isMainAdmin && !params.actor.isSuperAdmin) {
    return {
      ok: false,
      httpStatus: 403,
      error: "Forbidden: Only a Super Admin can manage invitations for Super Admin accounts.",
    };
  }

  // Revoke any open pending invites first (single active token invariant)
  await revokeInvitationForUser({
    userId: target.id,
    actor: params.actor,
    reason: params.reason || "Superseded by regenerated invitation",
  });

  const perms = normalizePermissions(tier, target.permissions);
  const panels = target.is_main_admin
    ? [...DEFAULT_TIER_PANELS.super_admin]
    : normalizeAllowedPanels(tier, target.allowed_panels);
  const created = await createInvitationRecord({
    userId: target.id,
    email: target.email,
    assignedTier: tier,
    assignedPermissions: perms,
    assignedPanels: panels,
    prefillData: {
      email: target.email,
      personalEmail: target.personal_email || "",
      fullName: target.full_name,
      staffCode: target.staff_code || "",
      phoneNumber: target.phone_number || "",
      address: target.address || "",
      birthDate: target.birth_date || "",
      assignedRole: tier,
      assignedRoleLabel: formatTierLabel(tier, target.is_main_admin),
      assignedPanels: panels,
    },
    expiryHours: params.expiryHours ?? 48,
    createdBy: params.actor.id,
    regeneratedFromId: prevInviteId,
  });

  await writeSystemAudit(params.actor, "user.invite_regenerated", "profiles", target.id, null, {
    invitation_id: created.id,
    email: target.email,
    assigned_role: tier,
    expiry_hours: created.expiryHours,
    expires_at: created.expiresAt,
  });

  const invitePath = `/accept-invite?email=${encodeURIComponent(target.email)}&token=${encodeURIComponent(created.rawToken)}`;
  return {
    ok: true,
    invitePath,
    inviteUrl: buildInvitationLink(params.origin, created.rawToken, target.email),
    token: created.rawToken,
    expiresAt: created.expiresAt,
    expiryHours: created.expiryHours,
  };
}

export async function getUserDetailsAndHierarchy(params: {
  targetUserId: string;
  includeFullAudit: boolean;
}) {
  type FullProfileRow = {
    id: string;
    email: string;
    personal_email: string;
    full_name: string;
    role: "admin" | "staff";
    account_tier: string | null;
    permissions: Record<string, unknown> | null;
    allowed_panels?: unknown;
    is_active: boolean;
    is_main_admin: boolean;
    staff_code: string | null;
    phone_number: string;
    address: string;
    govt_id_masked: string;
    birth_date: string | null;
    invited_by: string | null;
    created_by: string | null;
    last_modified_by: string | null;
    disabled_at: string | null;
    created_at: string;
    activated_at: string | null;
    updated_at: string;
  };

  let allProfiles: FullProfileRow[] = [];
  let invitations: Array<{
    id: string;
    email: string;
    assigned_role: AccountTier;
    status: string;
    effective_status: EffectiveInvitationStatus;
    expiry_hours: number;
    expires_at: string;
    created_by: string | null;
    creator_name: string | null;
    creator_staff_code: string | null;
    creator_role: string | null;
    creator_tier: string | null;
    resent_count: number;
    last_sent_at: string;
    activated_at: string | null;
    revoked_at: string | null;
    revoke_reason: string;
    created_at: string;
  }> = [];
  let lastLogin: {
    at: string;
    ip_address: string;
    user_agent: string;
    mfa_verified: boolean;
  } | null = null;
  let auditEvents: Array<{
    id: string;
    actor_id: string | null;
    actor_email: string;
    actor_role: string;
    action: string;
    record_type: string;
    record_id: string;
    new_value: Record<string, unknown> | null;
    created_at: string;
  }> = [];

  if (isLocalDevDbMode()) {
    const [pRes, iRes, sRes, aRes] = await Promise.all([
      execServiceQuery<FullProfileRow>(
        `SELECT id, email, COALESCE(personal_email, '') AS personal_email, full_name, role,
                account_tier, permissions, allowed_panels, is_active, COALESCE(is_main_admin, false) AS is_main_admin,
                staff_code, phone_number, address, govt_id_masked, birth_date::text AS birth_date,
                invited_by, created_by, last_modified_by, disabled_at, created_at, activated_at, updated_at
         FROM public.profiles`
      ),
      execServiceQuery<{
        id: string;
        email: string;
        assigned_role: AccountTier;
        status: string;
        expiry_hours: number;
        expires_at: string;
        created_by: string | null;
        creator_name: string | null;
        creator_staff_code: string | null;
        creator_role: string | null;
        creator_tier: string | null;
        resent_count: number;
        last_sent_at: string;
        activated_at: string | null;
        revoked_at: string | null;
        revoke_reason: string;
        created_at: string;
      }>(
        `SELECT ui.id, ui.email, ui.assigned_role, ui.status, ui.expiry_hours,
                ui.expires_at::text AS expires_at, ui.created_by,
                c.full_name AS creator_name, c.staff_code AS creator_staff_code,
                c.role AS creator_role, c.account_tier AS creator_tier,
                ui.resent_count, ui.last_sent_at::text AS last_sent_at,
                ui.activated_at::text AS activated_at, ui.revoked_at::text AS revoked_at,
                ui.revoke_reason, ui.created_at::text AS created_at
         FROM public.user_invitations ui
         LEFT JOIN public.profiles c ON c.id = ui.created_by
         WHERE ui.user_id = $1
         ORDER BY ui.created_at DESC
         LIMIT 20`,
        [params.targetUserId]
      ),
      execServiceQuery<{
        created_at: string;
        ip_address: string;
        user_agent: string;
        mfa_verified: boolean;
      }>(
        `SELECT created_at::text AS created_at, ip_address, user_agent, mfa_verified
         FROM public.user_sessions
         WHERE user_id = $1
         ORDER BY created_at DESC LIMIT 1`,
        [params.targetUserId]
      ),
      params.includeFullAudit
        ? execServiceQuery<{
            id: string;
            actor_id: string | null;
            actor_email: string;
            actor_role: string;
            action: string;
            record_type: string;
            record_id: string;
            new_value: Record<string, unknown> | null;
            created_at: string;
          }>(
            `SELECT id, actor_id, actor_email, actor_role, action, record_type, record_id, new_value, created_at::text AS created_at
             FROM public.audit_events
             WHERE actor_id = $1 OR record_id = $2
             ORDER BY created_at DESC
             LIMIT 40`,
            [params.targetUserId, params.targetUserId]
          )
        : Promise.resolve({ rows: [] }),
    ]);

    allProfiles = pRes.rows;
    invitations = iRes.rows.map((r) => ({
      ...r,
      effective_status: computeEffectiveInviteStatus(r.status, r.expires_at),
    }));
    if (sRes.rows[0]) {
      lastLogin = {
        at: sRes.rows[0].created_at,
        ip_address: sRes.rows[0].ip_address,
        user_agent: sRes.rows[0].user_agent,
        mfa_verified: sRes.rows[0].mfa_verified,
      };
    }
    auditEvents = aRes.rows;
  } else {
    const admin = createSupabaseAdminClient();
    const [pRes, iRes, sRes, aRes] = await Promise.all([
      admin
        .from("profiles")
        .select(
          "id, email, personal_email, full_name, role, account_tier, permissions, allowed_panels, is_active, is_main_admin, staff_code, phone_number, address, govt_id_masked, birth_date, invited_by, created_by, last_modified_by, disabled_at, created_at, activated_at, updated_at"
        ),
      admin
        .from("user_invitations")
        .select(
          "id, email, assigned_role, status, expiry_hours, expires_at, created_by, resent_count, last_sent_at, activated_at, revoked_at, revoke_reason, created_at"
        )
        .eq("user_id", params.targetUserId)
        .order("created_at", { ascending: false })
        .limit(20),
      admin
        .from("user_sessions")
        .select("created_at, ip_address, user_agent, mfa_verified")
        .eq("user_id", params.targetUserId)
        .order("created_at", { ascending: false })
        .limit(1)
        .single(),
      params.includeFullAudit
        ? admin
            .from("audit_events")
            .select("id, actor_id, actor_email, actor_role, action, record_type, record_id, new_value, created_at")
            .or(`actor_id.eq.${params.targetUserId},record_id.eq.${params.targetUserId}`)
            .order("created_at", { ascending: false })
            .limit(40)
        : Promise.resolve({ data: [] }),
    ]);

    allProfiles = (pRes.data ?? []) as unknown as FullProfileRow[];
    const tempMap = new Map(allProfiles.map((p) => [p.id, p]));
    invitations = (iRes.data ?? []).map((r) => {
      const c = r.created_by ? tempMap.get(String(r.created_by)) : undefined;
      return {
        id: String(r.id),
        email: String(r.email),
        assigned_role: r.assigned_role as AccountTier,
        status: String(r.status),
        effective_status: computeEffectiveInviteStatus(String(r.status), String(r.expires_at)),
        expiry_hours: Number(r.expiry_hours ?? 48),
        expires_at: String(r.expires_at),
        created_by: r.created_by ? String(r.created_by) : null,
        creator_name: c?.full_name ?? null,
        creator_staff_code: c?.staff_code ?? null,
        creator_role: c?.role ?? null,
        creator_tier: c?.account_tier ?? null,
        resent_count: Number(r.resent_count ?? 0),
        last_sent_at: String(r.last_sent_at),
        activated_at: r.activated_at ? String(r.activated_at) : null,
        revoked_at: r.revoked_at ? String(r.revoked_at) : null,
        revoke_reason: String(r.revoke_reason ?? ""),
        created_at: String(r.created_at),
      };
    });
    if (sRes.data) {
      lastLogin = {
        at: String(sRes.data.created_at),
        ip_address: String(sRes.data.ip_address ?? ""),
        user_agent: String(sRes.data.user_agent ?? ""),
        mfa_verified: Boolean(sRes.data.mfa_verified),
      };
    }
    auditEvents = (aRes.data ?? []) as typeof auditEvents;
  }

  const profileMap = new Map(allProfiles.map((p) => [p.id, p]));
  const target = profileMap.get(params.targetUserId);
  if (!target) return null;

  const toRef = (p: FullProfileRow | undefined | null): UserSummaryRef | null => {
    if (!p) return null;
    const tier = resolveAccountTier({
      role: p.role,
      is_main_admin: p.is_main_admin,
      account_tier: p.account_tier,
    });
    return {
      id: p.id,
      full_name: p.full_name,
      email: p.email,
      staff_code: p.staff_code,
      role: p.role,
      account_tier: tier,
      is_main_admin: Boolean(p.is_main_admin),
    };
  };

  const creatorId = target.created_by ?? target.invited_by;
  const createdBy = creatorId ? toRef(profileMap.get(creatorId)) : null;
  const lastModifiedBy = target.last_modified_by
    ? toRef(profileMap.get(target.last_modified_by))
    : null;

  // Build ancestor chain (root creator -> ... -> direct creator)
  const ancestors: UserSummaryRef[] = [];
  const seenAncestors = new Set<string>([target.id]);
  let cursorId = creatorId;
  while (cursorId && !seenAncestors.has(cursorId)) {
    seenAncestors.add(cursorId);
    const parent = profileMap.get(cursorId);
    if (!parent) break;
    const parentRef = toRef(parent);
    if (parentRef) ancestors.unshift(parentRef);
    cursorId = parent.created_by ?? parent.invited_by;
  }

  // Build children adjacency map and recursive descendant creation hierarchy
  const childrenMap = new Map<string, FullProfileRow[]>();
  for (const row of allProfiles) {
    const parentId = row.created_by ?? row.invited_by;
    if (!parentId || parentId === row.id) continue;
    const arr = childrenMap.get(parentId) ?? [];
    arr.push(row);
    childrenMap.set(parentId, arr);
  }

  const seenDesc = new Set<string>([target.id]);
  const buildTree = (parentId: string, depth: number): HierarchyNode[] => {
    if (depth > 8) return [];
    const list = childrenMap.get(parentId) ?? [];
    const nodes: HierarchyNode[] = [];
    for (const item of list) {
      if (seenDesc.has(item.id)) continue;
      seenDesc.add(item.id);
      const ref = toRef(item)!;
      nodes.push({
        ...ref,
        created_at: item.created_at,
        activated_at: item.activated_at,
        is_active: item.is_active,
        depth,
        children: buildTree(item.id, depth + 1),
      });
    }
    return nodes;
  };

  const targetTier = resolveAccountTier({
    role: target.role,
    is_main_admin: target.is_main_admin,
    account_tier: target.account_tier,
  });

  return {
    profile: {
      ...target,
      account_tier: targetTier,
      account_tier_label: formatTierLabel(targetTier, Boolean(target.is_main_admin)),
      permissions: normalizePermissions(targetTier, target.permissions),
      allowed_panels: target.is_main_admin
        ? [...DEFAULT_TIER_PANELS.super_admin]
        : normalizeAllowedPanels(targetTier, target.allowed_panels),
    },
    createdBy,
    lastModifiedBy,
    latestInvitation: invitations[0] ?? null,
    invitationHistory: invitations,
    lastLogin,
    creationAncestors: ancestors,
    createdDescendants: buildTree(target.id, 1),
    auditEvents,
  };
}
