import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { assertMainAdminOrSensitiveApproval, requireAdmin } from "@/lib/server/auth";
import { writeSystemAudit } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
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

    if (isLocalDevDbMode()) {
      const res = await execServiceQuery<{
        id: string;
        email: string;
        role: "admin" | "staff";
        is_active: boolean;
        encrypted_password: string;
      }>(
        `SELECT p.id, p.email, p.role, p.is_active, COALESCE(u.encrypted_password, '') AS encrypted_password
         FROM public.profiles p
         JOIN auth.users u ON u.id = p.id
         WHERE p.id = $1 LIMIT 1`,
        [id]
      );

      const target = res.rows[0];
      if (!target) {
        return jsonNoStore({ error: "User not found" }, 404);
      }
      if (!target.is_active) {
        return jsonNoStore({ error: "Reactivate the account before issuing an activation/reset link" }, 400);
      }

      const rawToken = crypto.randomBytes(24).toString("base64url");
      const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
      const expiresAt = Date.now() + 1000 * 60 * 60 * 48;

      await execServiceQuery(
        `UPDATE auth.users
         SET raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb) || $1::jsonb,
             updated_at = now()
         WHERE id = $2`,
        [
          JSON.stringify({
            invite_token_hash: tokenHash,
            invite_expires_at: expiresAt,
          }),
          id,
        ]
      );

      const kind = target.encrypted_password === "" ? "invite_reissued" : "password_reset_issued";
      await writeSystemAudit(actor, `user.${kind}`, "profiles", id, null, {
        email: target.email,
        role: target.role,
      });

      const invitePath = `/accept-invite?email=${encodeURIComponent(target.email)}&token=${encodeURIComponent(rawToken)}`;
      return jsonNoStore({ invitePath, kind });
    }

    const admin = createSupabaseAdminClient();
    const { data: profile, error: profErr } = await admin
      .from("profiles")
      .select("id, email, full_name, role, is_active")
      .eq("id", id)
      .single();

    if (profErr || !profile) {
      return jsonNoStore({ error: "User not found" }, 404);
    }
    if (!profile.is_active) {
      return jsonNoStore({ error: "Reactivate the account before issuing a reset link" }, 400);
    }

    const { data: linkData, error: linkErr } = await admin.auth.admin.generateLink({
      type: "recovery",
      email: profile.email,
      options: {
        redirectTo: `${req.nextUrl.origin}/auth/callback?next=/update-password`,
      },
    });
    if (linkErr) {
      return jsonNoStore({ error: linkErr.message }, 400);
    }

    await writeSystemAudit(actor, "user.password_reset_issued", "profiles", id, null, {
      email: profile.email,
      role: profile.role,
    });

    return jsonNoStore({
      inviteUrl: linkData.properties?.action_link ?? null,
      kind: "password_reset_issued",
    });
  } catch (err) {
    return handleApiError(err);
  }
}
