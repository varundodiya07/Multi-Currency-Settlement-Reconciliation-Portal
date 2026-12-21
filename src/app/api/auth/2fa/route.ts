import { NextRequest } from "next/server";
import { z } from "zod";
import {
  AuthError,
  requireAuthenticatedUser,
  verifyUserAccountPassword,
} from "@/lib/server/auth";
import { decryptSensitiveValue, encryptSensitiveValue } from "@/lib/server/crypto";
import { emitRealtimeSignal, writeSystemAudit } from "@/lib/server/db";
import { recordUserSecurityNotification } from "@/lib/server/notifications";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { execServiceQuery } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseAdminClient } from "@/lib/server/supabase";
import {
  buildTotpUri,
  generateBackupCodes,
  generateTotpSecret,
  hashOtpValue,
  verifyTotpCode,
} from "@/lib/server/totp";

const ActionSchema = z.object({
  action: z.enum([
    "begin_totp",
    "confirm_totp",
    "enforce_totp",
    "disable_totp",
    "regenerate_backup_codes",
  ]),
  code: z.string().optional(),
  currentPassword: z.string().optional(),
  adminPassword: z.string().optional(),
  targetUserId: z.string().uuid().optional(),
});

type TargetProfile = {
  id: string;
  email: string;
  role: "admin" | "staff";
  is_main_admin: boolean;
};

async function resolveTargetProfile(
  actor: { id: string; email: string; role: "admin" | "staff"; isMainAdmin: boolean },
  targetUserId?: string
): Promise<TargetProfile> {
  if (!targetUserId || targetUserId === actor.id) {
    return {
      id: actor.id,
      email: actor.email,
      role: actor.role,
      is_main_admin: actor.isMainAdmin,
    };
  }

  if (actor.role !== "admin") {
    throw new AuthError("Forbidden: Only Administrators can manage another user's 2FA settings", 403);
  }

  let target: TargetProfile | null = null;
  if (isLocalDevDbMode()) {
    const res = await execServiceQuery<TargetProfile>(
      `SELECT id, email, role, COALESCE(is_main_admin, false) AS is_main_admin
       FROM public.profiles WHERE id = $1 LIMIT 1`,
      [targetUserId]
    );
    target = res.rows[0] ?? null;
  } else {
    const admin = createSupabaseAdminClient();
    const { data, error } = await admin
      .from("profiles")
      .select("id, email, role, is_main_admin")
      .eq("id", targetUserId)
      .single();
    if (!error && data) {
      target = {
        id: String(data.id),
        email: String(data.email),
        role: data.role as "admin" | "staff",
        is_main_admin: Boolean(data.is_main_admin),
      };
    }
  }

  if (!target) {
    throw new AuthError("Target user not found", 404);
  }
  if (target.is_main_admin) {
    throw new AuthError("Forbidden: Only Main Admin can manage the Main Admin's 2FA settings", 403);
  }
  if (target.role === "admin" && !actor.isMainAdmin) {
    throw new AuthError("Forbidden: Only Main Admin can manage another Administrator's 2FA settings", 403);
  }
  return target;
}

async function getSecurityRow(userId: string) {
  if (isLocalDevDbMode()) {
    const res = await execServiceQuery<{
      user_id: string;
      totp_secret_encrypted: string | null;
      totp_enabled: boolean;
      totp_enforced: boolean;
      backup_codes_hashes: string[];
    }>(
      `SELECT user_id, totp_secret_encrypted, totp_enabled, COALESCE(totp_enforced, false) AS totp_enforced, backup_codes_hashes
       FROM public.user_security WHERE user_id = $1 LIMIT 1`,
      [userId]
    );
    return res.rows[0] ?? null;
  }

  const admin = createSupabaseAdminClient();
  const { data } = await admin
    .from("user_security")
    .select("user_id, totp_secret_encrypted, totp_enabled, totp_enforced, backup_codes_hashes")
    .eq("user_id", userId)
    .single();
  return data ?? null;
}

export async function GET(req: NextRequest) {
  try {
    const actor = await requireAuthenticatedUser();
    const targetParam = req.nextUrl.searchParams.get("targetUserId")?.trim() || undefined;
    const target = await resolveTargetProfile(actor, targetParam);
    const row = await getSecurityRow(target.id);
    const hashes = Array.isArray(row?.backup_codes_hashes) ? row.backup_codes_hashes : [];
    return jsonNoStore({
      targetUserId: target.id,
      totpEnabled: Boolean(row?.totp_enabled),
      totpEnforced: Boolean(row?.totp_enforced),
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
    const target = await resolveTargetProfile(actor, body.targetUserId);
    const isSelf = target.id === actor.id;

    if (body.action === "begin_totp") {
      const secret = generateTotpSecret();
      const encrypted = encryptSensitiveValue(secret);
      const otpauthUri = buildTotpUri(secret, target.email);

      if (isLocalDevDbMode()) {
        await execServiceQuery(
          `INSERT INTO public.user_security (user_id, totp_secret_encrypted, totp_enabled, updated_at)
           VALUES ($1, $2, false, now())
           ON CONFLICT (user_id) DO UPDATE
           SET totp_secret_encrypted = EXCLUDED.totp_secret_encrypted,
               totp_enabled = false,
               updated_at = now()`,
          [target.id, encrypted]
        );
      } else {
        const admin = createSupabaseAdminClient();
        const { error } = await admin.from("user_security").upsert({
          user_id: target.id,
          totp_secret_encrypted: encrypted,
          totp_enabled: false,
          updated_at: new Date().toISOString(),
        });
        if (error) throw new Error(error.message);
      }

      return jsonNoStore({ secret, otpauthUri, targetUserId: target.id });
    }

    if (body.action === "confirm_totp") {
      const row = await getSecurityRow(target.id);
      if (!row?.totp_secret_encrypted) {
        return jsonNoStore({ error: "Start Google Authenticator setup first before verifying" }, 400);
      }
      let secret = "";
      try {
        secret = decryptSensitiveValue(row.totp_secret_encrypted);
      } catch {
        return jsonNoStore(
          { error: "Unable to decrypt setup key. Start Google Authenticator setup again." },
          400
        );
      }
      if (!verifyTotpCode(secret, body.code || "")) {
        return jsonNoStore({ error: "Invalid 6-digit authenticator code" }, 400);
      }

      const { plain, hashes } = generateBackupCodes(8);

      if (isLocalDevDbMode()) {
        await execServiceQuery(
          `UPDATE public.user_security
           SET totp_enabled = true, totp_enforced = false, backup_codes_hashes = $1::jsonb, updated_at = now()
           WHERE user_id = $2`,
          [JSON.stringify(hashes), target.id]
        );
      } else {
        const admin = createSupabaseAdminClient();
        const { error } = await admin
          .from("user_security")
          .update({
            totp_enabled: true,
            totp_enforced: false,
            backup_codes_hashes: hashes,
            updated_at: new Date().toISOString(),
          })
          .eq("user_id", target.id);
        if (error) throw new Error(error.message);
      }

      await writeSystemAudit(actor, "auth.2fa_enabled", "profiles", target.id, null, {
        email: target.email,
        configured_by_admin: !isSelf,
      });
      await recordUserSecurityNotification({
        userId: target.id,
        role: target.role,
        title: "Google Authenticator 2FA Enabled",
        body: `Two-factor authentication is now active for ${target.email}.`,
        severity: "info",
      });
      await emitRealtimeSignal(["profiles", "audit"], target.id, "2fa_enabled");

      return jsonNoStore({
        totpEnabled: true,
        totpEnforced: false,
        backupCodes: plain,
        targetUserId: target.id,
      });
    }

    if (body.action === "enforce_totp") {
      if (isSelf) {
        return jsonNoStore({ error: "Use setup & QR verification to enable your own 2FA." }, 400);
      }

      if (isLocalDevDbMode()) {
        await execServiceQuery(
          `INSERT INTO public.user_security (user_id, totp_enforced, updated_at)
           VALUES ($1, true, now())
           ON CONFLICT (user_id) DO UPDATE
           SET totp_enforced = true, updated_at = now()`,
          [target.id]
        );
      } else {
        const admin = createSupabaseAdminClient();
        const { error } = await admin.from("user_security").upsert({
          user_id: target.id,
          totp_enforced: true,
          updated_at: new Date().toISOString(),
        });
        if (error) throw new Error(error.message);
      }

      await writeSystemAudit(actor, "auth.2fa_enforced", "profiles", target.id, null, {
        email: target.email,
        enforced_by: actor.email,
      });
      await emitRealtimeSignal(["profiles", "audit"], target.id, "2fa_enforced");

      return jsonNoStore({ totpEnforced: true, targetUserId: target.id });
    }

    if (body.action === "regenerate_backup_codes") {
      if (!isSelf) {
        return jsonNoStore({ error: "Only the account owner can regenerate backup codes." }, 403);
      }
      const row = await getSecurityRow(actor.id);
      if (!row?.totp_enabled) {
        return jsonNoStore({ error: "Enable Google Authenticator 2FA first" }, 400);
      }
      const { plain, hashes } = generateBackupCodes(8);
      if (isLocalDevDbMode()) {
        await execServiceQuery(
          `UPDATE public.user_security SET backup_codes_hashes = $1::jsonb, updated_at = now() WHERE user_id = $2`,
          [JSON.stringify(hashes), actor.id]
        );
      } else {
        const admin = createSupabaseAdminClient();
        const { error } = await admin
          .from("user_security")
          .update({ backup_codes_hashes: hashes, updated_at: new Date().toISOString() })
          .eq("user_id", actor.id);
        if (error) throw new Error(error.message);
      }
      await writeSystemAudit(actor, "auth.2fa_backup_regenerated", "profiles", actor.id, null, null);
      await emitRealtimeSignal(["audit"], actor.id, "2fa_backup_regenerated");
      return jsonNoStore({ backupCodes: plain });
    }

    if (body.action === "disable_totp") {
      if (isSelf) {
        const pwd = (body.currentPassword ?? body.adminPassword ?? "").trim();
        if (!pwd) {
          return jsonNoStore(
            { error: "Enter your current password to disable Google Authenticator." },
            400
          );
        }
        const passOk = await verifyUserAccountPassword(actor.id, actor.email, pwd);
        if (!passOk) {
          return jsonNoStore({ error: "Invalid account password." }, 401);
        }

        const row = await getSecurityRow(actor.id);
        if (row?.totp_enabled && row.totp_secret_encrypted) {
          const submittedMfa = (body.code || "").trim();
          if (!submittedMfa) {
            return jsonNoStore(
              {
                error:
                  "Enter your live 6-digit Google Authenticator code (or a backup code) to verify MFA before disabling.",
              },
              400
            );
          }
          let secret = "";
          try {
            secret = decryptSensitiveValue(row.totp_secret_encrypted);
          } catch {
            return jsonNoStore(
              { error: "Unable to decrypt existing MFA secret." },
              500
            );
          }
          const totpMatches = verifyTotpCode(secret, submittedMfa);
          const hashes = Array.isArray(row.backup_codes_hashes) ? row.backup_codes_hashes : [];
          const backupMatches = !totpMatches && hashes.includes(hashOtpValue(submittedMfa));
          if (!totpMatches && !backupMatches) {
            return jsonNoStore(
              { error: "Invalid 6-digit Google Authenticator or backup code." },
              401
            );
          }
        }
      }

      if (isLocalDevDbMode()) {
        await execServiceQuery(
          `INSERT INTO public.user_security (user_id, totp_enabled, totp_enforced, totp_secret_encrypted, backup_codes_hashes, updated_at)
           VALUES ($1, false, false, NULL, '[]'::jsonb, now())
           ON CONFLICT (user_id) DO UPDATE
           SET totp_enabled = false,
               totp_enforced = false,
               totp_secret_encrypted = NULL,
               backup_codes_hashes = '[]'::jsonb,
               updated_at = now()`,
          [target.id]
        );
      } else {
        const admin = createSupabaseAdminClient();
        const { error } = await admin.from("user_security").upsert({
          user_id: target.id,
          totp_enabled: false,
          totp_enforced: false,
          totp_secret_encrypted: null,
          backup_codes_hashes: [],
          updated_at: new Date().toISOString(),
        });
        if (error) throw new Error(error.message);
      }

      await writeSystemAudit(actor, "auth.2fa_disabled", "profiles", target.id, null, {
        email: target.email,
        disabled_by_admin: !isSelf,
      });
      await recordUserSecurityNotification({
        userId: target.id,
        role: target.role,
        title: "Google Authenticator 2FA Disabled",
        body: `Two-factor authentication was disabled for ${target.email}${!isSelf ? ` by ${actor.email}` : ""}.`,
        severity: "warning",
      });
      await emitRealtimeSignal(["profiles", "audit"], target.id, "2fa_disabled");
      return jsonNoStore({ totpEnabled: false, totpEnforced: false, targetUserId: target.id });
    }

    return jsonNoStore({ error: "Unsupported 2FA action" }, 400);
  } catch (err) {
    return handleApiError(err);
  }
}
