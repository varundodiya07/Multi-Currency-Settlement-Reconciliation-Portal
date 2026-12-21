import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { z } from "zod";
import { maskIdNumber } from "@/lib/domain/utr";
import {
  evaluatePanelAssignment,
  evaluateRoleAssignment,
  formatTierLabel,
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
import { emitRealtimeSignal, writeSystemAudit } from "@/lib/server/db";
import { handleApiError, jsonNoStore, resolveRequestOrigin } from "@/lib/server/http";
import {
  buildInvitationLink,
  createInvitationRecord,
} from "@/lib/server/invitations";
import { execServiceQuery } from "@/lib/server/local-pg";
import { fetchStaffGovernanceData } from "@/lib/server/portal-loaders";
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
    return jsonNoStore(await fetchStaffGovernanceData(actor));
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

      let { data: createdAuth, error: createErr } = await admin.auth.admin.createUser({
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
      if (
        (createErr || !createdAuth?.user) &&
        /already.*registered|exists/i.test(createErr?.message || "")
      ) {
        const { data: listedUsers } = await admin.auth.admin.listUsers({
          page: 1,
          perPage: 1000,
        });
        const orphanAuth = (listedUsers?.users ?? []).find(
          (u) => (u.email || "").toLowerCase() === email
        );
        if (orphanAuth) {
          const { data: orphanProf } = await admin
            .from("profiles")
            .select("id")
            .eq("id", orphanAuth.id)
            .single();
          if (!orphanProf) {
            await admin.auth.admin.deleteUser(orphanAuth.id).catch(() => undefined);
            const retried = await admin.auth.admin.createUser({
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
            createdAuth = retried.data;
            createErr = retried.error;
          }
        }
      }
      if (createErr || !createdAuth?.user) {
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

    let invite: Awaited<ReturnType<typeof createInvitationRecord>>;
    try {
      invite = await createInvitationRecord({
        userId: createdUserId,
        email,
        assignedTier: evalRes.resolvedTier,
        assignedPermissions: evalRes.resolvedPermissions,
        assignedPanels: panelEval.panels,
        prefillData: prefillPayload,
        expiryHours: body.expiryHours,
        createdBy: actor.id,
      });
    } catch (invErr) {
      if (isLocalDevDbMode()) {
        await execServiceQuery(`DELETE FROM public.profiles WHERE id = $1`, [createdUserId]).catch(() => undefined);
        await execServiceQuery(`DELETE FROM auth.users WHERE id = $1`, [createdUserId]).catch(() => undefined);
      } else {
        const adminCleanup = createSupabaseAdminClient();
        await adminCleanup.from("profiles").delete().eq("id", createdUserId);
        await adminCleanup.auth.admin.deleteUser(createdUserId).catch(() => undefined);
      }
      throw invErr;
    }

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
    await emitRealtimeSignal(
      ["profiles", "user_invitations", "audit"],
      createdUserId,
      "invite_created"
    );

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
