import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { z } from "zod";
import {
  hashPasswordLocal,
  readMasterPinHash,
  requireMainAdmin,
  verifyPasswordLocal,
  verifyUserAccountPassword,
} from "@/lib/server/auth";
import { decryptSensitiveValue } from "@/lib/server/crypto";
import { callRpc, emitRealtimeSignal, writeSystemAudit } from "@/lib/server/db";
import { generateCompletePortalArchiveHtml } from "@/lib/server/full-archive";
import { handleApiError, jsonNoStore, rateLimitedResponse } from "@/lib/server/http";
import { execServiceQuery } from "@/lib/server/local-pg";
import { checkRateLimit, getClientIp } from "@/lib/server/rate-limit";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { deletePrivateObject } from "@/lib/server/storage";
import { createSupabaseAdminClient } from "@/lib/server/supabase";
import { verifyTotpCode } from "@/lib/server/totp";

function hashChallenge(raw: string): string {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

async function readAdminTotpState(
  userId: string
): Promise<{ totpEnabled: boolean; secretEncrypted: string | null }> {
  if (isLocalDevDbMode()) {
    const res = await execServiceQuery<{
      totp_enabled: boolean;
      totp_secret_encrypted: string | null;
    }>(
      `SELECT totp_enabled, totp_secret_encrypted
       FROM public.user_security WHERE user_id = $1 LIMIT 1`,
      [userId]
    );
    const row = res.rows[0];
    return {
      totpEnabled: Boolean(row?.totp_enabled && row?.totp_secret_encrypted),
      secretEncrypted: row?.totp_secret_encrypted ?? null,
    };
  }

  const admin = createSupabaseAdminClient();
  const { data } = await admin
    .from("user_security")
    .select("totp_enabled, totp_secret_encrypted")
    .eq("user_id", userId)
    .single();
  return {
    totpEnabled: Boolean(data?.totp_enabled && data?.totp_secret_encrypted),
    secretEncrypted: (data?.totp_secret_encrypted as string | null) ?? null,
  };
}

async function createResetChallenge(
  userId: string,
  purpose: "factory_reset_step1" | "factory_reset_step2"
): Promise<string> {
  const raw = crypto.randomBytes(24).toString("base64url");
  const codeHash = hashChallenge(raw);
  const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();

  if (isLocalDevDbMode()) {
    await execServiceQuery(
      `INSERT INTO public.auth_otp_challenges (user_id, purpose, code_hash, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [userId, purpose, codeHash, expiresAt]
    );
  } else {
    const admin = createSupabaseAdminClient();
    await admin.from("auth_otp_challenges").insert({
      user_id: userId,
      purpose,
      code_hash: codeHash,
      expires_at: expiresAt,
    });
  }
  return raw;
}

async function consumeResetChallenge(
  userId: string,
  purpose: "factory_reset_step1" | "factory_reset_step2",
  rawToken: string
): Promise<boolean> {
  const codeHash = hashChallenge(rawToken);
  if (isLocalDevDbMode()) {
    const res = await execServiceQuery<{ id: string }>(
      `UPDATE public.auth_otp_challenges
       SET consumed_at = now()
       WHERE user_id = $1
         AND purpose = $2
         AND code_hash = $3
         AND consumed_at IS NULL
         AND expires_at > now()
       RETURNING id`,
      [userId, purpose, codeHash]
    );
    return res.rows.length > 0;
  }

  const admin = createSupabaseAdminClient();
  const { data } = await admin
    .from("auth_otp_challenges")
    .select("id")
    .eq("user_id", userId)
    .eq("purpose", purpose)
    .eq("code_hash", codeHash)
    .is("consumed_at", null)
    .gt("expires_at", new Date().toISOString())
    .limit(1);

  const hit = data?.[0];
  if (!hit) return false;
  await admin
    .from("auth_otp_challenges")
    .update({ consumed_at: new Date().toISOString() })
    .eq("id", hit.id);
  return true;
}

const FactoryResetPostSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("unlock_zone"),
    adminPassword: z.string().min(1),
  }),
  z.object({
    action: z.literal("set_master_pin"),
    adminPassword: z.string().min(1),
    currentMasterPin: z.string().trim().optional(),
    newMasterPin: z
      .string()
      .trim()
      .regex(/^\d{10}$/, "Master Factory-Reset PIN must be exactly 10 digits (0-9)"),
  }),
  z.object({
    action: z.literal("step1"),
    adminPassword: z.string().min(1),
  }),
  z.object({
    action: z.literal("step2"),
    challengeId: z.string().min(10),
    adminPassword: z.string().min(1),
  }),
  z.object({
    action: z.literal("step3"),
    challengeId: z.string().min(10),
    adminPassword: z.string().min(1),
    masterResetPin: z
      .string()
      .trim()
      .regex(/^\d{10}$/, "Master Factory-Reset PIN must be exactly 10 digits (0-9)"),
    authenticatorCode: z
      .string()
      .trim()
      .regex(/^\d{6}$/, "Authenticator App code must be 6 digits (0-9)"),
    confirmation: z.literal("DELETE EVERYTHING"),
    includeStaff: z.boolean().optional().default(false),
    includeCustomCurrencies: z.boolean().optional().default(false),
  }),
]);

export async function GET() {
  try {
    const actor = await requireMainAdmin();
    const [existingHash, totpState] = await Promise.all([
      readMasterPinHash(),
      readAdminTotpState(actor.id),
    ]);
    return jsonNoStore({
      hasMasterPin: Boolean(existingHash),
      totpEnabled: totpState.totpEnabled,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireMainAdmin();
    const ip = getClientIp(req);
    const rl = checkRateLimit(`factory-reset:${actor.id}:${ip}`, 20, 15 * 60_000);
    if (!rl.allowed) return rateLimitedResponse(rl.retryAfterSeconds);

    const body = FactoryResetPostSchema.parse(await req.json());

    const pwdOk = await verifyUserAccountPassword(actor.id, actor.email, body.adminPassword);
    if (!pwdOk) {
      return jsonNoStore({ error: "Invalid Admin account password." }, 401);
    }

    if (body.action === "unlock_zone") {
      await writeSystemAudit(actor, "admin.danger_zone_unlocked", "app_settings", "1", null, {
        unlocked: true,
      });
      return jsonNoStore({ unlocked: true });
    }

    if (body.action === "set_master_pin") {
      const existingHash = await readMasterPinHash();
      if (existingHash) {
        if (!body.currentMasterPin || !verifyPasswordLocal(body.currentMasterPin, existingHash)) {
          return jsonNoStore(
            { error: "Current 10-digit Master PIN is required to change the PIN." },
            401
          );
        }
      }

      const nextHash = hashPasswordLocal(body.newMasterPin);
      if (isLocalDevDbMode()) {
        await execServiceQuery(
          `UPDATE public.app_settings SET master_reset_pin_hash = $1, updated_by = $2, updated_at = now() WHERE id = 1`,
          [nextHash, actor.id]
        );
      } else {
        const admin = createSupabaseAdminClient();
        await admin
          .from("app_settings")
          .update({ master_reset_pin_hash: nextHash, updated_by: actor.id })
          .eq("id", 1);
      }

      await writeSystemAudit(actor, "admin.master_reset_pin_set", "app_settings", "1", null, {
        configured: true,
      });
      return jsonNoStore({ hasMasterPin: true });
    }

    const masterHash = await readMasterPinHash();
    if (!masterHash) {
      return jsonNoStore(
        {
          error:
            "Set your 10-Digit Master Factory-Reset Security PIN above first before initiating a permanent wipe.",
        },
        400
      );
    }

    const totpState = await readAdminTotpState(actor.id);
    if (!totpState.totpEnabled || !totpState.secretEncrypted) {
      return jsonNoStore(
        {
          error:
            "Link and verify your Authenticator App (TOTP 2FA) in Danger Zone or Account Security before performing a permanent factory reset.",
        },
        400
      );
    }

    if (body.action === "step1") {
      const challengeId = await createResetChallenge(actor.id, "factory_reset_step1");
      await writeSystemAudit(actor, "admin.factory_reset_step1", "app_settings", "1", null, {
        step: 1,
        status: "verified_admin_password",
      });
      return jsonNoStore({ step: 1, challengeId });
    }

    if (body.action === "step2") {
      const ok1 = await consumeResetChallenge(actor.id, "factory_reset_step1", body.challengeId);
      if (!ok1) {
        return jsonNoStore(
          { error: "Step 1 confirmation expired or invalid. Please restart from Notification 1 of 3." },
          400
        );
      }

      const archive = await generateCompletePortalArchiveHtml(actor);
      const nextChallengeId = await createResetChallenge(actor.id, "factory_reset_step2");

      await writeSystemAudit(actor, "admin.factory_reset_step2", "app_settings", "1", null, {
        step: 2,
        archiveFilename: archive.filename,
        summary: archive.summary,
      });

      return jsonNoStore({
        step: 2,
        nextChallengeId,
        archiveFilename: archive.filename,
        archiveHtml: archive.html,
        summary: archive.summary,
      });
    }

    // Step 3: Final verification (Admin Password 3rd time + 10-Digit Master PIN + Authenticator App TOTP + DELETE EVERYTHING)
    if (!verifyPasswordLocal(body.masterResetPin, masterHash)) {
      return jsonNoStore(
        { error: "Invalid 10-Digit Master Factory-Reset Security PIN." },
        401
      );
    }

    const totpSecret = decryptSensitiveValue(totpState.secretEncrypted);
    if (!verifyTotpCode(totpSecret, body.authenticatorCode)) {
      return jsonNoStore(
        {
          error:
            "Invalid 6-digit Authenticator App code. Enter the current live code from Google Authenticator / Authy.",
        },
        401
      );
    }

    const ok2 = await consumeResetChallenge(actor.id, "factory_reset_step2", body.challengeId);
    if (!ok2) {
      return jsonNoStore(
        { error: "Step 2 verification expired or invalid. Restart the 3-step confirmation." },
        400
      );
    }

    let objectKeys: string[] = [];
    let staffUserIds: string[] = [];

    if (isLocalDevDbMode()) {
      const filesRes = await execServiceQuery<{ object_key: string }>(
        `SELECT object_key FROM public.file_objects`
      );
      objectKeys = filesRes.rows.map((r) => r.object_key);

      if (body.includeStaff) {
        const stRes = await execServiceQuery<{ id: string }>(
          `SELECT id FROM public.profiles WHERE role = 'staff' AND id <> $1`,
          [actor.id]
        );
        staffUserIds = stRes.rows.map((r) => r.id);
      }
    } else {
      const admin = createSupabaseAdminClient();
      const { data: files } = await admin.from("file_objects").select("object_key");
      objectKeys = (files ?? []).map((f) => String(f.object_key));

      if (body.includeStaff) {
        const { data: stRows } = await admin
          .from("profiles")
          .select("id")
          .eq("role", "staff")
          .neq("id", actor.id);
        staffUserIds = (stRows ?? []).map((r) => String(r.id));
      }
    }

    for (const key of objectKeys) {
      try {
        await deletePrivateObject(key);
      } catch {
        // Continue cleanup
      }
    }

    if (isLocalDevDbMode()) {
      const backupDir = path.join(process.cwd(), ".local-data", "backups");
      if (fs.existsSync(backupDir)) {
        fs.rmSync(backupDir, { recursive: true, force: true });
      }
    }

    const result = await callRpc<Record<string, unknown>>(
      actor,
      "admin_factory_reset_portal",
      {
        p_confirmation: body.confirmation,
        p_include_staff: body.includeStaff,
        p_include_custom_currencies: body.includeCustomCurrencies,
        p_actor_id: actor.id,
      },
      ["transactions", "accounts", "daily_fx", "payouts", "transfers", "disputes", "entities"]
    );

    if (body.includeStaff && staffUserIds.length > 0) {
      if (isLocalDevDbMode()) {
        for (const uid of staffUserIds) {
          await execServiceQuery(`DELETE FROM auth.users WHERE id = $1`, [uid]);
        }
      } else {
        const admin = createSupabaseAdminClient();
        for (const uid of staffUserIds) {
          try {
            await admin.auth.admin.deleteUser(uid);
          } catch {
            // Best-effort
          }
        }
      }
    }

    await emitRealtimeSignal(
      [
        "factory_reset",
        "transactions",
        "accounts",
        "daily_fx",
        "payouts",
        "settlements",
        "transfers",
        "disputes",
        "entities",
        "profiles",
        "user_invitations",
        "currencies",
        "app_settings",
        "kyc",
        "audit",
      ],
      "factory_reset",
      "factory_reset"
    );

    return jsonNoStore({
      ...result,
      deleted_files: objectKeys.length,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
