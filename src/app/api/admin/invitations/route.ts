import { NextRequest } from "next/server";
import { z } from "zod";
import { assertMainAdminOrSensitiveApproval, requireAdmin } from "@/lib/server/auth";
import { emitRealtimeSignal } from "@/lib/server/db";
import { handleApiError, jsonNoStore, resolveRequestOrigin } from "@/lib/server/http";
import {
  regenerateInvitationForUser,
  resendInvitationForUser,
  revokeInvitationForUser,
} from "@/lib/server/invitations";

const InvitationActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("resend"),
    userId: z.string().uuid(),
  }),
  z.object({
    action: z.literal("regenerate"),
    userId: z.string().uuid(),
    expiryHours: z.coerce.number().int().min(1).max(720).optional().default(48),
    reason: z.string().trim().max(240).optional(),
  }),
  z.object({
    action: z.literal("revoke"),
    userId: z.string().uuid(),
    reason: z.string().trim().max(240).optional(),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const actor = await requireAdmin();
    if (!actor.isSuperAdmin && actor.permissions?.can_manage_invitations === false) {
      return jsonNoStore(
        { error: "Forbidden: Your assigned permissions do not include managing invitations." },
        403
      );
    }

    if (!actor.isSuperAdmin) {
      await assertMainAdminOrSensitiveApproval(actor, req.headers.get("x-main-admin-totp"));
    }
    const body = InvitationActionSchema.parse(await req.json());
    const origin = resolveRequestOrigin(req);

    if (body.action === "resend") {
      const result = await resendInvitationForUser({ userId: body.userId, actor, origin });
      if (!result.ok) {
        return jsonNoStore({ error: result.error }, result.httpStatus);
      }
      await emitRealtimeSignal(["user_invitations", "profiles", "audit"], body.userId, "invitation_resend");
      return jsonNoStore(result);
    }

    if (body.action === "regenerate") {
      const result = await regenerateInvitationForUser({
        userId: body.userId,
        actor,
        origin,
        expiryHours: body.expiryHours,
        reason: body.reason,
      });
      if (!result.ok) {
        return jsonNoStore({ error: result.error }, result.httpStatus);
      }
      await emitRealtimeSignal(["user_invitations", "profiles", "audit"], body.userId, "invitation_regenerate");
      return jsonNoStore(result);
    }

    const revoked = await revokeInvitationForUser({
      userId: body.userId,
      actor,
      reason: body.reason,
    });
    await emitRealtimeSignal(["user_invitations", "profiles", "audit"], body.userId, "invitation_revoke");
    return jsonNoStore({ ok: true, revokedCount: revoked.revokedCount });
  } catch (err) {
    return handleApiError(err);
  }
}
