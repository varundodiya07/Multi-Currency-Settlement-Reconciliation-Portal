import crypto from "node:crypto";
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

const InviteStaffSchema = z.object({
  email: z.string().trim().email(),
  fullName: z.string().trim().min(2, "Staff Full Name is required").max(120),
  staffCode: z
    .string()
    .trim()
    .min(2, "Staff ID is required")
    .max(40)
    .transform((s) => s.toUpperCase()),
  role: z.enum(["admin", "staff"]).default("staff"),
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
  // Required only if inviting directly as Admin (Main Admin 3-credential authorization)
  adminPassword: z.string().optional(),
  masterResetPin: z.string().optional(),
  authenticatorCode: z.string().optional(),
});

export async function GET() {
  try {
    await requireAdmin();

    if (isLocalDevDbMode()) {
      const res = await execServiceQuery<{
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
        disabled_at: string | null;
        created_at: string;
        invite_pending: boolean;
        totp_enabled: boolean;
        totp_enforced: boolean;
      }>(
        `SELECT p.id, p.email, COALESCE(p.personal_email, '') AS personal_email, p.full_name, p.role, p.is_active,
                COALESCE(p.is_main_admin, false) AS is_main_admin,
                p.staff_code, p.phone_number, p.address, p.govt_id_masked,
                p.birth_date::text AS birth_date, p.disabled_at, p.created_at,
                (COALESCE(u.encrypted_password, '') = '') AS invite_pending,
                COALESCE(us.totp_enabled, false) AS totp_enabled,
                COALESCE(us.totp_enforced, false) AS totp_enforced
         FROM public.profiles p
         JOIN auth.users u ON u.id = p.id
         LEFT JOIN public.user_security us ON us.user_id = p.id
         ORDER BY p.is_main_admin DESC, p.created_at ASC`
      );
      const mainAdminTotpEnabled = res.rows.some((u) => u.is_main_admin && u.totp_enabled);
      return jsonNoStore({ users: res.rows, mainAdminTotpEnabled });
    }

    const admin = createSupabaseAdminClient();
    const [{ data, error }, { data: secRows }] = await Promise.all([
      admin
        .from("profiles")
        .select(
          "id, email, personal_email, full_name, role, is_active, is_main_admin, staff_code, phone_number, address, govt_id_masked, birth_date, disabled_at, created_at"
        )
        .order("is_main_admin", { ascending: false })
        .order("created_at", { ascending: true }),
      admin.from("user_security").select("user_id, totp_enabled, totp_enforced"),
    ]);
    if (error) throw new Error(error.message);
    const secMap = new Map(
      (secRows ?? []).map((s) => [
        String(s.user_id),
        { totp_enabled: Boolean(s.totp_enabled), totp_enforced: Boolean(s.totp_enforced) },
      ])
    );

    const mapped = (data ?? []).map((u) => {
      const sec = secMap.get(String(u.id));
      return {
        ...u,
        invite_pending: false,
        totp_enabled: sec?.totp_enabled ?? false,
        totp_enforced: sec?.totp_enforced ?? false,
      };
    });
    const mainAdminTotpEnabled = mapped.some((u) => Boolean(u.is_main_admin) && u.totp_enabled);

    return jsonNoStore({ users: mapped, mainAdminTotpEnabled });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireAdmin();
    const body = InviteStaffSchema.parse(await req.json());
    const email = body.email.toLowerCase();

    let authorizedByMainAdminCode = false;

    if (body.role === "admin") {
      if (!actor.isMainAdmin) {
        return jsonNoStore(
          { error: "Forbidden: Only Main Admin can create Administrator accounts." },
          403
        );
      }
      const mainTotpRequired = await isMainAdminTotpEnabled();
      if (!body.adminPassword || !body.masterResetPin || (mainTotpRequired && !body.authenticatorCode)) {
        return jsonNoStore(
          {
            error: mainTotpRequired
              ? "Creating an Admin requires Main Admin Login Password, 10-Digit Master PIN, and Main Admin 6-Digit Authenticator Code."
              : "Creating an Admin requires Main Admin Login Password and 10-Digit Master PIN.",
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
          return jsonNoStore({ error: totpRes.error || "Invalid Main Admin Authenticator code." }, 401);
        }
        authorizedByMainAdminCode = true;
      }
    } else {
      const approval = await assertMainAdminOrSensitiveApproval(
        actor,
        req.headers.get("x-main-admin-totp")
      );
      authorizedByMainAdminCode = approval.approvedByMainAdminTotp;
    }

    const govtMasked = body.govtId ? maskIdNumber(body.govtId) : "";
    const govtEncrypted = body.govtId ? encryptSensitiveValue(body.govtId) : null;
    const birthDateVal = body.birthDate ? body.birthDate : null;
    const personalEmailVal = body.personalEmail ? body.personalEmail.toLowerCase() : "";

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

      const userId = crypto.randomUUID();
      const rawToken = crypto.randomBytes(24).toString("base64url");
      const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
      const expiresAt = Date.now() + 1000 * 60 * 60 * 48;

      await execServiceQuery(
        `INSERT INTO auth.users (id, email, encrypted_password, raw_user_meta_data)
         VALUES ($1, $2, '', $3::jsonb)`,
        [
          userId,
          email,
          JSON.stringify({
            full_name: body.fullName,
            staff_code: body.staffCode,
            invite_token_hash: tokenHash,
            invite_expires_at: expiresAt,
          }),
        ]
      );

      await execServiceQuery(
        `INSERT INTO public.profiles (
           id, email, personal_email, full_name, role, is_active, is_main_admin,
           staff_code, phone_number, address, govt_id_masked, govt_id_encrypted, birth_date, invited_by
         )
         VALUES ($1, $2, $3, $4, $5, true, false, $6, $7, $8, $9, $10, $11::date, $12)`,
        [
          userId,
          email,
          personalEmailVal,
          body.fullName,
          body.role,
          body.staffCode,
          body.phoneNumber,
          body.address,
          govtMasked,
          govtEncrypted,
          birthDateVal,
          actor.id,
        ]
      );

      await writeSystemAudit(actor, "user.invite", "profiles", userId, null, {
        email,
        personal_email: personalEmailVal,
        full_name: body.fullName,
        staff_code: body.staffCode,
        role: body.role,
        authorized_by_main_admin_totp: authorizedByMainAdminCode,
      });

      const invitePath = `/accept-invite?email=${encodeURIComponent(email)}&token=${encodeURIComponent(rawToken)}`;
      return jsonNoStore(
        {
          user: {
            id: userId,
            email,
            personal_email: personalEmailVal,
            full_name: body.fullName,
            role: body.role,
            is_active: true,
            is_main_admin: false,
            staff_code: body.staffCode,
            phone_number: body.phoneNumber,
            address: body.address,
            govt_id_masked: govtMasked,
            birth_date: birthDateVal,
            invite_pending: true,
          },
          invitePath,
        },
        201
      );
    }

    const admin = createSupabaseAdminClient();
    const { data: linkData, error: linkErr } = await admin.auth.admin.generateLink({
      type: "invite",
      email,
      options: {
        redirectTo: `${req.nextUrl.origin}/auth/callback?next=/update-password`,
        data: { full_name: body.fullName, role: body.role, staff_code: body.staffCode },
      },
    });

    if (linkErr || !linkData?.user) {
      return jsonNoStore({ error: linkErr?.message || "Failed to invite user" }, 400);
    }

    const { error: profErr } = await admin.from("profiles").insert({
      id: linkData.user.id,
      email,
      personal_email: personalEmailVal,
      full_name: body.fullName,
      role: body.role,
      is_active: true,
      is_main_admin: false,
      staff_code: body.staffCode,
      phone_number: body.phoneNumber,
      address: body.address,
      govt_id_masked: govtMasked,
      govt_id_encrypted: govtEncrypted,
      birth_date: birthDateVal,
      invited_by: actor.id,
    });
    if (profErr) {
      return jsonNoStore({ error: profErr.message }, 400);
    }

    await writeSystemAudit(actor, "user.invite", "profiles", linkData.user.id, null, {
      email,
      full_name: body.fullName,
      staff_code: body.staffCode,
      role: body.role,
      authorized_by_main_admin_totp: authorizedByMainAdminCode,
    });

    return jsonNoStore(
      {
        user: {
          id: linkData.user.id,
          email,
          full_name: body.fullName,
          role: body.role,
          is_active: true,
          is_main_admin: false,
          staff_code: body.staffCode,
        },
        inviteUrl: linkData.properties?.action_link,
      },
      201
    );
  } catch (err) {
    return handleApiError(err);
  }
}
