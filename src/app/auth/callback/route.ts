import { NextRequest, NextResponse } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { getDefaultLandingPath, normalizeAllowedPanels, resolveAccountTier } from "@/lib/domain/permissions";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { deriveCloudSessionTokenId, recordUserSession } from "@/lib/server/auth";
import { resolveRequestOrigin } from "@/lib/server/http";
import { getClientIp } from "@/lib/server/rate-limit";
import { createSupabaseAdminClient, createSupabaseServerClient } from "@/lib/server/supabase";
import type { UserRole } from "@/lib/types";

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
  const { searchParams } = new URL(req.url);
  const origin = resolveRequestOrigin(req);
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
    } else if (!searchParams.get("error")) {
      return NextResponse.redirect(
        `${origin}/auth/complete?next=${encodeURIComponent(nextPath)}`,
        { status: 307 }
      );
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
    const { data: initialProfile, error: profErr } = await admin
      .from("profiles")
      .select("role, is_active, is_main_admin, account_tier, allowed_panels")
      .eq("id", user.id)
      .single();
    let profile = initialProfile;

    if (profErr && /allowed_panels|account_tier|is_main_admin/i.test(profErr.message)) {
      const fallback = await admin
        .from("profiles")
        .select("role, is_active, is_main_admin")
        .eq("id", user.id)
        .single();
      profile = fallback.data as typeof profile;
    }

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

    const tier = resolveAccountTier({
      role: profile.role as UserRole,
      is_main_admin: Boolean((profile as { is_main_admin?: boolean }).is_main_admin),
      account_tier: (profile as { account_tier?: string | null }).account_tier ?? null,
    });
    const allowedPanels = Boolean((profile as { is_main_admin?: boolean }).is_main_admin)
      ? undefined
      : normalizeAllowedPanels(
          tier,
          (profile as { allowed_panels?: unknown }).allowed_panels
        );
    const defaultTarget = getDefaultLandingPath({
      role: profile.role as "admin" | "staff",
      isMainAdmin: Boolean((profile as { is_main_admin?: boolean }).is_main_admin),
      allowedPanels,
    });
    const resolvedTarget =
      nextPath === "/data-entry" ? defaultTarget : nextPath;
    return NextResponse.redirect(`${origin}${resolvedTarget}`);
  } catch {
    return NextResponse.redirect(`${origin}/login?error=auth_callback_failed`);
  }
}
