import crypto from "node:crypto";
import { cache } from "react";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import type { SessionUser, UserRole } from "@/lib/types";
import {
  DEFAULT_TIER_PANELS,
  normalizeAllowedPanels,
  normalizePermissions,
  resolveAccountTier,
  type PortalPanelId,
} from "@/lib/domain/permissions";
import { decryptSensitiveValue } from "./crypto";
import { getPersistentLocalSecret, getSupabaseEnv, isLocalDevDbMode } from "./runtime";
import { execServiceQuery } from "./local-pg";
import { createSupabaseAdminClient, createSupabaseServerClient } from "./supabase";
import { verifyTotpCode } from "./totp";

export const LOCAL_SESSION_COOKIE = "settlement_local_session";

export class AuthError extends Error {
  public readonly statusCode: number;
  public readonly requiresMainAdminAuth?: boolean;
  constructor(
    message: string,
    statusCode: number,
    opts?: { requiresMainAdminAuth?: boolean }
  ) {
    super(message);
    this.name = "AuthError";
    this.statusCode = statusCode;
    this.requiresMainAdminAuth = opts?.requiresMainAdminAuth;
  }
}

function getLocalAuthSecret(): string {
  return getPersistentLocalSecret();
}

export function hashPasswordLocal(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

export function verifyPasswordLocal(password: string, storedHash: string): boolean {
  const parts = storedHash.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const actualBuf = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, "hex");
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function createLocalSessionToken(
  userId: string,
  ttlSeconds = 60 * 60 * 12,
  jti: string = crypto.randomUUID()
): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: userId,
      exp: Math.floor(Date.now() / 1000) + ttlSeconds,
      jti,
    }),
    "utf8"
  ).toString("base64url");

  const sig = crypto
    .createHmac("sha256", getLocalAuthSecret())
    .update(payload)
    .digest("base64url");

  return `${payload}.${sig}`;
}

export function verifyLocalSessionTokenPayload(
  token: string | undefined | null
): { userId: string; jti: string } | null {
  if (!token) return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!payload || !sig) return null;

  const expectedSig = crypto
    .createHmac("sha256", getLocalAuthSecret())
    .update(payload)
    .digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      sub?: string;
      exp?: number;
      jti?: string;
    };
    if (!parsed.sub || !parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return { userId: parsed.sub, jti: parsed.jti || parsed.sub };
  } catch {
    return null;
  }
}

export function verifyLocalSessionToken(token: string | undefined | null): string | null {
  return verifyLocalSessionTokenPayload(token)?.userId ?? null;
}

export function deriveCloudSessionTokenId(accessToken: string | undefined | null): string | null {
  if (!accessToken) return null;
  try {
    const parts = accessToken.split(".");
    if (parts.length === 3 && parts[1]) {
      const payload = JSON.parse(
        Buffer.from(parts[1], "base64url").toString("utf8")
      ) as { session_id?: string };
      if (payload.session_id && typeof payload.session_id === "string") {
        return `sb_sid_${payload.session_id}`;
      }
    }
  } catch {
    // Fall back to access token hash if JWT payload parsing fails
  }
  return `sb_${crypto.createHash("sha256").update(accessToken).digest("hex").slice(0, 32)}`;
}

export async function recordUserSession(params: {
  userId: string;
  sessionTokenId: string;
  userAgent?: string;
  ipAddress?: string;
  mfaVerified?: boolean;
  rememberMe?: boolean;
}): Promise<void> {
  const ua = (params.userAgent ?? "").slice(0, 240);
  const ip = (params.ipAddress ?? "").slice(0, 64);
  if (isLocalDevDbMode()) {
    await execServiceQuery(
      `INSERT INTO public.user_sessions (user_id, session_token_id, user_agent, ip_address, mfa_verified, remember_me)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (session_token_id) DO UPDATE
       SET last_seen_at = now(), revoked_at = NULL`,
      [params.userId, params.sessionTokenId, ua, ip, Boolean(params.mfaVerified), Boolean(params.rememberMe)]
    ).catch(() => undefined);
    return;
  }

  const admin = createSupabaseAdminClient();
  await admin
    .from("user_sessions")
    .upsert(
      {
        user_id: params.userId,
        session_token_id: params.sessionTokenId,
        user_agent: ua,
        ip_address: ip,
        mfa_verified: Boolean(params.mfaVerified),
        remember_me: Boolean(params.rememberMe),
        last_seen_at: new Date().toISOString(),
        revoked_at: null,
      },
      { onConflict: "session_token_id" }
    )
    .then(() => undefined, () => undefined);
}

export async function getCurrentSessionTokenId(): Promise<string | null> {
  if (isLocalDevDbMode()) {
    const cookieStore = await cookies();
    const token = cookieStore.get(LOCAL_SESSION_COOKIE)?.value;
    return verifyLocalSessionTokenPayload(token)?.jti ?? null;
  }
  const supabase = await createSupabaseServerClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();
  return deriveCloudSessionTokenId(session?.access_token);
}

export async function revokeUserSessionByTokenId(sessionTokenId: string): Promise<void> {
  if (!sessionTokenId) return;
  if (isLocalDevDbMode()) {
    await execServiceQuery(
      `UPDATE public.user_sessions SET revoked_at = now() WHERE session_token_id = $1 AND revoked_at IS NULL`,
      [sessionTokenId]
    ).catch(() => undefined);
    return;
  }
  const admin = createSupabaseAdminClient();
  await admin
    .from("user_sessions")
    .update({ revoked_at: new Date().toISOString() })
    .eq("session_token_id", sessionTokenId)
    .is("revoked_at", null)
    .then(() => undefined, () => undefined);
}

export const getSessionUser = cache(
  async (): Promise<{ user: SessionUser | null; disabled: boolean }> => {
    if (isLocalDevDbMode()) {
      const cookieStore = await cookies();
      const token = cookieStore.get(LOCAL_SESSION_COOKIE)?.value;
      const parsed = verifyLocalSessionTokenPayload(token);
      if (!parsed) return { user: null, disabled: false };

      const res = await execServiceQuery<{
        id: string;
        email: string;
        full_name: string;
        role: UserRole;
        is_active: boolean;
        is_main_admin: boolean;
        account_tier: string | null;
        permissions: Record<string, unknown> | null;
        allowed_panels: unknown;
        staff_code: string | null;
        session_revoked_at: string | null;
      }>(
        `SELECT p.id, p.email, p.full_name, p.role, p.is_active,
                COALESCE(p.is_main_admin, false) AS is_main_admin,
                p.account_tier, p.permissions, p.allowed_panels, p.staff_code,
                s.revoked_at::text AS session_revoked_at
         FROM public.profiles p
         LEFT JOIN public.user_sessions s ON s.session_token_id = $2
         WHERE p.id = $1
         LIMIT 1`,
        [parsed.userId, parsed.jti]
      );
      const row = res.rows[0];
      if (!row) return { user: null, disabled: false };
      if (!row.is_active) return { user: null, disabled: true };
      if (row.session_revoked_at) return { user: null, disabled: false };

      const tier = resolveAccountTier({
        role: row.role,
        is_main_admin: Boolean(row.is_main_admin),
        account_tier: row.account_tier,
      });
      const perms = normalizePermissions(tier, row.permissions);
      const allowedPanels = row.is_main_admin
        ? [...DEFAULT_TIER_PANELS.super_admin]
        : normalizeAllowedPanels(tier, row.allowed_panels);

      return {
        user: {
          id: row.id,
          email: row.email,
          fullName: row.full_name,
          role: row.role,
          isActive: row.is_active,
          isMainAdmin: Boolean(row.is_main_admin),
          isSuperAdmin: tier === "super_admin",
          accountTier: tier,
          permissions: perms,
          allowedPanels,
          staffCode: row.staff_code ?? null,
        },
        disabled: false,
      };
    }

    // Supabase Cloud mode: parallelize auth calls + profile & revocation check
    const supabase = await createSupabaseServerClient();
    const [{ data: { user: authUser }, error }, { data: { session: cloudSession } }] =
      await Promise.all([supabase.auth.getUser(), supabase.auth.getSession()]);

    if (error || !authUser) {
      return { user: null, disabled: false };
    }

    const admin = createSupabaseAdminClient();
    const cloudTokenId = deriveCloudSessionTokenId(cloudSession?.access_token);

    const [initialProf, revCheck] = await Promise.all([
      admin
        .from("profiles")
        .select(
          "id, email, full_name, role, is_active, is_main_admin, account_tier, permissions, allowed_panels, staff_code"
        )
        .eq("id", authUser.id)
        .single(),
      cloudTokenId
        ? admin
            .from("user_sessions")
            .select("revoked_at")
            .eq("session_token_id", cloudTokenId)
            .single()
        : Promise.resolve({ data: null }),
    ]);

    let profile = initialProf.data;
    if (initialProf.error && /allowed_panels/i.test(initialProf.error.message)) {
      const fallback = await admin
        .from("profiles")
        .select(
          "id, email, full_name, role, is_active, is_main_admin, account_tier, permissions, staff_code"
        )
        .eq("id", authUser.id)
        .single();
      profile = fallback.data as typeof profile;
    }

    if (!profile) {
      return { user: null, disabled: false };
    }
    if (!profile.is_active) {
      await supabase.auth.signOut().catch(() => undefined);
      return { user: null, disabled: true };
    }
    if (revCheck.data?.revoked_at) {
      await supabase.auth.signOut().catch(() => undefined);
      return { user: null, disabled: false };
    }

    const cloudTier = resolveAccountTier({
      role: profile.role as UserRole,
      is_main_admin: Boolean(profile.is_main_admin),
      account_tier: (profile.account_tier as string | null) ?? null,
    });
    const cloudPerms = normalizePermissions(
      cloudTier,
      (profile.permissions as Record<string, unknown> | null) ?? null
    );
    const cloudAllowedPanels = Boolean(profile.is_main_admin)
      ? [...DEFAULT_TIER_PANELS.super_admin]
      : normalizeAllowedPanels(
          cloudTier,
          (profile as { allowed_panels?: unknown }).allowed_panels
        );

    return {
      user: {
        id: profile.id,
        email: profile.email,
        fullName: profile.full_name,
        role: profile.role as UserRole,
        isActive: Boolean(profile.is_active),
        isMainAdmin: Boolean(profile.is_main_admin),
        isSuperAdmin: cloudTier === "super_admin",
        accountTier: cloudTier,
        permissions: cloudPerms,
        allowedPanels: cloudAllowedPanels,
        staffCode: (profile.staff_code as string | null) ?? null,
      },
      disabled: false,
    };
  }
);

export async function requireAuthenticatedUser(): Promise<SessionUser> {
  const { user, disabled } = await getSessionUser();
  if (disabled) {
    throw new AuthError("Your account has been disabled by an administrator.", 403);
  }
  if (!user) {
    throw new AuthError("Authentication required", 401);
  }
  return user;
}

export async function requireAdmin(): Promise<SessionUser> {
  const user = await requireAuthenticatedUser();
  if (user.role !== "admin") {
    throw new AuthError("Forbidden: Admin access required", 403);
  }
  return user;
}

export async function requireMainAdmin(): Promise<SessionUser> {
  const user = await requireAdmin();
  if (!user.isMainAdmin) {
    throw new AuthError(
      "Forbidden: Restricted exclusively to the Main Admin account.",
      403
    );
  }
  return user;
}

export function hasPanelAccess(user: SessionUser, panelId: PortalPanelId): boolean {
  if (user.isMainAdmin || user.accountTier === "super_admin") return true;
  if (user.role === "staff" && (panelId === "dashboard" || panelId === "profit")) {
    return false;
  }
  const tier = user.accountTier ?? (user.role === "admin" ? "admin" : "staff");
  const panels = normalizeAllowedPanels(tier, user.allowedPanels);
  return panels.includes(panelId);
}

export function enforcePanelAccess(user: SessionUser, panelId: PortalPanelId): void {
  if (!hasPanelAccess(user, panelId)) {
    throw new AuthError(
      `Forbidden: Your account does not have access to the "${panelId}" panel.`,
      403
    );
  }
}

export async function requirePanelUser(panelId: PortalPanelId): Promise<SessionUser> {
  const user = await requireAuthenticatedUser();
  enforcePanelAccess(user, panelId);
  return user;
}

export async function verifyUserAccountPassword(
  userId: string,
  email: string,
  rawPassword: string
): Promise<boolean> {
  if (!rawPassword) return false;
  if (isLocalDevDbMode()) {
    const res = await execServiceQuery<{ encrypted_password: string }>(
      `SELECT encrypted_password FROM auth.users WHERE id = $1 LIMIT 1`,
      [userId]
    );
    const hash = res.rows[0]?.encrypted_password;
    return Boolean(hash && verifyPasswordLocal(rawPassword, hash));
  }

  const { url, anonKey } = getSupabaseEnv();
  const ephemeral = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await ephemeral.auth.signInWithPassword({
    email,
    password: rawPassword,
  });
  return !error;
}

export async function readMasterPinHash(): Promise<string | null> {
  if (isLocalDevDbMode()) {
    const res = await execServiceQuery<{ master_reset_pin_hash: string | null }>(
      `SELECT master_reset_pin_hash FROM public.app_settings WHERE id = 1`
    );
    return res.rows[0]?.master_reset_pin_hash ?? null;
  }

  const admin = createSupabaseAdminClient();
  const { data } = await admin
    .from("app_settings")
    .select("master_reset_pin_hash")
    .eq("id", 1)
    .single();
  return (data?.master_reset_pin_hash as string | null) ?? null;
}

async function readMainAdminSecurity(): Promise<{
  id: string;
  totp_enabled: boolean;
  totp_secret_encrypted: string | null;
} | null> {
  if (isLocalDevDbMode()) {
    const res = await execServiceQuery<{
      id: string;
      totp_enabled: boolean;
      totp_secret_encrypted: string | null;
    }>(
      `SELECT p.id, COALESCE(us.totp_enabled, false) AS totp_enabled, us.totp_secret_encrypted
       FROM public.profiles p
       LEFT JOIN public.user_security us ON us.user_id = p.id
       WHERE p.is_main_admin = true AND p.is_active = true
       LIMIT 1`
    );
    return res.rows[0] ?? null;
  }

  const admin = createSupabaseAdminClient();
  const { data: mainProf } = await admin
    .from("profiles")
    .select("id")
    .eq("is_main_admin", true)
    .eq("is_active", true)
    .limit(1)
    .single();
  if (!mainProf?.id) return null;
  const { data: sec } = await admin
    .from("user_security")
    .select("totp_enabled, totp_secret_encrypted")
    .eq("user_id", mainProf.id)
    .single();
  return {
    id: mainProf.id,
    totp_enabled: Boolean(sec?.totp_enabled),
    totp_secret_encrypted: (sec?.totp_secret_encrypted as string | null) ?? null,
  };
}

export async function isMainAdminTotpEnabled(): Promise<boolean> {
  const row = await readMainAdminSecurity();
  return Boolean(row?.totp_enabled && row?.totp_secret_encrypted);
}

export async function verifyMainAdminTotpCode(
  rawCode: string
): Promise<{ ok: boolean; error?: string }> {
  const code = rawCode.replace(/\s+/g, "").trim();
  if (!/^\d{6}$/.test(code)) {
    return { ok: false, error: "Enter Main Admin's 6-digit Authenticator App code." };
  }

  const mainRow = await readMainAdminSecurity();

  if (!mainRow?.totp_enabled || !mainRow.totp_secret_encrypted) {
    return {
      ok: false,
      error:
        "Main Admin must either perform this action directly or enable Google Authenticator 2FA to approve Promoted Admins.",
    };
  }

  let secret = "";
  try {
    secret = decryptSensitiveValue(mainRow.totp_secret_encrypted);
  } catch {
    return { ok: false, error: "Unable to decrypt Main Admin Authenticator secret." };
  }
  if (!verifyTotpCode(secret, code)) {
    return { ok: false, error: "Invalid Main Admin 6-digit Authenticator App code." };
  }

  return { ok: true };
}

export async function assertMainAdminOrSensitiveApproval(
  actor: SessionUser,
  rawMainAdminTotpCode?: string | null
): Promise<{ approvedByMainAdminTotp: boolean }> {
  if (actor.role !== "admin") {
    throw new AuthError("Forbidden: Admin access required", 403);
  }
  if (actor.isMainAdmin) {
    return { approvedByMainAdminTotp: false };
  }

  const check = await verifyMainAdminTotpCode(rawMainAdminTotpCode || "");
  if (!check.ok) {
    throw new AuthError(
      check.error ||
        "Sensitive control requires Main Admin Authenticator App approval.",
      403,
      { requiresMainAdminAuth: true }
    );
  }
  return { approvedByMainAdminTotp: true };
}

const globalForProfiles = globalThis as unknown as {
  __cloudHasProfilesUntil?: number;
};

export const hasAnyProfiles = cache(async (): Promise<boolean> => {
  if (isLocalDevDbMode()) {
    const res = await execServiceQuery<{ has_any: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM public.profiles) AS has_any`
    );
    return Boolean(res.rows[0]?.has_any);
  }

  if (globalForProfiles.__cloudHasProfilesUntil && Date.now() < globalForProfiles.__cloudHasProfilesUntil) {
    return true;
  }

  const admin = createSupabaseAdminClient();
  const { count, error } = await admin
    .from("profiles")
    .select("id", { count: "exact", head: true });
  if (error) {
    throw new Error(error.message);
  }
  const hasAny = (count ?? 0) > 0;
  if (hasAny) {
    globalForProfiles.__cloudHasProfilesUntil = Date.now() + 15_000;
  }
  return hasAny;
});
