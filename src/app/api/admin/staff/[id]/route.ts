import { NextRequest } from "next/server";
import { z } from "zod";
import { maskIdNumber } from "@/lib/domain/utr";
import {
  assertMainAdminOrSensitiveApproval,
  isMainAdminTotpEnabled,
  readMasterPinHash,
  requireAdmin,
  verifyMainAdminTotpCode,
  verifyPasswordLocal,
  verifyUserAccountPassword,
} from "@/lib/server/auth";
import { encryptSensitiveValue } from "@/lib/server/crypto";
import { writeSystemAudit } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { execServiceQuery } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseAdminClient } from "@/lib/server/supabase";

const UpdateStaffSchema = z.object({
  role: z.enum(["admin", "staff"]).optional(),
  isActive: z.boolean().optional(),
  fullName: z.string().trim().min(2).max(120).optional(),
  newEmail: z.string().trim().email("Enter a valid new email address").optional(),
  personalEmail: z
    .string()
    .trim()
    .max(160)
    .optional()
    .refine((v) => v === undefined || !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "Enter a valid personal email"),
  staffCode: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .transform((s) => s.toUpperCase())
    .optional(),
  phoneNumber: z.string().trim().max(24).optional(),
  address: z.string().trim().max(300).optional(),
  govtId: z.string().trim().max(64).optional(),
  birthDate: z
    .string()
    .trim()
    .optional()
    .refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), "Birth date must be YYYY-MM-DD"),
  // Required when Main Admin promotes Staff -> Admin OR changes Main Admin login email
  adminPassword: z.string().optional(),
  masterResetPin: z.string().optional(),
  authenticatorCode: z.string().optional(),
});

async function verifyMainAdminThreeFactors(
  actor: { id: string; email: string },
  body: { adminPassword?: string; masterResetPin?: string; authenticatorCode?: string },
  actionLabel: string
): Promise<Response | null> {
  const mainTotpRequired = await isMainAdminTotpEnabled();
  if (!body.adminPassword || !body.masterResetPin || (mainTotpRequired && !body.authenticatorCode)) {
    return jsonNoStore(
      {
        error: mainTotpRequired
          ? `${actionLabel} requires Main Admin Password, 10-Digit Master PIN, and 6-Digit Authenticator App code.`
          : `${actionLabel} requires Main Admin Password and 10-Digit Master PIN.`,
      },
      400
    );
  }
  const pwdOk = await verifyUserAccountPassword(actor.id, actor.email, body.adminPassword);
  if (!pwdOk) {
    return jsonNoStore({ error: "Invalid Main Admin login password." }, 401);
  }
  const masterHash = await readMasterPinHash();
  if (!masterHash || !verifyPasswordLocal(body.masterResetPin.trim(), masterHash)) {
    return jsonNoStore({ error: "Invalid 10-Digit Master Security PIN." }, 401);
  }
  if (mainTotpRequired) {
    const totpRes = await verifyMainAdminTotpCode(body.authenticatorCode || "");
    if (!totpRes.ok) {
      return jsonNoStore({ error: totpRes.error || "Invalid Main Admin Authenticator code." }, 401);
    }
  }
  return null;
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAdmin();
    const { id } = await context.params;
    const body = UpdateStaffSchema.parse(await req.json());

    if (id === actor.id && body.isActive === false) {
      return jsonNoStore({ error: "Cannot disable your own active Admin account" }, 400);
    }

    type PrevProfileRow = {
      id: string;
      email: string;
      personal_email: string;
      full_name: string;
      role: "admin" | "staff";
      is_active: boolean;
      is_main_admin: boolean;
      staff_code: string | null;
      phone_number: string;
      address: string;
      govt_id_masked: string;
      birth_date: string | null;
    };
    let prev: PrevProfileRow | null = null;

    if (isLocalDevDbMode()) {
      const prevRes = await execServiceQuery<PrevProfileRow>(
        `SELECT id, email, COALESCE(personal_email, '') AS personal_email, full_name, role, is_active,
                COALESCE(is_main_admin, false) AS is_main_admin,
                staff_code, phone_number, address, govt_id_masked, birth_date::text AS birth_date
         FROM public.profiles WHERE id = $1 LIMIT 1`,
        [id]
      );
      prev = prevRes.rows[0] ?? null;
    } else {
      const admin = createSupabaseAdminClient();
      const { data, error } = await admin
        .from("profiles")
        .select(
          "id, email, personal_email, full_name, role, is_active, is_main_admin, staff_code, phone_number, address, govt_id_masked, birth_date"
        )
        .eq("id", id)
        .single();
      const d = data as unknown as PrevProfileRow | null;
      if (!error && d) {
        prev = {
          ...d,
          is_main_admin: Boolean(d.is_main_admin),
        };
      }
    }

    if (!prev) {
      return jsonNoStore({ error: "User not found" }, 404);
    }

    // Protect Main Admin row strictly
    if (prev.is_main_admin) {
      if (!actor.isMainAdmin || actor.id !== prev.id) {
        return jsonNoStore(
          { error: "Forbidden: Only Main Admin can manage the Main Admin profile." },
          403
        );
      }
      if (body.role === "staff" || body.isActive === false) {
        return jsonNoStore(
          { error: "Forbidden: Main Admin account cannot be disabled or downgraded to Staff." },
          400
        );
      }
    }

    let approvedByMainAdminTotp = false;

    // Strict 3-credential escalation gate for promoting Staff -> Admin
    if (prev.role === "staff" && body.role === "admin") {
      if (!actor.isMainAdmin) {
        return jsonNoStore(
          { error: "Forbidden: Only the Main Admin can promote Staff to Administrator." },
          403
        );
      }
      const failRes = await verifyMainAdminThreeFactors(
        actor,
        body,
        "Promoting Staff to Admin"
      );
      if (failRes) return failRes;
      approvedByMainAdminTotp = true;
    } else if (body.newEmail !== undefined) {
      if (!prev.is_main_admin || !actor.isMainAdmin || actor.id !== prev.id) {
        return jsonNoStore(
          { error: "Forbidden: Only Main Admin can change the Main Admin login email." },
          403
        );
      }
      const failRes = await verifyMainAdminThreeFactors(
        actor,
        body,
        "Changing Main Admin email"
      );
      if (failRes) return failRes;
      approvedByMainAdminTotp = true;
    } else {
      // Other edits/disable/demote by Promoted Admins require Main Admin Authenticator App approval
      const check = await assertMainAdminOrSensitiveApproval(
        actor,
        req.headers.get("x-main-admin-totp")
      );
      approvedByMainAdminTotp = check.approvedByMainAdminTotp;
    }

    if (prev.role === "admin" && body.role === "staff") {
      if (isLocalDevDbMode()) {
        const countRes = await execServiceQuery<{ count: string }>(
          `SELECT COUNT(*)::text AS count FROM public.profiles WHERE role = 'admin' AND is_active = true`
        );
        if (Number(countRes.rows[0]?.count ?? "0") <= 1) {
          return jsonNoStore({ error: "Cannot demote the last active Administrator" }, 400);
        }
      } else {
        const admin = createSupabaseAdminClient();
        const { count } = await admin
          .from("profiles")
          .select("id", { count: "exact", head: true })
          .eq("role", "admin")
          .eq("is_active", true);
        if ((count ?? 0) <= 1) {
          return jsonNoStore({ error: "Cannot demote the last active Administrator" }, 400);
        }
      }
    }

    const nextEmail = body.newEmail ? body.newEmail.toLowerCase() : prev.email;
    if (body.newEmail && nextEmail === prev.email.toLowerCase()) {
      return jsonNoStore({ error: "New email address must differ from current email." }, 400);
    }
    const nextPersonalEmail =
      body.personalEmail !== undefined ? body.personalEmail.toLowerCase() : prev.personal_email;
    const nextRole = body.role ?? prev.role;
    const nextActive = body.isActive ?? prev.is_active;
    const nextName = body.fullName ?? prev.full_name;
    const nextStaffCode = body.staffCode !== undefined ? body.staffCode : prev.staff_code;
    const nextPhone = body.phoneNumber !== undefined ? body.phoneNumber : prev.phone_number;
    const nextAddress = body.address !== undefined ? body.address : prev.address;
    const nextBirthDate =
      body.birthDate !== undefined ? (body.birthDate ? body.birthDate : null) : prev.birth_date;
    const nextGovtMasked = body.govtId ? maskIdNumber(body.govtId) : prev.govt_id_masked;
    const nextGovtEncrypted = body.govtId ? encryptSensitiveValue(body.govtId) : undefined;
    const disabledAt = nextActive ? null : new Date().toISOString();

    if (isLocalDevDbMode()) {
      if (nextEmail !== prev.email) {
        const dupEmail = await execServiceQuery<{ id: string }>(
          `SELECT id FROM public.profiles WHERE lower(email) = lower($1) AND id <> $2 LIMIT 1`,
          [nextEmail, id]
        );
        if (dupEmail.rows.length > 0) {
          return jsonNoStore({ error: `Email "${nextEmail}" is already assigned to another user.` }, 409);
        }
        await execServiceQuery(
          `UPDATE auth.users SET email = $1, updated_at = now() WHERE id = $2`,
          [nextEmail, id]
        );
      }

      if (nextStaffCode && nextStaffCode !== prev.staff_code) {
        const dup = await execServiceQuery<{ id: string }>(
          `SELECT id FROM public.profiles WHERE upper(btrim(staff_code)) = upper(btrim($1)) AND id <> $2 LIMIT 1`,
          [nextStaffCode, id]
        );
        if (dup.rows.length > 0) {
          return jsonNoStore({ error: `Staff ID "${nextStaffCode}" is already assigned.` }, 409);
        }
      }

      if (nextGovtEncrypted !== undefined) {
        await execServiceQuery(
          `UPDATE public.profiles
           SET email = $1, personal_email = $2, role = $3, is_active = $4, full_name = $5, disabled_at = $6,
               staff_code = $7, phone_number = $8, address = $9, birth_date = $10::date,
               govt_id_masked = $11, govt_id_encrypted = $12, updated_at = now()
           WHERE id = $13`,
          [
            nextEmail,
            nextPersonalEmail,
            nextRole,
            nextActive,
            nextName,
            disabledAt,
            nextStaffCode,
            nextPhone,
            nextAddress,
            nextBirthDate,
            nextGovtMasked,
            nextGovtEncrypted,
            id,
          ]
        );
      } else {
        await execServiceQuery(
          `UPDATE public.profiles
           SET email = $1, personal_email = $2, role = $3, is_active = $4, full_name = $5, disabled_at = $6,
               staff_code = $7, phone_number = $8, address = $9, birth_date = $10::date,
               updated_at = now()
           WHERE id = $11`,
          [
            nextEmail,
            nextPersonalEmail,
            nextRole,
            nextActive,
            nextName,
            disabledAt,
            nextStaffCode,
            nextPhone,
            nextAddress,
            nextBirthDate,
            id,
          ]
        );
      }
    } else {
      const admin = createSupabaseAdminClient();
      if (nextEmail !== prev.email) {
        const { error: authUpdErr } = await admin.auth.admin.updateUserById(id, {
          email: nextEmail,
          email_confirm: true,
        });
        if (authUpdErr) throw new Error(authUpdErr.message);
      }

      const { error: updErr } = await admin
        .from("profiles")
        .update({
          email: nextEmail,
          personal_email: nextPersonalEmail,
          role: nextRole,
          is_active: nextActive,
          full_name: nextName,
          disabled_at: disabledAt,
          staff_code: nextStaffCode,
          phone_number: nextPhone,
          address: nextAddress,
          birth_date: nextBirthDate,
          govt_id_masked: nextGovtMasked,
          ...(nextGovtEncrypted !== undefined ? { govt_id_encrypted: nextGovtEncrypted } : {}),
        })
        .eq("id", id);
      if (updErr) throw new Error(updErr.message);

      if (nextActive !== prev.is_active) {
        await admin.auth.admin.updateUserById(id, {
          ban_duration: nextActive ? "none" : "876600h",
        });
      }
    }

    if (nextRole !== prev.role) {
      await writeSystemAudit(
        actor,
        "user.role_change",
        "profiles",
        id,
        { role: prev.role, email: prev.email },
        {
          role: nextRole,
          email: prev.email,
          authorized_by_main_admin_totp: approvedByMainAdminTotp,
        }
      );
    }
    if (nextActive !== prev.is_active) {
      await writeSystemAudit(
        actor,
        "user.status_change",
        "profiles",
        id,
        { is_active: prev.is_active, email: prev.email },
        {
          is_active: nextActive,
          email: prev.email,
          authorized_by_main_admin_totp: approvedByMainAdminTotp,
        }
      );
    }
    if (nextEmail !== prev.email) {
      await writeSystemAudit(
        actor,
        "admin.main_email_change",
        "profiles",
        id,
        { email: prev.email },
        {
          email: nextEmail,
          verified_3fa: true,
        }
      );
    }
    if (
      nextName !== prev.full_name ||
      nextPersonalEmail !== prev.personal_email ||
      nextPhone !== prev.phone_number ||
      nextAddress !== prev.address ||
      nextStaffCode !== prev.staff_code ||
      Boolean(body.govtId)
    ) {
      await writeSystemAudit(
        actor,
        "user.profile_update",
        "profiles",
        id,
        { full_name: prev.full_name, staff_code: prev.staff_code, personal_email: prev.personal_email },
        {
          full_name: nextName,
          staff_code: nextStaffCode,
          personal_email: nextPersonalEmail,
          govt_id_masked: nextGovtMasked,
          authorized_by_main_admin_totp: approvedByMainAdminTotp,
        }
      );
    }

    return jsonNoStore({
      user: {
        id,
        email: nextEmail,
        personal_email: nextPersonalEmail,
        full_name: nextName,
        role: nextRole,
        is_active: nextActive,
        is_main_admin: prev.is_main_admin,
        staff_code: nextStaffCode,
        phone_number: nextPhone,
        address: nextAddress,
        govt_id_masked: nextGovtMasked,
        birth_date: nextBirthDate,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAdmin();
    const { approvedByMainAdminTotp } = await assertMainAdminOrSensitiveApproval(
      actor,
      req.headers.get("x-main-admin-totp")
    );
    const { id } = await context.params;
    if (id === actor.id) {
      return jsonNoStore({ error: "Cannot delete your own active Admin account" }, 400);
    }

    if (isLocalDevDbMode()) {
      const userRes = await execServiceQuery<{
        id: string;
        email: string;
        role: string;
        is_main_admin: boolean;
      }>(`SELECT id, email, role, COALESCE(is_main_admin, false) AS is_main_admin FROM public.profiles WHERE id = $1`, [
        id,
      ]);
      const target = userRes.rows[0];
      if (!target) return jsonNoStore({ error: "User not found" }, 404);
      if (target.is_main_admin) {
        return jsonNoStore({ error: "Forbidden: Main Admin account cannot be deleted" }, 403);
      }
      if (target.role === "admin") {
        const countRes = await execServiceQuery<{ count: string }>(
          `SELECT COUNT(*)::text AS count FROM public.profiles WHERE role = 'admin' AND is_active = true`
        );
        if (Number(countRes.rows[0]?.count ?? "0") <= 1) {
          return jsonNoStore({ error: "Cannot delete the last active Administrator" }, 400);
        }
      }

      const refCheck = await execServiceQuery<{ has_refs: boolean }>(
        `SELECT (
           EXISTS (SELECT 1 FROM public.transactions WHERE created_by = $1 OR voided_by = $1)
           OR EXISTS (SELECT 1 FROM public.payouts WHERE created_by = $1)
           OR EXISTS (SELECT 1 FROM public.transfers WHERE created_by = $1)
           OR EXISTS (SELECT 1 FROM public.disputes WHERE created_by = $1 OR reversed_by = $1)
           OR EXISTS (SELECT 1 FROM public.kyc_records WHERE created_by = $1 OR updated_by = $1)
           OR EXISTS (SELECT 1 FROM public.file_objects WHERE uploaded_by = $1)
           OR EXISTS (SELECT 1 FROM public.audit_events WHERE actor_id = $1)
         ) AS has_refs`,
        [id]
      );

      if (refCheck.rows[0]?.has_refs) {
        return jsonNoStore(
          { error: "Staff account has immutable activity/audit history; use Disable Access instead (reversible via Recover Access)." },
          400
        );
      }

      await execServiceQuery(`DELETE FROM public.profiles WHERE id = $1`, [id]);
      await execServiceQuery(`DELETE FROM auth.users WHERE id = $1`, [id]);
      await writeSystemAudit(
        actor,
        "user.delete",
        "profiles",
        id,
        { email: target.email, role: target.role },
        { authorized_by_main_admin_totp: approvedByMainAdminTotp }
      );
      return jsonNoStore({ deleted: true, id });
    }

    const admin = createSupabaseAdminClient();
    const { data: target } = await admin
      .from("profiles")
      .select("id, email, role, is_main_admin")
      .eq("id", id)
      .single();
    if (!target) return jsonNoStore({ error: "User not found" }, 404);
    if (target.is_main_admin) {
      return jsonNoStore({ error: "Forbidden: Main Admin account cannot be deleted" }, 403);
    }
    const { count: txCount } = await admin
      .from("transactions")
      .select("id", { count: "exact", head: true })
      .or(`created_by.eq.${id},voided_by.eq.${id}`);
    const { count: auditCount } = await admin
      .from("audit_events")
      .select("id", { count: "exact", head: true })
      .eq("actor_id", id);

    if ((txCount ?? 0) > 0 || (auditCount ?? 0) > 0) {
      return jsonNoStore(
        { error: "Staff account has immutable activity/audit history; use Disable Access instead." },
        400
      );
    }

    await admin.auth.admin.deleteUser(id);
    await writeSystemAudit(
      actor,
      "user.delete",
      "profiles",
      id,
      { email: target.email, role: target.role },
      { authorized_by_main_admin_totp: approvedByMainAdminTotp }
    );
    return jsonNoStore({ deleted: true, id });
  } catch (err) {
    return handleApiError(err);
  }
}
