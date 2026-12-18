import { NextRequest } from "next/server";
import { z } from "zod";
import {
  requireAuthenticatedUser,
  verifyUserAccountPassword,
} from "@/lib/server/auth";
import { decryptSensitiveValue, encryptSensitiveValue } from "@/lib/server/crypto";
import { writeSystemAudit } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { execServiceQuery } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseAdminClient } from "@/lib/server/supabase";
import {
  buildTotpUri,
  generateBackupCodes,
  generateTotpSecret,
  verifyTotpCode,
} from "@/lib/server/totp";

const ActionSchema = z.object({
  action: z.enum([
    "begin_totp",
    "confirm_totp",
    "disable_totp",
    "toggle_email_otp",
    "regenerate_backup_codes",
  ]),
  code: z.string().optional(),
  adminPassword: z.string().optional(),
  emailOtpEnabled: z.boolean().optional(),
  targetUserId: z.string().uuid().optional(),
});

async function getSecurityRow(userId: string) {
  if (isLocalDevDbMode()) {
    const res = await execServiceQuery<{
      user_id: string;
      totp_secret_encrypted: string | null;
      totp_enabled: boolean;
      backup_codes_hashes: string[];
      email_otp_enabled: boolean;
    }>(
      `SELECT user_id, totp_secret_encrypted, totp_enabled, backup_codes_hashes, email_otp_enabled
       FROM public.user_security WHERE user_id = $1 LIMIT 1`,
      [userId]
    );
    return res.rows[0] ?? null;
  }

  const admin = createSupabaseAdminClient();
  const { data } = await admin
    .from("user_security")
    .select("user_id, totp_secret_encrypted, totp_enabled, backup_codes_hashes, email_otp_enabled")
    .eq("user_id", userId)
    .single();
  return data ?? null;
}

export async function GET() {
  try {
    const actor = await requireAuthenticatedUser();
    const row = await getSecurityRow(actor.id);
    const hashes = Array.isArray(row?.backup_codes_hashes) ? row.backup_codes_hashes : [];
    return jsonNoStore({
      totpEnabled: Boolean(row?.totp_enabled),
      emailOtpEnabled: Boolean(row?.email_otp_enabled),
      hasPendingSecret: Boolean(row?.totp_secret_encrypted && !row?.totp_enabled),
      backupCodesRemaining: hashes.length,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireAuthenticatedUser();
    const body = ActionSchema.parse(await req.json());

    if (body.targetUserId && body.targetUserId !== actor.id && !actor.isMainAdmin) {
      return jsonNoStore(
        { error: "Forbidden: Only Main Admin can manage other users' 2FA" },
        403
      );
    }
    const targetId = body.targetUserId && actor.isMainAdmin ? body.targetUserId : actor.id;

    if (body.action === "begin_totp") {
      const secret = generateTotpSecret();
      const encrypted = encryptSensitiveValue(secret);
      const otpauthUri = buildTotpUri(secret, actor.email);

      if (isLocalDevDbMode()) {
        await execServiceQuery(
          `INSERT INTO public.user_security (user_id, totp_secret_encrypted, totp_enabled, updated_at)
           VALUES ($1, $2, false, now())
           ON CONFLICT (user_id) DO UPDATE
           SET totp_secret_encrypted = EXCLUDED.totp_secret_encrypted,
               totp_enabled = false,
               updated_at = now()`,
          [actor.id, encrypted]
        );
      } else {
        const admin = createSupabaseAdminClient();
        await admin.from("user_security").upsert({
          user_id: actor.id,
          totp_secret_encrypted: encrypted,
          totp_enabled: false,
          updated_at: new Date().toISOString(),
        });
      }

      return jsonNoStore({ secret, otpauthUri });
    }

    if (body.action === "confirm_totp") {
      const row = await getSecurityRow(actor.id);
      if (!row?.totp_secret_encrypted) {
        return jsonNoStore({ error: "Start 2FA setup first before verifying" }, 400);
      }
      const secret = decryptSensitiveValue(row.totp_secret_encrypted);
      if (!verifyTotpCode(secret, body.code || "")) {
        return jsonNoStore({ error: "Invalid 6-digit authenticator code" }, 400);
      }

      const { plain, hashes } = generateBackupCodes(8);

      if (isLocalDevDbMode()) {
        await execServiceQuery(
          `UPDATE public.user_security
           SET totp_enabled = true, backup_codes_hashes = $1::jsonb, updated_at = now()
           WHERE user_id = $2`,
          [JSON.stringify(hashes), actor.id]
        );
      } else {
        const admin = createSupabaseAdminClient();
        await admin
          .from("user_security")
          .update({
            totp_enabled: true,
            backup_codes_hashes: hashes,
            updated_at: new Date().toISOString(),
          })
          .eq("user_id", actor.id);
      }

      await writeSystemAudit(actor, "auth.2fa_enabled", "profiles", actor.id, null, {
        email: actor.email,
      });

      return jsonNoStore({ totpEnabled: true, backupCodes: plain });
    }

    if (body.action === "regenerate_backup_codes") {
      const row = await getSecurityRow(actor.id);
      if (!row?.totp_enabled) {
        return jsonNoStore({ error: "Enable TOTP 2FA first" }, 400);
      }
      const { plain, hashes } = generateBackupCodes(8);
      if (isLocalDevDbMode()) {
        await execServiceQuery(
          `UPDATE public.user_security SET backup_codes_hashes = $1::jsonb, updated_at = now() WHERE user_id = $2`,
          [JSON.stringify(hashes), actor.id]
        );
      } else {
        const admin = createSupabaseAdminClient();
        await admin
          .from("user_security")
          .update({ backup_codes_hashes: hashes, updated_at: new Date().toISOString() })
          .eq("user_id", actor.id);
      }
      await writeSystemAudit(actor, "auth.2fa_backup_regenerated", "profiles", actor.id, null, null);
      return jsonNoStore({ backupCodes: plain });
    }

    if (body.action === "disable_totp") {
      if (targetId === actor.id && body.adminPassword !== undefined) {
        const passOk = await verifyUserAccountPassword(actor.id, actor.email, body.adminPassword);
        if (!passOk) {
          return jsonNoStore({ error: "Invalid Admin account password." }, 401);
        }
      }

      if (isLocalDevDbMode()) {
        await execServiceQuery(
          `UPDATE public.user_security
           SET totp_enabled = false, totp_secret_encrypted = NULL, backup_codes_hashes = '[]'::jsonb, updated_at = now()
           WHERE user_id = $1`,
          [targetId]
        );
      } else {
        const admin = createSupabaseAdminClient();
        await admin
          .from("user_security")
          .update({
            totp_enabled: false,
            totp_secret_encrypted: null,
            backup_codes_hashes: [],
            updated_at: new Date().toISOString(),
          })
          .eq("user_id", targetId);
      }
      await writeSystemAudit(actor, "auth.2fa_disabled", "profiles", targetId, null, {
        reset_by_admin: targetId !== actor.id,
      });
      return jsonNoStore({ totpEnabled: false });
    }

    if (body.action === "toggle_email_otp") {
      const next = Boolean(body.emailOtpEnabled);
      if (isLocalDevDbMode()) {
        await execServiceQuery(
          `INSERT INTO public.user_security (user_id, email_otp_enabled, updated_at)
           VALUES ($1, $2, now())
           ON CONFLICT (user_id) DO UPDATE SET email_otp_enabled = EXCLUDED.email_otp_enabled, updated_at = now()`,
          [targetId, next]
        );
      } else {
        const admin = createSupabaseAdminClient();
        await admin.from("user_security").upsert({
          user_id: targetId,
          email_otp_enabled: next,
          updated_at: new Date().toISOString(),
        });
      }
      await writeSystemAudit(actor, "auth.email_otp_toggle", "profiles", targetId, null, {
        email_otp_enabled: next,
      });
      return jsonNoStore({ emailOtpEnabled: next });
    }

    return jsonNoStore({ error: "Unsupported 2FA action" }, 400);
  } catch (err) {
    return handleApiError(err);
  }
}
