import { NextRequest } from "next/server";
import { z } from "zod";
import {
  hashPasswordLocal,
  requireAuthenticatedUser,
  verifyUserAccountPassword,
} from "@/lib/server/auth";
import { writeSystemAudit } from "@/lib/server/db";
import { recordUserSecurityNotification } from "@/lib/server/notifications";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { execServiceQuery } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseServerClient } from "@/lib/server/supabase";

const UpdatePasswordSchema = z.object({
  currentPassword: z.string().optional(),
  requireCurrentPassword: z.boolean().optional(),
  newPassword: z.string().min(10, "Password must be at least 10 characters").max(128),
});

export async function POST(req: NextRequest) {
  try {
    const actor = await requireAuthenticatedUser();
    const body = UpdatePasswordSchema.parse(await req.json());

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

    return jsonNoStore({
      ok: true,
      redirectTo: actor.role === "admin" ? "/dashboard" : "/data-entry",
    });
  } catch (err) {
    return handleApiError(err);
  }
}
