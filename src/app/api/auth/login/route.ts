import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { z } from "zod";
import {
  DEFAULT_TIER_PANELS,
  getDefaultLandingPath,
  normalizeAllowedPanels,
  resolveAccountTier,
} from "@/lib/domain/permissions";
import {
  LOCAL_SESSION_COOKIE,
  createLocalSessionToken,
  deriveCloudSessionTokenId,
  recordUserSession,
  verifyPasswordLocal,
} from "@/lib/server/auth";
import { decryptSensitiveValue, encryptSensitiveValue } from "@/lib/server/crypto";
import { handleApiError, isHttpsRequest, jsonNoStore, rateLimitedResponse } from "@/lib/server/http";
import { execServiceQuery } from "@/lib/server/local-pg";
import { checkRateLimit, getClientIp, resetRateLimit } from "@/lib/server/rate-limit";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseAdminClient, createSupabaseServerClient } from "@/lib/server/supabase";
import {
  buildTotpUri,
  generateBackupCodes,
  generateTotpSecret,
  hashOtpValue,
  verifyTotpCode,
} from "@/lib/server/totp";

const LoginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
  rememberMe: z.boolean().optional(),
  otpCode: z.string().trim().optional(),
  enrollChallengeId: z.string().trim().optional(),
});

function sha256(val: string): string {
  return crypto.createHash("sha256").update(val).digest("hex");
}

async function getSecurityRow(userId: string) {
  if (isLocalDevDbMode()) {
    const res = await execServiceQuery<{
      totp_enabled: boolean;
      totp_enforced: boolean;
      totp_secret_encrypted: string | null;
      backup_codes_hashes: string[];
    }>(
      `SELECT totp_enabled, COALESCE(totp_enforced, false) AS totp_enforced, totp_secret_encrypted, backup_codes_hashes
       FROM public.user_security WHERE user_id = $1 LIMIT 1`,
      [userId]
    );
    return res.rows[0] ?? null;
  }

  const admin = createSupabaseAdminClient();
  const { data } = await admin
    .from("user_security")
    .select("totp_enabled, totp_enforced, totp_secret_encrypted, backup_codes_hashes")
    .eq("user_id", userId)
    .single();
  return (data as {
    totp_enabled: boolean;
    totp_enforced: boolean;
    totp_secret_encrypted: string | null;
    backup_codes_hashes: string[];
  } | null) ?? null;
}

async function beginAdminEnrollment(user: { id: string; email: string }): Promise<{
  requiresAdminTotpEnrollment: true;
  challengeId: string;
  secret: string;
  otpauthUri: string;
}> {
  const existing = await getSecurityRow(user.id);
  let secret: string | null = null;
  if (existing?.totp_secret_encrypted) {
    try {
      secret = decryptSensitiveValue(existing.totp_secret_encrypted);
    } catch {
      secret = null;
    }
  }
  const resolvedSecret = secret ?? generateTotpSecret();
  const encrypted =
    secret && existing?.totp_secret_encrypted
      ? existing.totp_secret_encrypted
      : encryptSensitiveValue(resolvedSecret);
  const otpauthUri = buildTotpUri(resolvedSecret, user.email);

  const rawChallenge = crypto.randomBytes(24).toString("base64url");
  const challengeHash = sha256(rawChallenge);
  const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();

  if (isLocalDevDbMode()) {
    await execServiceQuery(
      `INSERT INTO public.user_security (user_id, totp_secret_encrypted, totp_enabled, updated_at)
       VALUES ($1, $2, false, now())
       ON CONFLICT (user_id) DO UPDATE
       SET totp_secret_encrypted = EXCLUDED.totp_secret_encrypted,
           totp_enabled = false,
           updated_at = now()`,
      [user.id, encrypted]
    );
    await execServiceQuery(
      `INSERT INTO public.auth_otp_challenges (user_id, purpose, code_hash, expires_at)
       VALUES ($1, 'admin_login_enroll', $2, $3)`,
      [user.id, challengeHash, expiresAt]
    );
  } else {
    const admin = createSupabaseAdminClient();
    const { error: secErr } = await admin.from("user_security").upsert({
      user_id: user.id,
      totp_secret_encrypted: encrypted,
      totp_enabled: false,
      updated_at: new Date().toISOString(),
    });
    if (secErr) {
      throw new Error(`Failed to initialize 2FA setup: ${secErr.message}`);
    }
    const { error: chalErr } = await admin.from("auth_otp_challenges").insert({
      user_id: user.id,
      purpose: "admin_login_enroll",
      code_hash: challengeHash,
      expires_at: expiresAt,
    });
    if (chalErr) {
      throw new Error(`Failed to create Authenticator enrollment challenge: ${chalErr.message}`);
    }
  }

  return {
    requiresAdminTotpEnrollment: true,
    challengeId: rawChallenge,
    secret: resolvedSecret,
    otpauthUri,
  };
}

async function completeAdminEnrollment(
  user: { id: string; email: string },
  enrollChallengeId: string,
  otpCode: string
): Promise<{ ok: boolean; error?: string; backupCodes?: string[] }> {
  const challengeHash = sha256(enrollChallengeId);
  const sec = await getSecurityRow(user.id);
  if (!sec?.totp_secret_encrypted) {
    return { ok: false, error: "Authenticator setup session expired. Please sign in again." };
  }

  let secret = "";
  try {
    secret = decryptSensitiveValue(sec.totp_secret_encrypted);
  } catch {
    return {
      ok: false,
      error: "Authenticator setup key could not be decrypted. Please sign in again to generate a fresh QR code.",
    };
  }
  if (!verifyTotpCode(secret, otpCode)) {
    return { ok: false, error: "Invalid 6-digit code from your Authenticator App." };
  }

  if (isLocalDevDbMode()) {
    const chRes = await execServiceQuery<{ id: string }>(
      `UPDATE public.auth_otp_challenges
       SET consumed_at = now()
       WHERE user_id = $1
         AND purpose = 'admin_login_enroll'
         AND code_hash = $2
         AND consumed_at IS NULL
         AND expires_at > now()
       RETURNING id`,
      [user.id, challengeHash]
    );
    if (chRes.rows.length === 0) {
      return { ok: false, error: "Enrollment session expired. Please submit email & password again." };
    }
    const { plain, hashes } = generateBackupCodes(8);
    await execServiceQuery(
      `UPDATE public.user_security
       SET totp_enabled = true, totp_enforced = false, backup_codes_hashes = $1::jsonb, updated_at = now()
       WHERE user_id = $2`,
      [JSON.stringify(hashes), user.id]
    );
    await execServiceQuery(
      `INSERT INTO public.audit_events (actor_id, actor_email, actor_role, action, record_type, record_id, new_value)
       VALUES ($1, $2, 'auth', 'auth.2fa_enabled', 'profiles', $3, $4::jsonb)`,
      [user.id, user.email, user.id, JSON.stringify({ via: "login_totp_enroll" })]
    ).catch(() => undefined);
    return { ok: true, backupCodes: plain };
  }

  const admin = createSupabaseAdminClient();
  const { data } = await admin
    .from("auth_otp_challenges")
    .select("id")
    .eq("user_id", user.id)
    .eq("purpose", "admin_login_enroll")
    .eq("code_hash", challengeHash)
    .is("consumed_at", null)
    .gt("expires_at", new Date().toISOString())
    .limit(1);
  if (!data?.[0]?.id) {
    return { ok: false, error: "Enrollment session expired. Please submit email & password again." };
  }
  const { error: chUpdErr } = await admin
    .from("auth_otp_challenges")
    .update({ consumed_at: new Date().toISOString() })
    .eq("id", data[0].id);
  if (chUpdErr) {
    return { ok: false, error: chUpdErr.message };
  }

  const { plain, hashes } = generateBackupCodes(8);
  const { error: secUpdErr } = await admin
    .from("user_security")
    .update({
      totp_enabled: true,
      totp_enforced: false,
      backup_codes_hashes: hashes,
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", user.id);
  if (secUpdErr) {
    return { ok: false, error: `Failed to save Authenticator link: ${secUpdErr.message}` };
  }

  await admin.from("audit_events").insert({
    actor_id: user.id,
    actor_email: user.email,
    actor_role: "auth",
    action: "auth.2fa_enabled",
    record_type: "profiles",
    record_id: user.id,
    new_value: { via: "login_totp_enroll" },
  });

  return { ok: true, backupCodes: plain };
}

async function verifyUserSecondFactor(
  user: { id: string; email: string; role: "admin" | "staff" },
  otpCode?: string,
  enrollChallengeId?: string
): Promise<
  | { ok: true; usedBackupCodeHash?: string; newlyEnrolledBackupCodes?: string[] }
  | { ok: false; requiresTwoFactor: true; error?: string }
  | { ok: false; requiresAdminTotpEnrollment: true; challengeId?: string; secret?: string; otpauthUri?: string; error?: string }
> {
  const sec = await getSecurityRow(user.id);

  // Google Authenticator is optional per account unless enabled by the user or required/enforced by Admin/Super Admin.
  if (sec?.totp_enforced && (!sec.totp_enabled || !sec.totp_secret_encrypted)) {
    if (enrollChallengeId && otpCode?.trim()) {
      const done = await completeAdminEnrollment(user, enrollChallengeId, otpCode);
      if (!done.ok) {
        return { ok: false, requiresAdminTotpEnrollment: true, error: done.error };
      }
      return { ok: true, newlyEnrolledBackupCodes: done.backupCodes };
    }
    const init = await beginAdminEnrollment(user);
    return { ok: false, ...init };
  }

  if (!sec || !sec.totp_enabled || !sec.totp_secret_encrypted) {
    return { ok: true };
  }

  if (!otpCode || !otpCode.trim()) {
    return { ok: false, requiresTwoFactor: true };
  }

  let secret = "";
  try {
    secret = decryptSensitiveValue(sec.totp_secret_encrypted);
  } catch {
    return {
      ok: false,
      requiresTwoFactor: true,
      error:
        "Stored Authenticator secret cannot be decrypted (verify server KYC_ENCRYPTION_KEY or reset your 2FA entry in Supabase).",
    };
  }
  if (verifyTotpCode(secret, otpCode)) {
    return { ok: true };
  }

  const hashes = Array.isArray(sec.backup_codes_hashes) ? sec.backup_codes_hashes : [];
  const candidateHash = hashOtpValue(otpCode);
  if (hashes.includes(candidateHash)) {
    const remaining = hashes.filter((h) => h !== candidateHash);
    if (isLocalDevDbMode()) {
      await execServiceQuery(
        `UPDATE public.user_security SET backup_codes_hashes = $1::jsonb, updated_at = now() WHERE user_id = $2`,
        [JSON.stringify(remaining), user.id]
      );
    } else {
      const admin = createSupabaseAdminClient();
      await admin
        .from("user_security")
        .update({ backup_codes_hashes: remaining, updated_at: new Date().toISOString() })
        .eq("user_id", user.id);
    }
    return { ok: true, usedBackupCodeHash: candidateHash };
  }

  return { ok: false, requiresTwoFactor: true, error: "Invalid 6-digit Authenticator or backup code" };
}

export async function POST(req: NextRequest) {
  try {
    const body = LoginSchema.parse(await req.json());
    const email = body.email.toLowerCase();
    const ip = getClientIp(req);
    const limitKey = `login:${ip}:${email}`;
    const rl = checkRateLimit(limitKey, 25, 10 * 60 * 1000);
    if (!rl.allowed) {
      return rateLimitedResponse(rl.retryAfterSeconds);
    }

    if (isLocalDevDbMode()) {
      const res = await execServiceQuery<{
        id: string;
        email: string;
        encrypted_password: string;
        full_name: string;
        role: "admin" | "staff";
        is_active: boolean;
        is_main_admin: boolean;
        staff_code: string | null;
      }>(
        `SELECT u.id, u.email, u.encrypted_password, p.full_name, p.role, p.is_active,
                COALESCE(p.is_main_admin, false) AS is_main_admin, p.account_tier, p.allowed_panels, p.staff_code
         FROM auth.users u
         JOIN public.profiles p ON p.id = u.id
         WHERE lower(u.email) = $1
         LIMIT 1`,
        [email]
      );

      const user = res.rows[0] as
        | {
            id: string;
            email: string;
            encrypted_password: string | null;
            full_name: string;
            role: "admin" | "staff";
            is_active: boolean;
            is_main_admin: boolean;
            account_tier: string | null;
            allowed_panels: unknown;
            staff_code: string | null;
          }
        | undefined;
      if (!user || !user.encrypted_password || !verifyPasswordLocal(body.password, user.encrypted_password)) {
        if (user) {
          await execServiceQuery(
            `INSERT INTO public.audit_events (actor_id, actor_email, actor_role, action, record_type, record_id, new_value)
             VALUES ($1, $2, $3, 'auth.login_failed', 'profiles', $4, $5::jsonb)`,
            [user.id, user.email, user.role, user.id, JSON.stringify({ ip })]
          ).catch(() => undefined);
        }
        return jsonNoStore({ error: "Invalid email or password" }, 401);
      }
      if (!user.is_active) {
        return jsonNoStore({ error: "Account is disabled. Contact your administrator." }, 403);
      }

      const mfa = await verifyUserSecondFactor(
        { id: user.id, email: user.email, role: user.role },
        body.otpCode,
        body.enrollChallengeId
      );
      if (!mfa.ok) {
        if ("requiresAdminTotpEnrollment" in mfa) {
          return jsonNoStore(
            {
              requiresAdminTotpEnrollment: true,
              challengeId: mfa.challengeId,
              secret: mfa.secret,
              otpauthUri: mfa.otpauthUri,
              error: mfa.error,
            },
            mfa.error ? 401 : 200
          );
        }
        return jsonNoStore(
          { requiresTwoFactor: true, role: user.role, error: mfa.error },
          mfa.error ? 401 : 200
        );
      }

      resetRateLimit(limitKey);
      await execServiceQuery(
        `INSERT INTO public.audit_events (actor_id, actor_email, actor_role, action, record_type, record_id, new_value)
         VALUES ($1, $2, $3, 'auth.login_success', 'profiles', $4, $5::jsonb)`,
        [
          user.id,
          user.email,
          user.role,
          user.id,
          JSON.stringify({ mfa_verified: Boolean(body.otpCode), used_backup_code: Boolean(mfa.usedBackupCodeHash) }),
        ]
      ).catch(() => undefined);

      const sessionTtlSeconds = body.rememberMe ? 60 * 60 * 24 * 7 : 60 * 60 * 12;
      const sessionJti = crypto.randomUUID();
      const token = createLocalSessionToken(user.id, sessionTtlSeconds, sessionJti);
      await recordUserSession({
        userId: user.id,
        sessionTokenId: sessionJti,
        userAgent: req.headers.get("user-agent") || "",
        ipAddress: ip,
        mfaVerified: Boolean(body.otpCode),
        rememberMe: Boolean(body.rememberMe),
      });
      const localTier = resolveAccountTier({
        role: user.role,
        is_main_admin: Boolean(user.is_main_admin),
        account_tier: user.account_tier,
      });
      const localPanels = user.is_main_admin
        ? [...DEFAULT_TIER_PANELS.super_admin]
        : normalizeAllowedPanels(localTier, user.allowed_panels);
      const redirectTo = getDefaultLandingPath({
        role: user.role,
        isMainAdmin: Boolean(user.is_main_admin),
        allowedPanels: localPanels,
      });
      const response = jsonNoStore({
        user: {
          id: user.id,
          email: user.email,
          fullName: user.full_name,
          role: user.role,
          isActive: user.is_active,
          isMainAdmin: Boolean(user.is_main_admin),
          allowedPanels: localPanels,
          staffCode: user.staff_code,
        },
        redirectTo,
      });

      response.cookies.set(LOCAL_SESSION_COOKIE, token, {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: isHttpsRequest(req),
        maxAge: sessionTtlSeconds,
      });
      return response;
    }

    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password: body.password,
    });

    if (error || !data.user) {
      return jsonNoStore({ error: "Invalid email or password" }, 401);
    }

    const admin = createSupabaseAdminClient();
    const initialProf = await admin
      .from("profiles")
      .select("id, email, full_name, role, is_active, is_main_admin, account_tier, allowed_panels, staff_code")
      .eq("id", data.user.id)
      .single();
    let profile = initialProf.data;
    if (initialProf.error && /allowed_panels/i.test(initialProf.error.message)) {
      const fb = await admin
        .from("profiles")
        .select("id, email, full_name, role, is_active, is_main_admin, staff_code")
        .eq("id", data.user.id)
        .single();
      profile = fb.data as typeof profile;
    }

    if (!profile || !profile.is_active) {
      await supabase.auth.signOut();
      return jsonNoStore({ error: "Account is disabled or not provisioned. Contact your administrator." }, 403);
    }

    const mfa = await verifyUserSecondFactor(
      { id: profile.id, email: profile.email, role: profile.role as "admin" | "staff" },
      body.otpCode,
      body.enrollChallengeId
    );
    if (!mfa.ok) {
      await supabase.auth.signOut();
      if ("requiresAdminTotpEnrollment" in mfa) {
        return jsonNoStore(
          {
            requiresAdminTotpEnrollment: true,
            challengeId: mfa.challengeId,
            secret: mfa.secret,
            otpauthUri: mfa.otpauthUri,
            error: mfa.error,
          },
          mfa.error ? 401 : 200
        );
      }
      return jsonNoStore(
        { requiresTwoFactor: true, role: profile.role, error: mfa.error },
        mfa.error ? 401 : 200
      );
    }

    resetRateLimit(limitKey);
    await admin.from("audit_events").insert({
      actor_id: profile.id,
      actor_email: profile.email,
      actor_role: profile.role,
      action: "auth.login_success",
      record_type: "profiles",
      record_id: profile.id,
      new_value: { mfa_verified: Boolean(body.otpCode) },
    });

    const cloudTokenId =
      deriveCloudSessionTokenId(data.session?.access_token) || `sb_login_${crypto.randomUUID()}`;
    await recordUserSession({
      userId: profile.id,
      sessionTokenId: cloudTokenId,
      userAgent: req.headers.get("user-agent") || "",
      ipAddress: ip,
      mfaVerified: Boolean(body.otpCode),
      rememberMe: Boolean(body.rememberMe),
    });

    const cloudTier = resolveAccountTier({
      role: profile.role as "admin" | "staff",
      is_main_admin: Boolean(profile.is_main_admin),
      account_tier: (profile as { account_tier?: string | null }).account_tier ?? null,
    });
    const cloudPanels = Boolean(profile.is_main_admin)
      ? [...DEFAULT_TIER_PANELS.super_admin]
      : normalizeAllowedPanels(
          cloudTier,
          (profile as { allowed_panels?: unknown }).allowed_panels
        );
    const redirectTo = getDefaultLandingPath({
      role: profile.role as "admin" | "staff",
      isMainAdmin: Boolean(profile.is_main_admin),
      allowedPanels: cloudPanels,
    });
    return jsonNoStore({
      user: {
        id: profile.id,
        email: profile.email,
        fullName: profile.full_name,
        role: profile.role,
        isActive: profile.is_active,
        isMainAdmin: Boolean(profile.is_main_admin),
        allowedPanels: cloudPanels,
        staffCode: (profile.staff_code as string | null) ?? null,
      },
      redirectTo,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
