import { NextRequest } from "next/server";
import { assertMainAdminOrSensitiveApproval, requireAdmin } from "@/lib/server/auth";
import { writeSystemAudit } from "@/lib/server/db";
import { handleApiError, jsonNoStore, resolveRequestOrigin } from "@/lib/server/http";
import { regenerateInvitationForUser } from "@/lib/server/invitations";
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
      typeof rawBody?.expiryHours === "number" && rawBody.expiryHours >= 1 && rawBody.expiryHours <= 720
        ? rawBody.expiryHours
        : 48;
    const origin = resolveRequestOrigin(req);

    if (isLocalDevDbMode()) {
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
      return jsonNoStore({
        invitePath: regen.invitePath,
        inviteUrl: regen.inviteUrl,
        token: regen.token,
        expiresAt: regen.expiresAt,
        kind: "invite_reissued",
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
      return jsonNoStore({ error: "Reactivate the account before issuing a reset link" }, 400);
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
