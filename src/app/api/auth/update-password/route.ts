import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { z } from "zod";
import {
  getDefaultLandingPath,
  normalizeAllowedPanels,
  resolveAccountTier,
} from "@/lib/domain/permissions";
import {
  createLocalSessionToken,
  hashPasswordLocal,
  LOCAL_SESSION_COOKIE,
  recordUserSession,
  requireAuthenticatedUser,
  verifyUserAccountPassword,
} from "@/lib/server/auth";
import { emitRealtimeSignal, writeSystemAudit } from "@/lib/server/db";
import { handleApiError, isHttpsRequest, jsonNoStore } from "@/lib/server/http";
import { execServiceQuery } from "@/lib/server/local-pg";
import { recordUserSecurityNotification } from "@/lib/server/notifications";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseServerClient } from "@/lib/server/supabase";
import type { UserRole } from "@/lib/types";

const UpdatePasswordSchema = z.object({
  currentPassword: z.string().optional(),
  requireCurrentPassword: z.boolean().optional(),
  resetToken: z.string().trim().min(16).max(240).optional(),
  newPassword: z.string().min(10, "Password must be at least 10 characters").max(128),
});

export async function POST(req: NextRequest) {
  try {
    const body = UpdatePasswordSchema.parse(await req.json());

    if (body.resetToken && isLocalDevDbMode()) {
      const tokenHash = crypto
        .createHash("sha256")
        .update(body.resetToken)
        .digest("hex");

      const challenge = await execServiceQuery<{ id: string; user_id: string }>(
        `UPDATE public.auth_otp_challenges
         SET consumed_at = now()
         WHERE id = (
           SELECT id
           FROM public.auth_otp_challenges
           WHERE purpose = 'password_reset'
             AND code_hash = $1
             AND consumed_at IS NULL
             AND expires_at > now()
           ORDER BY created_at DESC
           LIMIT 1
         )
         AND consumed_at IS NULL
         RETURNING id, user_id`,
        [tokenHash]
      );

      const claimed = challenge.rows[0];
      if (!claimed) {
        return jsonNoStore(
          { error: "Invalid or expired password reset link. Ask an administrator for a fresh link." },
          400
        );
      }

      const profRes = await execServiceQuery<{
        id: string;
        email: string;
        full_name: string;
        role: UserRole;
        is_active: boolean;
        is_main_admin: boolean;
        account_tier: string | null;
        allowed_panels: unknown;
      }>(
        `SELECT id, email, full_name, role, is_active, is_main_admin, account_tier, allowed_panels
         FROM public.profiles
         WHERE id = $1
         LIMIT 1`,
        [claimed.user_id]
      );
      const profile = profRes.rows[0];
      if (!profile) {
        return jsonNoStore({ error: "Account profile not found." }, 404);
      }
      if (!profile.is_active) {
        return jsonNoStore(
          { error: "Your account is currently disabled. Contact an administrator." },
          403
        );
      }

      const nextHash = hashPasswordLocal(body.newPassword);
      await execServiceQuery(
        `UPDATE auth.users SET encrypted_password = $1, updated_at = now() WHERE id = $2`,
        [nextHash, profile.id]
      );

      await execServiceQuery(
        `INSERT INTO public.audit_events (actor_id, actor_email, actor_role, action, record_type, record_id, new_value)
         VALUES ($1::uuid, $2, $3, 'auth.password_reset_completed', 'profiles', $1::text, $4::jsonb)`,
        [profile.id, profile.email, profile.role, JSON.stringify({ email: profile.email })]
      );

      await recordUserSecurityNotification({
        userId: profile.id,
        role: profile.role,
        title: "Password Reset Completed",
        body: `Account password was updated via recovery link for ${profile.email}.`,
        severity: "warning",
      });

      const sessionJti = crypto.randomUUID();
      const ttlSeconds = 60 * 60 * 12;
      const sessionToken = createLocalSessionToken(profile.id, ttlSeconds, sessionJti);
      await recordUserSession({
        userId: profile.id,
        sessionTokenId: sessionJti,
        userAgent: req.headers.get("user-agent") ?? "",
        ipAddress: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
        mfaVerified: false,
        rememberMe: false,
      });

      await emitRealtimeSignal(["profiles", "audit"], profile.id, "password_reset");

      const tier = resolveAccountTier({
        role: profile.role,
        is_main_admin: Boolean(profile.is_main_admin),
        account_tier: profile.account_tier,
      });
      const allowedPanels = Boolean(profile.is_main_admin)
        ? undefined
        : normalizeAllowedPanels(tier, profile.allowed_panels);
      const redirectTo = getDefaultLandingPath({
        role: profile.role,
        isMainAdmin: Boolean(profile.is_main_admin),
        allowedPanels,
      });

      const res = jsonNoStore({ ok: true, redirectTo });
      res.cookies.set(LOCAL_SESSION_COOKIE, sessionToken, {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: isHttpsRequest(req),
        maxAge: ttlSeconds,
      });
      return res;
    }

    const actor = await requireAuthenticatedUser();

    if (body.requireCurrentPassword && !body.currentPassword?.trim()) {
      return jsonNoStore({ error: "Current password is required" }, 400);
    }

    if (body.currentPassword?.trim()) {
      const ok = await verifyUserAccountPassword(actor.id, actor.email, body.currentPassword);
      if (!ok) {
        return jsonNoStore({ error: "Current password is incorrect" }, 403);
      }
    }

    if (isLocalDevDbMode()) {
      const nextHash = hashPasswordLocal(body.newPassword);
      await execServiceQuery(
        `UPDATE auth.users SET encrypted_password = $1, updated_at = now() WHERE id = $2`,
        [nextHash, actor.id]
      );
    } else {
      const supabase = await createSupabaseServerClient();
      const { error } = await supabase.auth.updateUser({
        password: body.newPassword,
      });
      if (error) {
        return jsonNoStore({ error: error.message }, 400);
      }
    }

    await writeSystemAudit(actor, "auth.password_updated", "profiles", actor.id, null, {
      email: actor.email,
    });
    await recordUserSecurityNotification({
      userId: actor.id,
      role: actor.role,
      title: "Password Changed",
      body: `Account password was updated for ${actor.email}.`,
      severity: "warning",
    });

    await emitRealtimeSignal(["profiles", "audit"], actor.id, "password_updated");

    return jsonNoStore({
      ok: true,
      redirectTo: getDefaultLandingPath(actor),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
