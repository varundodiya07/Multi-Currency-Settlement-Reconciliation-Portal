import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { z } from "zod";
import { LOCAL_SESSION_COOKIE, createLocalSessionToken } from "@/lib/server/auth";
import { handleApiError, jsonNoStore, rateLimitedResponse } from "@/lib/server/http";
import { execServiceQuery } from "@/lib/server/local-pg";
import { checkRateLimit, getClientIp, resetRateLimit } from "@/lib/server/rate-limit";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseAdminClient } from "@/lib/server/supabase";
import { generateNumericOtp, hashOtpValue } from "@/lib/server/totp";

const RequestOtpSchema = z.object({
  action: z.literal("request_email_otp"),
  email: z.string().trim().email(),
});

const VerifyOtpSchema = z.object({
  action: z.literal("verify_email_otp"),
  email: z.string().trim().email(),
  code: z.string().trim().min(6).max(12),
});

export async function POST(req: NextRequest) {
  try {
    const raw = (await req.json()) as { action?: string };
    const ip = getClientIp(req);

    if (raw.action === "request_email_otp") {
      const body = RequestOtpSchema.parse(raw);
      const email = body.email.toLowerCase();
      const rl = checkRateLimit(`otp-req:${ip}:${email}`, 8, 15 * 60 * 1000);
      if (!rl.allowed) return rateLimitedResponse(rl.retryAfterSeconds);

      if (!isLocalDevDbMode()) {
        // Cloud mode: trigger Supabase email OTP (Staff only — Admins must use Authenticator App)
        const admin = createSupabaseAdminClient();
        const { data: prof } = await admin
          .from("profiles")
          .select("id, role, is_active")
          .ilike("email", email)
          .single();

        if (prof?.role === "admin") {
          return jsonNoStore(
            {
              error:
                "Administrators must sign in using Email + Password + Authenticator App code.",
            },
            403
          );
        }

        if (prof?.is_active) {
          await admin.auth.admin.generateLink({
            type: "magiclink",
            email,
            options: { redirectTo: `${req.nextUrl.origin}/auth/callback?next=/data-entry` },
          });
        }
        return jsonNoStore({
          mode: "supabase",
          message: "If this invite-only account is active, a one-time login link/OTP has been emailed.",
        });
      }

      const res = await execServiceQuery<{ id: string; email: string; role: string; is_active: boolean }>(
        `SELECT id, email, role, is_active FROM public.profiles WHERE lower(email) = $1 LIMIT 1`,
        [email]
      );
      const prof = res.rows[0];
      if (prof?.role === "admin") {
        return jsonNoStore(
          {
            error:
              "Administrators must sign in using Email + Password + Authenticator App code.",
          },
          403
        );
      }
      if (!prof || !prof.is_active) {
        return jsonNoStore({
          mode: "local",
          message: "If this invite-only account is active, a one-time 6-digit OTP has been issued.",
        });
      }

      const otpCode = generateNumericOtp(6);
      const otpHash = hashOtpValue(otpCode);
      const challengeId = crypto.randomUUID();

      await execServiceQuery(
        `INSERT INTO public.auth_otp_challenges (id, user_id, purpose, code_hash, expires_at)
         VALUES ($1, $2, 'login_email_otp', $3, now() + interval '10 minutes')`,
        [challengeId, prof.id, otpHash]
      );

      // Deliver via configured optional webhook if present, otherwise return local dev preview ONLY
      const webhookUrl = process.env.NOTIFICATION_WEBHOOK_URL?.trim();
      if (webhookUrl) {
        await fetch(webhookUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: "login_otp", email: prof.email, otpCode }),
        }).catch(() => undefined);
      }

      return jsonNoStore({
        mode: "local",
        message: "One-time 6-digit OTP issued (valid for 10 minutes).",
        devOtpPreview: otpCode,
      });
    }

    if (raw.action === "verify_email_otp") {
      if (!isLocalDevDbMode()) {
        return jsonNoStore(
          { error: "Use the emailed sign-in link in Supabase Cloud mode." },
          400
        );
      }

      const body = VerifyOtpSchema.parse(raw);
      const email = body.email.toLowerCase();
      const limitKey = `otp-ver:${ip}:${email}`;
      const rl = checkRateLimit(limitKey, 15, 10 * 60 * 1000);
      if (!rl.allowed) return rateLimitedResponse(rl.retryAfterSeconds);

      const userRes = await execServiceQuery<{
        id: string;
        email: string;
        full_name: string;
        role: "admin" | "staff";
        is_active: boolean;
      }>(
        `SELECT id, email, full_name, role, is_active FROM public.profiles WHERE lower(email) = $1 LIMIT 1`,
        [email]
      );
      const user = userRes.rows[0];
      if (!user || !user.is_active) {
        return jsonNoStore({ error: "Invalid or disabled account" }, 403);
      }
      if (user.role === "admin") {
        return jsonNoStore(
          {
            error:
              "Administrators must sign in using Email + Password + Authenticator App code.",
          },
          403
        );
      }

      const chRes = await execServiceQuery<{ id: string; code_hash: string }>(
        `SELECT id, code_hash
         FROM public.auth_otp_challenges
         WHERE user_id = $1 AND purpose = 'login_email_otp' AND consumed_at IS NULL AND expires_at > now()
         ORDER BY created_at DESC LIMIT 1`,
        [user.id]
      );
      const ch = chRes.rows[0];
      const submittedHash = hashOtpValue(body.code);
      if (!ch || ch.code_hash !== submittedHash) {
        return jsonNoStore({ error: "Invalid or expired OTP code" }, 401);
      }

      await execServiceQuery(
        `UPDATE public.auth_otp_challenges SET consumed_at = now() WHERE id = $1`,
        [ch.id]
      );

      resetRateLimit(limitKey);

      await execServiceQuery(
        `INSERT INTO public.audit_events (actor_id, actor_email, actor_role, action, record_type, record_id, new_value)
         VALUES ($1, $2, $3, 'auth.otp_login_success', 'profiles', $4, $5::jsonb)`,
        [user.id, user.email, user.role, user.id, JSON.stringify({ method: "email_otp" })]
      );

      const token = createLocalSessionToken(user.id);
      const redirectTo = "/data-entry";
      const response = jsonNoStore({
        user: {
          id: user.id,
          email: user.email,
          fullName: user.full_name,
          role: user.role,
          isActive: user.is_active,
        },
        redirectTo,
      });
      response.cookies.set(LOCAL_SESSION_COOKIE, token, {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: process.env.NODE_ENV === "production",
        maxAge: 60 * 60 * 12,
      });
      return response;
    }

    return jsonNoStore({ error: "Unsupported OTP action" }, 400);
  } catch (err) {
    return handleApiError(err);
  }
}
