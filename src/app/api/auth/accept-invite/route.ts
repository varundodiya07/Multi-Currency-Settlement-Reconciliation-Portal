import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { z } from "zod";
import { getDefaultLandingPath } from "@/lib/domain/permissions";
import {
  LOCAL_SESSION_COOKIE,
  createLocalSessionToken,
  deriveCloudSessionTokenId,
  hashPasswordLocal,
  recordUserSession,
} from "@/lib/server/auth";
import { emitRealtimeSignal, writeSystemAudit } from "@/lib/server/db";
import { handleApiError, isHttpsRequest, jsonNoStore, rateLimitedResponse } from "@/lib/server/http";
import { lookupInvitationByToken } from "@/lib/server/invitations";
import { execServiceQuery } from "@/lib/server/local-pg";
import { checkRateLimit, getClientIp, resetRateLimit } from "@/lib/server/rate-limit";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseAdminClient, createSupabaseServerClient } from "@/lib/server/supabase";

const AcceptInviteSchema = z.object({
  email: z.string().trim().email().optional().or(z.literal("")),
  token: z.string().trim().min(12, "Enter a valid invitation token"),
  fullName: z.string().trim().min(2, "Full Name is required").max(120),
  staffCode: z
    .string()
    .trim()
    .min(2, "User / Staff ID is required")
    .max(40)
    .transform((s) => s.toUpperCase()),
  personalEmail: z
    .string()
    .trim()
    .max(160)
    .optional()
    .default("")
    .refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "Invalid personal email"),
  phoneNumber: z.string().trim().max(24).optional().default(""),
  address: z.string().trim().max(300).optional().default(""),
  birthDate: z
    .string()
    .trim()
    .optional()
    .default("")
    .refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), "Birth date must be YYYY-MM-DD"),
  password: z.string().min(10, "Password must be at least 10 characters").max(128),
});

export async function GET(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = checkRateLimit(`invite-lookup:${ip}`, 40, 15 * 60 * 1000);
    if (!rl.allowed) {
      return rateLimitedResponse(rl.retryAfterSeconds);
    }

    const token = req.nextUrl.searchParams.get("token")?.trim() || "";
    const email = req.nextUrl.searchParams.get("email")?.trim().toLowerCase() || "";
    if (!token) {
      return jsonNoStore({ valid: false, status: "missing", error: "Invitation token is required." }, 400);
    }

    const result = await lookupInvitationByToken(token, email || undefined);
    if (!result.valid) {
      return jsonNoStore(
        { valid: false, status: result.status, error: result.error },
        result.httpStatus
      );
    }

    return jsonNoStore({
      valid: true,
      status: "pending",
      email: result.email,
      fullName: result.prefill.fullName,
      staffCode: result.prefill.staffCode,
      personalEmail: result.prefill.personalEmail,
      phoneNumber: result.prefill.phoneNumber,
      address: result.prefill.address,
      birthDate: result.prefill.birthDate,
      assignedRole: result.assignedRole,
      assignedRoleLabel: result.assignedRoleLabel,
      assignedPanels: result.assignedPanels,
      expiresAt: result.expiresAt,
      invitedBy: result.invitedBy,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const limitKey = `invite:${ip}`;
    const rl = checkRateLimit(limitKey, 20, 15 * 60 * 1000);
    if (!rl.allowed) {
      return rateLimitedResponse(rl.retryAfterSeconds);
    }

    const body = AcceptInviteSchema.parse(await req.json());
    const submittedEmail = (body.email || "").trim().toLowerCase() || undefined;

    // Server-side verification & anti-tampering (client cannot alter email, role, or permissions)
    const lookup = await lookupInvitationByToken(body.token, submittedEmail);
    if (!lookup.valid) {
      return jsonNoStore({ error: lookup.error, status: lookup.status }, lookup.httpStatus);
    }

    const userId = lookup.userId;
    const email = lookup.email;
    const birthDateVal = body.birthDate ? body.birthDate : null;

    if (isLocalDevDbMode()) {
      const dupCode = await execServiceQuery<{ id: string }>(
        `SELECT id FROM public.profiles WHERE upper(btrim(staff_code)) = upper(btrim($1)) AND id <> $2 LIMIT 1`,
        [body.staffCode, userId]
      );
      if (dupCode.rows.length > 0) {
        return jsonNoStore({ error: `Staff ID "${body.staffCode}" is already assigned.` }, 409);
      }

      // Single-use atomic claim (prevents double-submission / replay attacks)
      const claimRes = await execServiceQuery<{ id: string }>(
        `UPDATE public.user_invitations
         SET status = 'activated', activated_at = now(), token_encrypted = NULL, updated_at = now()
         WHERE id = $1 AND status = 'pending' AND expires_at > now()
         RETURNING id`,
        [lookup.invitationId]
      );
      if (claimRes.rows.length === 0) {
        return jsonNoStore(
          { error: "This invitation token has already been used or expired." },
          410
        );
      }

      const passwordHash = hashPasswordLocal(body.password);
      resetRateLimit(limitKey);

      await execServiceQuery(
        `UPDATE auth.users
         SET encrypted_password = $1,
             raw_user_meta_data = (raw_user_meta_data - 'invite_token_hash' - 'invite_expires_at')
               || jsonb_build_object('full_name', $2::text, 'account_tier', $3::text),
             updated_at = now()
         WHERE id = $4`,
        [passwordHash, body.fullName, lookup.assignedRole, userId]
      );

      await execServiceQuery(
        `UPDATE public.profiles
         SET full_name = $1,
             staff_code = $2,
             personal_email = COALESCE(NULLIF($3, ''), personal_email),
             phone_number = COALESCE(NULLIF($4, ''), phone_number),
             address = COALESCE(NULLIF($5, ''), address),
             birth_date = COALESCE($6::date, birth_date),
             allowed_panels = $8::jsonb,
             activated_at = COALESCE(activated_at, now()),
             last_modified_by = $7,
             updated_at = now()
         WHERE id = $7`,
        [
          body.fullName,
          body.staffCode,
          body.personalEmail ? body.personalEmail.toLowerCase() : "",
          body.phoneNumber || "",
          body.address || "",
          birthDateVal,
          userId,
          JSON.stringify(lookup.assignedPanels),
        ]
      );

      const profileRole = lookup.assignedRole === "staff" ? "staff" : "admin";
      await execServiceQuery(
        `INSERT INTO public.audit_events (actor_id, actor_email, actor_role, action, record_type, record_id, new_value)
         VALUES ($1, $2, $3, 'auth.invite_activated', 'profiles', $4, $5::jsonb)`,
        [
          userId,
          email,
          profileRole,
          userId,
          JSON.stringify({
            invitation_id: lookup.invitationId,
            email,
            role: profileRole,
            account_tier: lookup.assignedRole,
            full_name: body.fullName,
            staff_code: body.staffCode,
          }),
        ]
      );

      await emitRealtimeSignal(["profiles", "user_invitations", "audit"], userId, "invite_activated");

      const secRes = await execServiceQuery<{
        totp_enabled: boolean;
        totp_enforced: boolean;
      }>(
        `SELECT totp_enabled, totp_enforced FROM public.user_security WHERE user_id = $1 LIMIT 1`,
        [userId]
      );
      const secRow = secRes.rows[0];
      if (secRow?.totp_enforced && !secRow.totp_enabled) {
        resetRateLimit(limitKey);
        return jsonNoStore({
          user: {
            id: userId,
            email,
            fullName: body.fullName,
            role: profileRole,
            accountTier: lookup.assignedRole,
            allowedPanels: lookup.assignedPanels,
            isActive: true,
            isMainAdmin: false,
            isSuperAdmin: lookup.assignedRole === "super_admin",
            staffCode: body.staffCode,
          },
          requiresTwoFactorEnrollment: true,
          redirectTo: "/login?activated=1&mfa_setup=1",
        });
      }

      const jti = crypto.randomUUID();
      const sessionToken = createLocalSessionToken(userId, 60 * 60 * 12, jti);
      await recordUserSession({
        userId,
        sessionTokenId: jti,
        userAgent: req.headers.get("user-agent") ?? "",
        ipAddress: getClientIp(req),
        mfaVerified: false,
        rememberMe: false,
      });

      resetRateLimit(limitKey);
      const redirectTo = getDefaultLandingPath({
        role: profileRole,
        isMainAdmin: false,
        allowedPanels: lookup.assignedPanels,
      });
      const response = jsonNoStore({
        user: {
          id: userId,
          email,
          fullName: body.fullName,
          role: profileRole,
          accountTier: lookup.assignedRole,
          allowedPanels: lookup.assignedPanels,
          isActive: true,
          isMainAdmin: false,
          isSuperAdmin: lookup.assignedRole === "super_admin",
          staffCode: body.staffCode,
        },
        redirectTo,
      });
      response.cookies.set(LOCAL_SESSION_COOKIE, sessionToken, {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: isHttpsRequest(req),
        maxAge: 60 * 60 * 12,
      });
      return response;
    }

    // Supabase Cloud Mode
    const admin = createSupabaseAdminClient();
    const { data: dupStaff } = await admin
      .from("profiles")
      .select("id")
      .ilike("staff_code", body.staffCode)
      .neq("id", userId)
      .limit(1)
      .single();
    if (dupStaff) {
      return jsonNoStore({ error: `Staff ID "${body.staffCode}" is already assigned.` }, 409);
    }

    const { data: prevInv } = await admin
      .from("user_invitations")
      .select("token_encrypted")
      .eq("id", lookup.invitationId)
      .single();

    const nowIso = new Date().toISOString();
    const { data: claimed, error: claimErr } = await admin
      .from("user_invitations")
      .update({
        status: "activated",
        activated_at: nowIso,
        token_encrypted: null,
        updated_at: nowIso,
      })
      .eq("id", lookup.invitationId)
      .eq("status", "pending")
      .gt("expires_at", nowIso)
      .select("id");

    if (claimErr || !claimed || claimed.length === 0) {
      return jsonNoStore(
        { error: "This invitation token has already been used or expired." },
        410
      );
    }

    const restoreCloudInvitation = async () => {
      await admin
        .from("user_invitations")
        .update({
          status: "pending",
          activated_at: null,
          token_encrypted: prevInv?.token_encrypted ?? null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", lookup.invitationId);
    };

    const { error: pwdErr } = await admin.auth.admin.updateUserById(userId, {
      password: body.password,
      email_confirm: true,
      ban_duration: "none",
      user_metadata: {
        full_name: body.fullName,
        staff_code: body.staffCode,
        account_tier: lookup.assignedRole,
        invite_pending: false,
      },
    });
    if (pwdErr) {
      await restoreCloudInvitation();
      return jsonNoStore({ error: pwdErr.message }, 400);
    }

    const profileRole = lookup.assignedRole === "staff" ? "staff" : "admin";
    const { error: profErr } = await admin
      .from("profiles")
      .update({
        full_name: body.fullName,
        staff_code: body.staffCode,
        ...(body.personalEmail ? { personal_email: body.personalEmail.toLowerCase() } : {}),
        ...(body.phoneNumber ? { phone_number: body.phoneNumber } : {}),
        ...(body.address ? { address: body.address } : {}),
        ...(birthDateVal ? { birth_date: birthDateVal } : {}),
        allowed_panels: lookup.assignedPanels,
        activated_at: nowIso,
        last_modified_by: userId,
        updated_at: nowIso,
      })
      .eq("id", userId);
    if (profErr) {
      await restoreCloudInvitation();
      return jsonNoStore({ error: profErr.message }, 400);
    }

    await writeSystemAudit(
      {
        id: userId,
        email,
        fullName: body.fullName,
        role: profileRole,
        isActive: true,
        isMainAdmin: false,
      },
      "auth.invite_activated",
      "profiles",
      userId,
      null,
      {
        invitation_id: lookup.invitationId,
        email,
        role: profileRole,
        account_tier: lookup.assignedRole,
        full_name: body.fullName,
        staff_code: body.staffCode,
      }
    );

    await emitRealtimeSignal(["profiles", "user_invitations", "audit"], userId, "invite_activated");

    const { data: secRow } = await admin
      .from("user_security")
      .select("totp_enabled, totp_enforced")
      .eq("user_id", userId)
      .single();

    if (secRow?.totp_enforced && !secRow?.totp_enabled) {
      resetRateLimit(limitKey);
      return jsonNoStore({
        user: {
          id: userId,
          email,
          fullName: body.fullName,
          role: profileRole,
          accountTier: lookup.assignedRole,
          allowedPanels: lookup.assignedPanels,
          isActive: true,
          isMainAdmin: false,
          isSuperAdmin: lookup.assignedRole === "super_admin",
          staffCode: body.staffCode,
        },
        requiresTwoFactorEnrollment: true,
        redirectTo: "/login?activated=1&mfa_setup=1",
      });
    }

    const supabase = await createSupabaseServerClient();
    const { data: signedIn, error: signInErr } = await supabase.auth.signInWithPassword({
      email,
      password: body.password,
    });
    if (signInErr || !signedIn?.session) {
      resetRateLimit(limitKey);
      return jsonNoStore({
        user: {
          id: userId,
          email,
          fullName: body.fullName,
          role: profileRole,
          accountTier: lookup.assignedRole,
          allowedPanels: lookup.assignedPanels,
          isActive: true,
          isMainAdmin: false,
          isSuperAdmin: lookup.assignedRole === "super_admin",
          staffCode: body.staffCode,
        },
        redirectTo: "/login?activated=1",
      });
    }
    const cloudTokenId = deriveCloudSessionTokenId(signedIn.session.access_token);
    if (cloudTokenId) {
      await recordUserSession({
        userId,
        sessionTokenId: cloudTokenId,
        userAgent: req.headers.get("user-agent") ?? "",
        ipAddress: getClientIp(req),
        mfaVerified: false,
        rememberMe: false,
      });
    }

    resetRateLimit(limitKey);
    const redirectTo = getDefaultLandingPath({
      role: profileRole,
      isMainAdmin: false,
      allowedPanels: lookup.assignedPanels,
    });
    return jsonNoStore({
      user: {
        id: userId,
        email,
        fullName: body.fullName,
        role: profileRole,
        accountTier: lookup.assignedRole,
        allowedPanels: lookup.assignedPanels,
        isActive: true,
        isMainAdmin: false,
        isSuperAdmin: lookup.assignedRole === "super_admin",
        staffCode: body.staffCode,
      },
      redirectTo,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
