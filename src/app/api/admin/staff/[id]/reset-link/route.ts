import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { assertMainAdminOrSensitiveApproval, requireAdmin } from "@/lib/server/auth";
import { emitRealtimeSignal, writeSystemAudit } from "@/lib/server/db";
import { handleApiError, jsonNoStore, resolveRequestOrigin } from "@/lib/server/http";
import { regenerateInvitationForUser } from "@/lib/server/invitations";
import { execServiceQuery } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseAdminClient } from "@/lib/server/supabase";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAdmin();
    await assertMainAdminOrSensitiveApproval(actor, req.headers.get("x-main-admin-totp"));
    const { id } = await context.params;
    const rawBody = (await req.json().catch(() => ({}))) as { expiryHours?: number };
    const expiryHours =
      typeof rawBody?.expiryHours === "number" &&
      rawBody.expiryHours >= 1 &&
      rawBody.expiryHours <= 720
        ? rawBody.expiryHours
        : 48;
    const origin = resolveRequestOrigin(req);

    if (isLocalDevDbMode()) {
      const profRes = await execServiceQuery<{
        id: string;
        email: string;
        full_name: string;
        role: string;
        is_active: boolean;
        activated_at: string | null;
      }>(
        `SELECT id, email, full_name, role, is_active, activated_at::text
         FROM public.profiles
         WHERE id = $1
         LIMIT 1`,
        [id]
      );
      const profile = profRes.rows[0];
      if (!profile) {
        return jsonNoStore({ error: "User not found" }, 404);
      }
      if (!profile.is_active) {
        return jsonNoStore(
          { error: "Reactivate the account before issuing a reset link" },
          400
        );
      }

      if (!profile.activated_at) {
        const regen = await regenerateInvitationForUser({
          userId: id,
          actor,
          origin,
          expiryHours,
          reason: "Issued via activation/reset link action",
        });
        if (!regen.ok) {
          return jsonNoStore({ error: regen.error }, regen.httpStatus);
        }
        await emitRealtimeSignal(["profiles", "user_invitations", "audit"], id, "invite_reissued");
        return jsonNoStore({
          invitePath: regen.invitePath,
          inviteUrl: regen.inviteUrl,
          token: regen.token,
          expiresAt: regen.expiresAt,
          kind: "invite_reissued",
        });
      }

      const rawResetToken = `reset_${crypto.randomBytes(24).toString("base64url")}`;
      const tokenHash = crypto
        .createHash("sha256")
        .update(rawResetToken)
        .digest("hex");
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

      await execServiceQuery(
        `UPDATE public.auth_otp_challenges
         SET consumed_at = now()
         WHERE user_id = $1 AND purpose = 'password_reset' AND consumed_at IS NULL`,
        [id]
      );
      await execServiceQuery(
        `INSERT INTO public.auth_otp_challenges (user_id, purpose, code_hash, expires_at)
         VALUES ($1, 'password_reset', $2, $3)`,
        [id, tokenHash, expiresAt]
      );

      await writeSystemAudit(actor, "user.password_reset_issued", "profiles", id, null, {
        email: profile.email,
        role: profile.role,
      });
      await emitRealtimeSignal(["profiles", "audit"], id, "password_reset_issued");

      const invitePath = `/update-password?resetToken=${encodeURIComponent(rawResetToken)}`;
      return jsonNoStore({
        invitePath,
        inviteUrl: `${origin}${invitePath}`,
        token: rawResetToken,
        expiresAt,
        kind: "password_reset_issued",
      });
    }

    const admin = createSupabaseAdminClient();
    const { data: profile, error: profErr } = await admin
      .from("profiles")
      .select("id, email, full_name, role, is_active, activated_at")
      .eq("id", id)
      .single();

    if (profErr || !profile) {
      return jsonNoStore({ error: "User not found" }, 404);
    }
    if (!profile.is_active) {
      return jsonNoStore(
        { error: "Reactivate the account before issuing a reset link" },
        400
      );
    }

    if (!profile.activated_at) {
      const regen = await regenerateInvitationForUser({
        userId: id,
        actor,
        origin,
        expiryHours,
        reason: "Regenerated pending account invitation link",
      });
      if (!regen.ok) {
        return jsonNoStore({ error: regen.error }, regen.httpStatus);
      }
      await emitRealtimeSignal(["profiles", "user_invitations", "audit"], id, "invite_reissued");
      return jsonNoStore({
        invitePath: regen.invitePath,
        inviteUrl: regen.inviteUrl,
        token: regen.token,
        expiresAt: regen.expiresAt,
        kind: "invite_reissued",
      });
    }

    const { data: linkData, error: linkErr } = await admin.auth.admin.generateLink({
      type: "recovery",
      email: profile.email,
      options: {
        redirectTo: `${origin}/auth/callback?next=/update-password`,
      },
    });
    if (linkErr) {
      return jsonNoStore({ error: linkErr.message }, 400);
    }

    const hashedToken = linkData.properties?.hashed_token;
    const directResetUrl = hashedToken
      ? `${origin}/auth/callback?token_hash=${encodeURIComponent(hashedToken)}&type=recovery&next=${encodeURIComponent("/update-password")}`
      : (linkData.properties?.action_link ?? null);

    await writeSystemAudit(actor, "user.password_reset_issued", "profiles", id, null, {
      email: profile.email,
      role: profile.role,
    });
    await emitRealtimeSignal(["profiles", "audit"], id, "password_reset_issued");

    return jsonNoStore({
      inviteUrl: directResetUrl,
      kind: "password_reset_issued",
    });
  } catch (err) {
    return handleApiError(err);
  }
}
