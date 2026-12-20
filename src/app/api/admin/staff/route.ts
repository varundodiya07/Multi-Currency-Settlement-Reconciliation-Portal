import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { z } from "zod";
import { maskIdNumber } from "@/lib/domain/utr";
import {
  DEFAULT_TIER_PANELS,
  evaluatePanelAssignment,
  evaluateRoleAssignment,
  formatTierLabel,
  normalizeAllowedPanels,
  normalizePermissions,
  resolveAccountTier,
} from "@/lib/domain/permissions";
import {
  isMainAdminTotpEnabled,
  readMasterPinHash,
  requireAdmin,
  verifyMainAdminTotpCode,
  verifyPasswordLocal,
  verifyUserAccountPassword,
} from "@/lib/server/auth";
import { encryptSensitiveValue } from "@/lib/server/crypto";
import { writeSystemAudit } from "@/lib/server/db";
import { handleApiError, jsonNoStore, resolveRequestOrigin } from "@/lib/server/http";
import {
  buildInvitationLink,
  computeEffectiveInviteStatus,
  createInvitationRecord,
} from "@/lib/server/invitations";
import { execServiceQuery } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseAdminClient } from "@/lib/server/supabase";

const PermissionsInputSchema = z
  .object({
    can_create_super_admin: z.boolean().optional(),
    can_create_admin: z.boolean().optional(),
    can_create_staff: z.boolean().optional(),
    can_manage_invitations: z.boolean().optional(),
    can_manage_roles: z.boolean().optional(),
    can_view_audit: z.boolean().optional(),
    can_manage_settings: z.boolean().optional(),
    can_enter_transactions: z.boolean().optional(),
    can_log_chargebacks: z.boolean().optional(),
  })
  .optional();

const InviteStaffSchema = z.object({
  email: z.string().trim().email(),
  fullName: z.string().trim().min(2, "Full Name is required").max(120),
  staffCode: z
    .string()
    .trim()
    .min(2, "User / Staff ID is required")
    .max(40)
    .transform((s) => s.toUpperCase()),
  role: z.enum(["admin", "staff"]).optional(),
  accountTier: z.enum(["super_admin", "admin", "staff"]).optional(),
  permissions: PermissionsInputSchema,
  allowedPanels: z.array(z.enum(["dashboard", "bank", "data_entry", "profit", "chargeback"])).optional(),
  requireTwoFactor: z.boolean().optional(),
  expiryHours: z.coerce.number().int().min(1).max(720).optional().default(48),
  personalEmail: z
    .string()
    .trim()
    .max(160)
    .optional()
    .default("")
    .refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "Invalid personal email format"),
  phoneNumber: z.string().trim().max(24).optional().default(""),
  address: z.string().trim().max(300).optional().default(""),
  govtId: z.string().trim().max(64).optional().default(""),
  birthDate: z
    .string()
    .trim()
    .optional()
    .default("")
    .refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), "Birth date must be YYYY-MM-DD"),
  // Required when Main Admin or Super Admin creates an Admin / Super Admin
  adminPassword: z.string().optional(),
  masterResetPin: z.string().optional(),
  authenticatorCode: z.string().optional(),
});

export async function GET() {
  try {
    const actor = await requireAdmin();

    if (isLocalDevDbMode()) {
      const res = await execServiceQuery<{
        id: string;
        email: string;
        personal_email: string;
        full_name: string;
        role: "admin" | "staff";
        account_tier: string | null;
        permissions: Record<string, unknown> | null;
        allowed_panels: unknown;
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
        updated_at: string;
        created_by: string | null;
        creator_name: string | null;
        creator_staff_code: string | null;
        creator_role: string | null;
        creator_tier: string | null;
        modifier_name: string | null;
        invite_pending: boolean;
        totp_enabled: boolean;
        totp_enforced: boolean;
        inv_status: string | null;
        inv_expires_at: string | null;
        inv_resent_count: number | null;
        inv_creator_name: string | null;
        last_login_at: string | null;
        last_login_ip: string | null;
      }>(
        `SELECT p.id, p.email, COALESCE(p.personal_email, '') AS personal_email, p.full_name, p.role,
                p.account_tier, p.permissions, p.allowed_panels, p.is_active,
                COALESCE(p.is_main_admin, false) AS is_main_admin,
                p.staff_code, p.phone_number, p.address, p.govt_id_masked,
                p.birth_date::text AS birth_date, p.disabled_at::text AS disabled_at,
                p.created_at::text AS created_at, p.activated_at::text AS activated_at,
                p.updated_at::text AS updated_at,
                COALESCE(p.created_by, p.invited_by) AS created_by,
                cr.full_name AS creator_name, cr.staff_code AS creator_staff_code,
                cr.role AS creator_role, cr.account_tier AS creator_tier,
                md.full_name AS modifier_name,
                (COALESCE(u.encrypted_password, '') = '' OR (li.status = 'pending')) AS invite_pending,
                COALESCE(us.totp_enabled, false) AS totp_enabled,
                COALESCE(us.totp_enforced, false) AS totp_enforced,
                li.status AS inv_status,
                li.expires_at::text AS inv_expires_at,
                li.resent_count AS inv_resent_count,
                icr.full_name AS inv_creator_name,
                ls.created_at::text AS last_login_at,
                ls.ip_address AS last_login_ip
         FROM public.profiles p
         JOIN auth.users u ON u.id = p.id
         LEFT JOIN public.user_security us ON us.user_id = p.id
         LEFT JOIN public.profiles cr ON cr.id = COALESCE(p.created_by, p.invited_by)
         LEFT JOIN public.profiles md ON md.id = p.last_modified_by
         LEFT JOIN LATERAL (
           SELECT status, expires_at, resent_count, created_by
           FROM public.user_invitations
           WHERE user_id = p.id
           ORDER BY created_at DESC LIMIT 1
         ) li ON true
         LEFT JOIN public.profiles icr ON icr.id = li.created_by
         LEFT JOIN LATERAL (
           SELECT created_at, ip_address
           FROM public.user_sessions
           WHERE user_id = p.id
           ORDER BY created_at DESC LIMIT 1
         ) ls ON true
         ORDER BY p.is_main_admin DESC, p.created_at ASC`
      );

      const mapped = res.rows.map((u) => {
        const tier = resolveAccountTier({
          role: u.role,
          is_main_admin: u.is_main_admin,
          account_tier: u.account_tier,
        });
        const effInvite = u.inv_status
          ? computeEffectiveInviteStatus(u.inv_status, u.inv_expires_at)
          : u.invite_pending
          ? "pending"
          : u.activated_at
          ? "activated"
          : "none";
        return {
          ...u,
          account_tier: tier,
          permissions: normalizePermissions(tier, u.permissions),
          allowed_panels: u.is_main_admin
            ? [...DEFAULT_TIER_PANELS.super_admin]
            : normalizeAllowedPanels(tier, u.allowed_panels),
          invite_status: effInvite,
          invite_pending: effInvite === "pending" || (u.invite_pending && effInvite !== "revoked" && effInvite !== "activated"),
        };
      });

      const mainAdminTotpEnabled = mapped.some((u) => u.is_main_admin && u.totp_enabled);
      return jsonNoStore({
        users: mapped,
        mainAdminTotpEnabled,
        actorCapabilities: {
          isMainAdmin: actor.isMainAdmin,
          isSuperAdmin: Boolean(actor.isSuperAdmin || actor.isMainAdmin),
          accountTier: actor.accountTier ?? (actor.isMainAdmin ? "super_admin" : "admin"),
          permissions: actor.permissions,
          allowedPanels:
            actor.isMainAdmin || actor.isSuperAdmin
              ? [...DEFAULT_TIER_PANELS.super_admin]
              : normalizeAllowedPanels(actor.accountTier ?? "admin", actor.allowedPanels),
        },
      });
    }

    const admin = createSupabaseAdminClient();
    const [{ data, error }, { data: secRows }, { data: invRows }, { data: sessRows }] =
      await Promise.all([
        admin
          .from("profiles")
          .select(
            "id, email, personal_email, full_name, role, account_tier, permissions, allowed_panels, is_active, is_main_admin, staff_code, phone_number, address, govt_id_masked, birth_date, disabled_at, created_at, activated_at, updated_at, created_by, invited_by, last_modified_by"
          )
          .order("is_main_admin", { ascending: false })
          .order("created_at", { ascending: true }),
        admin.from("user_security").select("user_id, totp_enabled, totp_enforced"),
        admin
          .from("user_invitations")
          .select("user_id, status, expires_at, resent_count, created_by, created_at")
          .order("created_at", { ascending: false })
          .limit(300),
        admin
          .from("user_sessions")
          .select("user_id, created_at, ip_address")
          .order("created_at", { ascending: false })
          .limit(300),
      ]);
    if (error) throw new Error(error.message);

    const profMap = new Map((data ?? []).map((p) => [String(p.id), p]));
    const secMap = new Map(
      (secRows ?? []).map((s) => [
        String(s.user_id),
        { totp_enabled: Boolean(s.totp_enabled), totp_enforced: Boolean(s.totp_enforced) },
      ])
    );
    const latestInvMap = new Map<string, (typeof invRows extends Array<infer T> | null ? T : never)>();
    for (const inv of invRows ?? []) {
      const uid = String(inv.user_id);
      if (!latestInvMap.has(uid)) latestInvMap.set(uid, inv);
    }
    const latestSessMap = new Map<string, { created_at: string; ip_address: string }>();
    for (const s of sessRows ?? []) {
      const uid = String(s.user_id);
      if (!latestSessMap.has(uid)) {
        latestSessMap.set(uid, {
          created_at: String(s.created_at),
          ip_address: String(s.ip_address ?? ""),
        });
      }
    }

    const mapped = (data ?? []).map((u) => {
      const sec = secMap.get(String(u.id));
      const inv = latestInvMap.get(String(u.id));
      const sess = latestSessMap.get(String(u.id));
      const creatorId = u.created_by ?? u.invited_by;
      const creator = creatorId ? profMap.get(String(creatorId)) : undefined;
      const modifier = u.last_modified_by ? profMap.get(String(u.last_modified_by)) : undefined;
      const invCreator = inv?.created_by ? profMap.get(String(inv.created_by)) : undefined;
      const tier = resolveAccountTier({
        role: u.role as "admin" | "staff",
        is_main_admin: Boolean(u.is_main_admin),
        account_tier: (u.account_tier as string | null) ?? null,
      });
      const effInvite = inv
        ? computeEffectiveInviteStatus(String(inv.status), String(inv.expires_at))
        : u.activated_at
        ? "activated"
        : "none";

      return {
        ...u,
        account_tier: tier,
        permissions: normalizePermissions(tier, u.permissions as Record<string, unknown>),
        allowed_panels: Boolean(u.is_main_admin)
          ? [...DEFAULT_TIER_PANELS.super_admin]
          : normalizeAllowedPanels(tier, (u as { allowed_panels?: unknown }).allowed_panels),
        created_by: creatorId ? String(creatorId) : null,
        creator_name: creator ? String(creator.full_name) : null,
        creator_staff_code: creator?.staff_code ? String(creator.staff_code) : null,
        creator_role: creator ? String(creator.role) : null,
        creator_tier: creator?.account_tier ? String(creator.account_tier) : null,
        modifier_name: modifier ? String(modifier.full_name) : null,
        inv_status: inv ? String(inv.status) : null,
        invite_status: effInvite,
        inv_expires_at: inv ? String(inv.expires_at) : null,
        inv_resent_count: inv ? Number(inv.resent_count ?? 0) : 0,
        inv_creator_name: invCreator ? String(invCreator.full_name) : null,
        last_login_at: sess?.created_at ?? null,
        last_login_ip: sess?.ip_address ?? null,
        invite_pending: effInvite === "pending" || (!u.activated_at && effInvite !== "revoked"),
        totp_enabled: sec?.totp_enabled ?? false,
        totp_enforced: sec?.totp_enforced ?? false,
      };
    });
    const mainAdminTotpEnabled = mapped.some((u) => Boolean(u.is_main_admin) && u.totp_enabled);

    return jsonNoStore({
      users: mapped,
      mainAdminTotpEnabled,
      actorCapabilities: {
        isMainAdmin: actor.isMainAdmin,
        isSuperAdmin: Boolean(actor.isSuperAdmin || actor.isMainAdmin),
        accountTier: actor.accountTier ?? (actor.isMainAdmin ? "super_admin" : "admin"),
        permissions: actor.permissions,
        allowedPanels:
          actor.isMainAdmin || actor.isSuperAdmin
            ? [...DEFAULT_TIER_PANELS.super_admin]
            : normalizeAllowedPanels(actor.accountTier ?? "admin", actor.allowedPanels),
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireAdmin();
    const body = InviteStaffSchema.parse(await req.json());
    const email = body.email.toLowerCase();

    const targetTier = body.accountTier ?? (body.role === "admin" ? "admin" : "staff");
    const evalRes = evaluateRoleAssignment(actor, targetTier, body.permissions ?? null);
    if (!evalRes.allowed) {
      return jsonNoStore({ error: evalRes.reason }, 403);
    }

    const panelEval = evaluatePanelAssignment(actor, evalRes.resolvedTier, body.allowedPanels);
    if (!panelEval.allowed) {
      return jsonNoStore({ error: panelEval.reason }, 403);
    }

    let authorizedByMainAdminCode = false;
    const isSuperOrAdminTarget =
      evalRes.resolvedTier === "super_admin" || evalRes.resolvedTier === "admin";

    if (isSuperOrAdminTarget) {
      if (actor.isMainAdmin) {
        const mainTotpRequired = await isMainAdminTotpEnabled();
        if (
          !body.adminPassword ||
          !body.masterResetPin ||
          (mainTotpRequired && !body.authenticatorCode)
        ) {
          return jsonNoStore(
            {
              error: mainTotpRequired
                ? `Creating a ${formatTierLabel(evalRes.resolvedTier)} requires Main Admin Login Password, 10-Digit Master PIN, and Main Admin 6-Digit Authenticator Code.`
                : `Creating a ${formatTierLabel(evalRes.resolvedTier)} requires Main Admin Login Password and 10-Digit Master PIN.`,
            },
            400
          );
        }
        const pwdOk = await verifyUserAccountPassword(actor.id, actor.email, body.adminPassword);
        if (!pwdOk) {
          return jsonNoStore({ error: "Invalid Main Admin account password." }, 401);
        }
        const masterHash = await readMasterPinHash();
        if (!masterHash || !verifyPasswordLocal(body.masterResetPin.trim(), masterHash)) {
          return jsonNoStore({ error: "Invalid 10-Digit Master Security PIN." }, 401);
        }
        if (mainTotpRequired) {
          const totpRes = await verifyMainAdminTotpCode(body.authenticatorCode || "");
          if (!totpRes.ok) {
            return jsonNoStore(
              { error: totpRes.error || "Invalid Main Admin Authenticator code." },
              401
            );
          }
          authorizedByMainAdminCode = true;
        }
      } else {
        // Authorized secondary Super Admin or delegated Admin verify their own password
        if (!body.adminPassword) {
          return jsonNoStore(
            {
              error: `Enter your account password to authorize creating a ${formatTierLabel(evalRes.resolvedTier)} account.`,
            },
            400
          );
        }
        const pwdOk = await verifyUserAccountPassword(actor.id, actor.email, body.adminPassword);
        if (!pwdOk) {
          return jsonNoStore({ error: "Invalid account password." }, 401);
        }
      }
    }

    const govtMasked = body.govtId ? maskIdNumber(body.govtId) : "";
    const govtEncrypted = body.govtId ? encryptSensitiveValue(body.govtId) : null;
    const birthDateVal = body.birthDate ? body.birthDate : null;
    const personalEmailVal = body.personalEmail ? body.personalEmail.toLowerCase() : "";
    const prefillPayload = {
      email,
      personalEmail: personalEmailVal,
      fullName: body.fullName,
      staffCode: body.staffCode,
      phoneNumber: body.phoneNumber,
      address: body.address,
      birthDate: birthDateVal ?? "",
      assignedRole: evalRes.resolvedTier,
      assignedRoleLabel: formatTierLabel(evalRes.resolvedTier, false),
      assignedPanels: panelEval.panels,
    };

    let createdUserId = "";

    if (isLocalDevDbMode()) {
      const existing = await execServiceQuery<{ id: string }>(
        `SELECT id FROM public.profiles WHERE lower(email) = $1 LIMIT 1`,
        [email]
      );
      if (existing.rows.length > 0) {
        return jsonNoStore({ error: "A user with this email already exists" }, 409);
      }

      const dupCode = await execServiceQuery<{ id: string }>(
        `SELECT id FROM public.profiles WHERE upper(btrim(staff_code)) = upper(btrim($1)) LIMIT 1`,
        [body.staffCode]
      );
      if (dupCode.rows.length > 0) {
        return jsonNoStore({ error: `Staff ID "${body.staffCode}" is already assigned.` }, 409);
      }

      createdUserId = crypto.randomUUID();
      await execServiceQuery(
        `INSERT INTO auth.users (id, email, encrypted_password, raw_user_meta_data)
         VALUES ($1, $2, '', $3::jsonb)`,
        [
          createdUserId,
          email,
          JSON.stringify({
            full_name: body.fullName,
            staff_code: body.staffCode,
            account_tier: evalRes.resolvedTier,
          }),
        ]
      );

      await execServiceQuery(
        `INSERT INTO public.profiles (
           id, email, personal_email, full_name, role, account_tier, permissions, allowed_panels,
           is_active, is_main_admin, staff_code, phone_number, address,
           govt_id_masked, govt_id_encrypted, birth_date, invited_by, created_by, last_modified_by
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, true, false, $9, $10, $11, $12, $13, $14::date, $15, $15, $15)`,
        [
          createdUserId,
          email,
          personalEmailVal,
          body.fullName,
          evalRes.resolvedRole,
          evalRes.resolvedTier,
          JSON.stringify(evalRes.resolvedPermissions),
          JSON.stringify(panelEval.panels),
          body.staffCode,
          body.phoneNumber,
          body.address,
          govtMasked,
          govtEncrypted,
          birthDateVal,
          actor.id,
        ]
      );

      if (body.requireTwoFactor) {
        await execServiceQuery(
          `INSERT INTO public.user_security (user_id, totp_enabled, totp_enforced, updated_at)
           VALUES ($1, false, true, now())
           ON CONFLICT (user_id) DO UPDATE SET totp_enforced = true, updated_at = now()`,
          [createdUserId]
        );
      }
    } else {
      const admin = createSupabaseAdminClient();
      const { data: existingProf } = await admin
        .from("profiles")
        .select("id")
        .ilike("email", email)
        .limit(1)
        .single();
      if (existingProf) {
        return jsonNoStore({ error: "A user with this email already exists" }, 409);
      }

      const { data: dupStaff } = await admin
        .from("profiles")
        .select("id")
        .ilike("staff_code", body.staffCode)
        .limit(1)
        .single();
      if (dupStaff) {
        return jsonNoStore({ error: `Staff ID "${body.staffCode}" is already assigned.` }, 409);
      }

      const { data: createdAuth, error: createErr } = await admin.auth.admin.createUser({
        email,
        email_confirm: true,
        user_metadata: {
          full_name: body.fullName,
          role: evalRes.resolvedRole,
          account_tier: evalRes.resolvedTier,
          staff_code: body.staffCode,
          invite_pending: true,
        },
      });
      if (createErr || !createdAuth.user) {
        return jsonNoStore({ error: createErr?.message || "Failed to create invited account" }, 400);
      }
      createdUserId = createdAuth.user.id;

      const { error: profErr } = await admin.from("profiles").insert({
        id: createdUserId,
        email,
        personal_email: personalEmailVal,
        full_name: body.fullName,
        role: evalRes.resolvedRole,
        account_tier: evalRes.resolvedTier,
        permissions: evalRes.resolvedPermissions,
        allowed_panels: panelEval.panels,
        is_active: true,
        is_main_admin: false,
        staff_code: body.staffCode,
        phone_number: body.phoneNumber,
        address: body.address,
        govt_id_masked: govtMasked,
        govt_id_encrypted: govtEncrypted,
        birth_date: birthDateVal,
        invited_by: actor.id,
        created_by: actor.id,
        last_modified_by: actor.id,
      });
      if (profErr) {
        await admin.auth.admin.deleteUser(createdUserId).catch(() => undefined);
        return jsonNoStore({ error: profErr.message }, 400);
      }

      if (body.requireTwoFactor) {
        await admin.from("user_security").upsert({
          user_id: createdUserId,
          totp_enabled: false,
          totp_enforced: true,
          updated_at: new Date().toISOString(),
        });
      }
    }

    const invite = await createInvitationRecord({
      userId: createdUserId,
      email,
      assignedTier: evalRes.resolvedTier,
      assignedPermissions: evalRes.resolvedPermissions,
      assignedPanels: panelEval.panels,
      prefillData: prefillPayload,
      expiryHours: body.expiryHours,
      createdBy: actor.id,
    });

    await writeSystemAudit(actor, "user.invite_created", "profiles", createdUserId, null, {
      invitation_id: invite.id,
      email,
      personal_email: personalEmailVal,
      full_name: body.fullName,
      staff_code: body.staffCode,
      role: evalRes.resolvedRole,
      account_tier: evalRes.resolvedTier,
      allowed_panels: panelEval.panels,
      totp_enforced: Boolean(body.requireTwoFactor),
      expiry_hours: invite.expiryHours,
      expires_at: invite.expiresAt,
      authorized_by_main_admin_totp: authorizedByMainAdminCode,
    });

    const invitePath = `/accept-invite?email=${encodeURIComponent(email)}&token=${encodeURIComponent(invite.rawToken)}`;
    const inviteUrl = buildInvitationLink(resolveRequestOrigin(req), invite.rawToken, email);

    return jsonNoStore(
      {
        user: {
          id: createdUserId,
          email,
          personal_email: personalEmailVal,
          full_name: body.fullName,
          role: evalRes.resolvedRole,
          account_tier: evalRes.resolvedTier,
          permissions: evalRes.resolvedPermissions,
          allowed_panels: panelEval.panels,
          totp_enforced: Boolean(body.requireTwoFactor),
          is_active: true,
          is_main_admin: false,
          staff_code: body.staffCode,
          phone_number: body.phoneNumber,
          address: body.address,
          govt_id_masked: govtMasked,
          birth_date: birthDateVal,
          invite_pending: true,
          invite_status: "pending",
          inv_expires_at: invite.expiresAt,
        },
        invitePath,
        inviteUrl,
        token: invite.rawToken,
        expiresAt: invite.expiresAt,
        expiryHours: invite.expiryHours,
      },
      201
    );
  } catch (err) {
    return handleApiError(err);
  }
}
