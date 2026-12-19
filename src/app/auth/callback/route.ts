import { NextRequest, NextResponse } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { deriveCloudSessionTokenId, recordUserSession } from "@/lib/server/auth";
import { getClientIp } from "@/lib/server/rate-limit";
import { createSupabaseAdminClient, createSupabaseServerClient } from "@/lib/server/supabase";

const ALLOWED_OTP_TYPES = new Set<EmailOtpType>([
  "invite",
  "recovery",
  "signup",
  "email_change",
  "magiclink",
]);

function safeRelativeNext(raw: string | null): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) {
    return "/data-entry";
  }
  return raw;
}

export async function GET(req: NextRequest) {
  const { searchParams, origin } = new URL(req.url);
  if (isLocalDevDbMode()) {
    return NextResponse.redirect(`${origin}/login`);
  }

  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const otpType = searchParams.get("type") as EmailOtpType | null;
  const nextPath = safeRelativeNext(searchParams.get("next"));

  try {
    const supabase = await createSupabaseServerClient();

    if (code) {
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      if (error) {
        return NextResponse.redirect(`${origin}/login?error=invalid_link`);
      }
    } else if (tokenHash && otpType && ALLOWED_OTP_TYPES.has(otpType)) {
      const { error } = await supabase.auth.verifyOtp({
        token_hash: tokenHash,
        type: otpType,
      });
      if (error) {
        return NextResponse.redirect(`${origin}/login?error=invalid_link`);
      }
    } else {
      return NextResponse.redirect(`${origin}/login?error=invalid_link`);
    }

    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.redirect(`${origin}/login`);
    }

    const admin = createSupabaseAdminClient();
    const { data: profile } = await admin
      .from("profiles")
      .select("role, is_active")
      .eq("id", user.id)
      .single();

    if (!profile || !profile.is_active) {
      await supabase.auth.signOut();
      return NextResponse.redirect(`${origin}/login?error=account_disabled`);
    }

    const {
      data: { session },
    } = await supabase.auth.getSession();
    const cloudTokenId = deriveCloudSessionTokenId(session?.access_token);
    if (cloudTokenId) {
      await recordUserSession({
        userId: user.id,
        sessionTokenId: cloudTokenId,
        userAgent: req.headers.get("user-agent") ?? "",
        ipAddress: getClientIp(req),
        mfaVerified: false,
        rememberMe: false,
      });
    }

    const resolvedTarget =
      nextPath === "/data-entry" && profile.role === "admin" ? "/dashboard" : nextPath;
    return NextResponse.redirect(`${origin}${resolvedTarget}`);
  } catch {
    return NextResponse.redirect(`${origin}/login?error=auth_callback_failed`);
  }
}
