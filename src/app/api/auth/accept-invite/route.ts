import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { z } from "zod";
import {
  LOCAL_SESSION_COOKIE,
  createLocalSessionToken,
  hashPasswordLocal,
  recordUserSession,
} from "@/lib/server/auth";
import { handleApiError, jsonNoStore, rateLimitedResponse } from "@/lib/server/http";
import { execServiceQuery } from "@/lib/server/local-pg";
import { checkRateLimit, getClientIp, resetRateLimit } from "@/lib/server/rate-limit";
import { isLocalDevDbMode } from "@/lib/server/runtime";

const AcceptInviteSchema = z.object({
  email: z.string().trim().email(),
  token: z.string().min(16),
  fullName: z.string().trim().min(2, "Staff Full Name is required").max(120),
  staffCode: z
    .string()
    .trim()
    .min(2, "Staff ID is required")
    .max(40)
    .transform((s) => s.toUpperCase()),
  password: z.string().min(10, "Password must be at least 10 characters").max(128),
  phoneNumber: z.string().trim().max(24).optional(),
  address: z.string().trim().max(300).optional(),
});

export async function GET(req: NextRequest) {
  try {
    if (!isLocalDevDbMode()) {
      return jsonNoStore({ valid: false });
    }
    const email = req.nextUrl.searchParams.get("email")?.trim().toLowerCase() || "";
    const token = req.nextUrl.searchParams.get("token")?.trim() || "";
    if (!email || !token) {
      return jsonNoStore({ valid: false });
    }

    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    const res = await execServiceQuery<{
      email: string;
      full_name: string;
      staff_code: string | null;
      raw_user_meta_data: { invite_token_hash?: string; invite_expires_at?: number };
      is_active: boolean;
    }>(
      `SELECT u.email, p.full_name, p.staff_code, u.raw_user_meta_data, p.is_active
       FROM auth.users u
       JOIN public.profiles p ON p.id = u.id
       WHERE lower(u.email) = $1 LIMIT 1`,
      [email]
    );

    const row = res.rows[0];
    if (!row || !row.is_active) return jsonNoStore({ valid: false });
    const expected = row.raw_user_meta_data?.invite_token_hash;
    const exp = row.raw_user_meta_data?.invite_expires_at ?? 0;
    if (!expected || Date.now() > exp) return jsonNoStore({ valid: false });

    const a = Buffer.from(tokenHash);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return jsonNoStore({ valid: false });
    }

    return jsonNoStore({
      valid: true,
      email: row.email,
      fullName: row.full_name,
      staffCode: row.staff_code || "",
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    if (!isLocalDevDbMode()) {
      return jsonNoStore(
        { error: "Use your Supabase invitation email link to activate your account." },
        400
      );
    }

    const ip = getClientIp(req);
    const limitKey = `invite:${ip}`;
    const rl = checkRateLimit(limitKey, 20, 15 * 60 * 1000);
    if (!rl.allowed) {
      return rateLimitedResponse(rl.retryAfterSeconds);
    }

    const body = AcceptInviteSchema.parse(await req.json());
    const email = body.email.toLowerCase();
    const tokenHash = crypto.createHash("sha256").update(body.token).digest("hex");

    const res = await execServiceQuery<{
      id: string;
      email: string;
      raw_user_meta_data: { invite_token_hash?: string; invite_expires_at?: number };
      full_name: string;
      role: "admin" | "staff";
      is_active: boolean;
      is_main_admin: boolean;
    }>(
      `SELECT u.id, u.email, u.raw_user_meta_data, p.full_name, p.role, p.is_active,
              COALESCE(p.is_main_admin, false) AS is_main_admin
       FROM auth.users u
       JOIN public.profiles p ON p.id = u.id
       WHERE lower(u.email) = $1 LIMIT 1`,
      [email]
    );

    const row = res.rows[0];
    if (!row) {
      return jsonNoStore({ error: "Invalid invitation" }, 400);
    }
    if (!row.is_active) {
      return jsonNoStore({ error: "Account is disabled" }, 403);
    }

    const expectedHash = row.raw_user_meta_data?.invite_token_hash;
    const expiresAt = row.raw_user_meta_data?.invite_expires_at ?? 0;
    if (!expectedHash || Date.now() > expiresAt) {
      return jsonNoStore({ error: "Invitation token is missing or expired" }, 400);
    }

    const a = Buffer.from(tokenHash);
    const b = Buffer.from(expectedHash);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return jsonNoStore({ error: "Invalid invitation token" }, 403);
    }

    const dupCode = await execServiceQuery<{ id: string }>(
      `SELECT id FROM public.profiles WHERE upper(btrim(staff_code)) = upper(btrim($1)) AND id <> $2 LIMIT 1`,
      [body.staffCode, row.id]
    );
    if (dupCode.rows.length > 0) {
      return jsonNoStore({ error: `Staff ID "${body.staffCode}" is already assigned.` }, 409);
    }

    const passwordHash = hashPasswordLocal(body.password);
    resetRateLimit(limitKey);
    await execServiceQuery(
      `UPDATE auth.users
       SET encrypted_password = $1,
           raw_user_meta_data = (raw_user_meta_data - 'invite_token_hash' - 'invite_expires_at') || jsonb_build_object('full_name', $2::text),
           updated_at = now()
       WHERE id = $3`,
      [passwordHash, body.fullName, row.id]
    );

    await execServiceQuery(
      `UPDATE public.profiles
       SET full_name = $1,
           staff_code = $2,
           phone_number = COALESCE(NULLIF($3, ''), phone_number),
           address = COALESCE(NULLIF($4, ''), address),
           updated_at = now()
       WHERE id = $5`,
      [body.fullName, body.staffCode, body.phoneNumber ?? "", body.address ?? "", row.id]
    );

    await execServiceQuery(
      `INSERT INTO public.audit_events (actor_id, actor_email, actor_role, action, record_type, record_id, new_value)
       VALUES ($1, $2, $3, 'auth.invite_accepted', 'profiles', $4, $5::jsonb)`,
      [
        row.id,
        row.email,
        row.role,
        row.id,
        JSON.stringify({ email: row.email, role: row.role, full_name: body.fullName, staff_code: body.staffCode }),
      ]
    );

    const jti = crypto.randomUUID();
    const sessionToken = createLocalSessionToken(row.id, 60 * 60 * 12, jti);
    await recordUserSession({
      userId: row.id,
      sessionTokenId: jti,
      userAgent: req.headers.get("user-agent") ?? "",
      ipAddress: getClientIp(req),
      mfaVerified: false,
      rememberMe: false,
    });
    const redirectTo = row.role === "admin" ? "/dashboard" : "/data-entry";
    const response = jsonNoStore({
      user: {
        id: row.id,
        email: row.email,
        fullName: body.fullName,
        role: row.role,
        isActive: row.is_active,
        isMainAdmin: Boolean(row.is_main_admin),
        staffCode: body.staffCode,
      },
      redirectTo,
    });
    response.cookies.set(LOCAL_SESSION_COOKIE, sessionToken, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: process.env.NODE_ENV === "production",
      maxAge: 60 * 60 * 12,
    });
    return response;
  } catch (err) {
    return handleApiError(err);
  }
}
