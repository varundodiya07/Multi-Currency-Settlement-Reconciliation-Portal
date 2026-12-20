import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { z } from "zod";
import { maskIdNumber } from "@/lib/domain/utr";
import {
  LOCAL_SESSION_COOKIE,
  createLocalSessionToken,
  deriveCloudSessionTokenId,
  hasAnyProfiles,
  hashPasswordLocal,
  recordUserSession,
} from "@/lib/server/auth";
import { encryptSensitiveValue } from "@/lib/server/crypto";
import { handleApiError, isHttpsRequest, jsonNoStore, rateLimitedResponse } from "@/lib/server/http";
import { enqueueLocalPgTask } from "@/lib/server/local-pg";
import { checkRateLimit, getClientIp, resetRateLimit } from "@/lib/server/rate-limit";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseAdminClient, createSupabaseServerClient } from "@/lib/server/supabase";

const SetupSchema = z.object({
  email: z.string().trim().email(),
  fullName: z.string().trim().min(2).max(120),
  phoneNumber: z
    .string()
    .trim()
    .min(7, "Phone number must be at least 7 digits")
    .max(24, "Phone number too long")
    .regex(/^[+\d\s()-]{7,24}$/, "Enter a valid phone number"),
  address: z.string().trim().min(5, "Full residential/office address is required").max(300),
  govtId: z.string().trim().min(4, "Government ID number is required").max(64),
  birthDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Birth date must be YYYY-MM-DD"),
  password: z.string().min(10).max(128),
  masterResetPin: z
    .string()
    .trim()
    .regex(/^\d{10}$/, "Master Factory-Reset PIN must be exactly 10 digits (0-9)"),
  setupToken: z.string().optional(),
});

export async function GET() {
  try {
    const initialized = await hasAnyProfiles();
    return jsonNoStore({
      initialized,
      requiresSetupToken: Boolean(process.env.INITIAL_SETUP_TOKEN?.trim()),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const limitKey = `setup:${ip}`;
    const rl = checkRateLimit(limitKey, 15, 15 * 60 * 1000);
    if (!rl.allowed) {
      return rateLimitedResponse(rl.retryAfterSeconds);
    }

    const requiredToken = process.env.INITIAL_SETUP_TOKEN?.trim();
    const body = SetupSchema.parse(await req.json());

    const birthTs = Date.parse(`${body.birthDate}T00:00:00Z`);
    if (Number.isNaN(birthTs) || birthTs >= Date.now()) {
      return jsonNoStore({ error: "Birth date must be a valid date in the past" }, 400);
    }

    if (requiredToken && body.setupToken !== requiredToken) {
      return jsonNoStore({ error: "Invalid initial setup token" }, 403);
    }

    resetRateLimit(limitKey);

    const email = body.email.toLowerCase();
    const govtIdMasked = maskIdNumber(body.govtId);
    const govtIdEncrypted = encryptSensitiveValue(body.govtId);
    const staffCode = "ADMIN-001";

    if (isLocalDevDbMode()) {
      const user = await enqueueLocalPgTask(async (db) => {
        return db.transaction(async (tx) => {
          await tx.exec("LOCK TABLE public.profiles IN EXCLUSIVE MODE");
          const countRes = await tx.query<{ count: string }>(
            `SELECT COUNT(*)::text AS count FROM public.profiles`
          );
          if (Number(countRes.rows[0]?.count ?? "0") > 0) {
            const err = new Error("Initial Admin setup has already been completed") as Error & {
              code?: string;
            };
            err.code = "42501";
            throw err;
          }

          const userId = crypto.randomUUID();
          const passwordHash = hashPasswordLocal(body.password);
          const masterPinHash = hashPasswordLocal(body.masterResetPin);

          await tx.query(
            `INSERT INTO auth.users (id, email, encrypted_password, raw_user_meta_data)
             VALUES ($1, $2, $3, $4::jsonb)`,
            [userId, email, passwordHash, JSON.stringify({ full_name: body.fullName, is_main_admin: true })]
          );

          await tx.query(
            `INSERT INTO public.profiles (
               id, email, full_name, role, account_tier, permissions, allowed_panels, is_active, is_main_admin,
               staff_code, phone_number, address, govt_id_masked, govt_id_encrypted, birth_date, activated_at
             )
             VALUES ($1, $2, $3, 'admin', 'super_admin', $4::jsonb, $5::jsonb, true, true, $6, $7, $8, $9, $10, $11::date, now())`,
            [
              userId,
              email,
              body.fullName,
              JSON.stringify({
                can_create_super_admin: true,
                can_create_admin: true,
                can_create_staff: true,
                can_manage_invitations: true,
                can_manage_roles: true,
                can_view_audit: true,
                can_manage_settings: true,
                can_enter_transactions: true,
                can_log_chargebacks: true,
              }),
              JSON.stringify(["dashboard", "bank", "data_entry", "profit", "chargeback"]),
              staffCode,
              body.phoneNumber,
              body.address,
              govtIdMasked,
              govtIdEncrypted,
              body.birthDate,
            ]
          );

          await tx.query(
            `UPDATE public.app_settings SET master_reset_pin_hash = $1, updated_by = $2, updated_at = now() WHERE id = 1`,
            [masterPinHash, userId]
          );

          await tx.query(
            `INSERT INTO public.audit_events (actor_id, actor_email, actor_role, action, record_type, record_id, new_value)
             VALUES ($1, $2, 'admin', 'auth.initial_admin_setup', 'profiles', $3, $4::jsonb)`,
            [
              userId,
              email,
              userId,
              JSON.stringify({
                email,
                full_name: body.fullName,
                role: "admin",
                is_main_admin: true,
                staff_code: staffCode,
                master_reset_pin_configured: true,
              }),
            ]
          );

          return {
            id: userId,
            email,
            fullName: body.fullName,
            role: "admin" as const,
            isActive: true,
            isMainAdmin: true,
            staffCode,
          };
        });
      });

      const jti = crypto.randomUUID();
      const token = createLocalSessionToken(user.id, 60 * 60 * 12, jti);
      await recordUserSession({
        userId: user.id,
        sessionTokenId: jti,
        userAgent: req.headers.get("user-agent") ?? "",
        ipAddress: getClientIp(req),
        mfaVerified: false,
        rememberMe: false,
      });
      const res = jsonNoStore({ user, redirectTo: "/dashboard" }, 201);
      res.cookies.set(LOCAL_SESSION_COOKIE, token, {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: isHttpsRequest(req),
        maxAge: 60 * 60 * 12,
      });
      return res;
    }

    // Supabase Cloud mode
    const alreadyExists = await hasAnyProfiles();
    if (alreadyExists) {
      return jsonNoStore({ error: "Initial Admin setup has already been completed" }, 403);
    }

    const admin = createSupabaseAdminClient();
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email,
      password: body.password,
      email_confirm: true,
      user_metadata: { full_name: body.fullName, is_main_admin: true },
    });

    if (createErr || !created.user) {
      return jsonNoStore({ error: createErr?.message || "Failed to create initial Admin" }, 400);
    }

    const { error: profErr } = await admin.from("profiles").insert({
      id: created.user.id,
      email,
      full_name: body.fullName,
      role: "admin",
      account_tier: "super_admin",
      permissions: {
        can_create_super_admin: true,
        can_create_admin: true,
        can_create_staff: true,
        can_manage_invitations: true,
        can_manage_roles: true,
        can_view_audit: true,
        can_manage_settings: true,
        can_enter_transactions: true,
        can_log_chargebacks: true,
      },
      allowed_panels: ["dashboard", "bank", "data_entry", "profit", "chargeback"],
      is_active: true,
      is_main_admin: true,
      staff_code: staffCode,
      phone_number: body.phoneNumber,
      address: body.address,
      govt_id_masked: govtIdMasked,
      govt_id_encrypted: govtIdEncrypted,
      birth_date: body.birthDate,
      activated_at: new Date().toISOString(),
    });

    if (profErr) {
      await admin.auth.admin.deleteUser(created.user.id);
      return jsonNoStore({ error: profErr.message }, 400);
    }

    await admin
      .from("app_settings")
      .update({
        master_reset_pin_hash: hashPasswordLocal(body.masterResetPin),
        updated_by: created.user.id,
      })
      .eq("id", 1);

    await admin.from("audit_events").insert({
      actor_id: created.user.id,
      actor_email: email,
      actor_role: "admin",
      action: "auth.initial_admin_setup",
      record_type: "profiles",
      record_id: created.user.id,
      new_value: {
        email,
        full_name: body.fullName,
        role: "admin",
        is_main_admin: true,
        staff_code: staffCode,
      },
    });

    const supabase = await createSupabaseServerClient();
    const { data: signedIn } = await supabase.auth.signInWithPassword({
      email,
      password: body.password,
    });
    const cloudTokenId = deriveCloudSessionTokenId(signedIn?.session?.access_token);
    if (cloudTokenId) {
      await recordUserSession({
        userId: created.user.id,
        sessionTokenId: cloudTokenId,
        userAgent: req.headers.get("user-agent") ?? "",
        ipAddress: getClientIp(req),
        mfaVerified: false,
        rememberMe: false,
      });
    }

    return jsonNoStore(
      {
        user: {
          id: created.user.id,
          email,
          fullName: body.fullName,
          role: "admin",
          isActive: true,
          isMainAdmin: true,
          staffCode,
        },
        redirectTo: "/dashboard",
      },
      201
    );
  } catch (err) {
    return handleApiError(err);
  }
}
