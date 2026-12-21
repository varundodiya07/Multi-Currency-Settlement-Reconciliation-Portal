import { NextRequest } from "next/server";
import { z } from "zod";
import {
  getDefaultLandingPath,
  normalizeAllowedPanels,
  resolveAccountTier,
} from "@/lib/domain/permissions";
import { deriveCloudSessionTokenId, recordUserSession } from "@/lib/server/auth";
import { emitRealtimeSignal } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
} from "@/lib/server/supabase";
import type { UserRole } from "@/lib/types";

const SessionSyncSchema = z.object({
  next: z.string().max(240).optional(),
  eventType: z.string().max(64).optional(),
});

function sanitizeNextPath(raw: string | undefined): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) {
    return "/data-entry";
  }
  return raw;
}

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.json().catch(() => ({}));
    const body = SessionSyncSchema.parse(rawBody);
    const requestedNext = sanitizeNextPath(body.next);

    if (isLocalDevDbMode()) {
      return jsonNoStore({ ok: true, redirectTo: requestedNext });
    }

    const supabase = await createSupabaseServerClient();
    const [
      {
        data: { user },
      },
      {
        data: { session },
      },
    ] = await Promise.all([supabase.auth.getUser(), supabase.auth.getSession()]);

    if (!user) {
      return jsonNoStore(
        { error: "Recovery or sign-in session is missing or has expired." },
        401
      );
    }

    const admin = createSupabaseAdminClient();
    let { data: profile, error: profErr } = await admin
      .from("profiles")
      .select(
        "id, email, full_name, role, is_active, is_main_admin, account_tier, allowed_panels"
      )
      .eq("id", user.id)
      .single();

    if (profErr && /allowed_panels|account_tier|is_main_admin/i.test(profErr.message)) {
      const fallback = await admin
        .from("profiles")
        .select("id, email, full_name, role, is_active, is_main_admin")
        .eq("id", user.id)
        .single();
      profile = fallback.data as typeof profile;
      profErr = fallback.error;
    }

    if (profErr || !profile) {
      await supabase.auth.signOut().catch(() => undefined);
      return jsonNoStore(
        { error: "Account profile is not provisioned in this portal." },
        403
      );
    }

    if (!profile.is_active) {
      await supabase.auth.signOut().catch(() => undefined);
      return jsonNoStore(
        { error: "Your account has been disabled by an administrator." },
        403
      );
    }

    const sessionTokenId = deriveCloudSessionTokenId(session?.access_token);
    if (sessionTokenId) {
      await recordUserSession({
        userId: user.id,
        sessionTokenId,
        userAgent: req.headers.get("user-agent") ?? "",
        ipAddress:
          req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
        mfaVerified: false,
        rememberMe: false,
      });
    }

    await admin
      .from("profiles")
      .update({ last_login_at: new Date().toISOString() })
      .eq("id", user.id);

    await admin.from("audit_events").insert({
      actor_id: user.id,
      actor_email: profile.email,
      actor_role: profile.role,
      action:
        body.eventType === "recovery"
          ? "user.recovery_session_verified"
          : "user.callback_login",
      record_type: "profiles",
      record_id: user.id,
      new_value: { method: body.eventType || "callback" },
    });

    await emitRealtimeSignal(["audit", "profiles"], user.id, "session_sync");

    const tier = resolveAccountTier({
      role: profile.role as UserRole,
      is_main_admin: Boolean(profile.is_main_admin),
      account_tier: (profile as { account_tier?: string | null }).account_tier ?? null,
    });
    const allowedPanels = Boolean(profile.is_main_admin)
      ? undefined
      : normalizeAllowedPanels(
          tier,
          (profile as { allowed_panels?: unknown }).allowed_panels
        );

    const defaultHome = getDefaultLandingPath({
      role: profile.role as "admin" | "staff",
      isMainAdmin: Boolean(profile.is_main_admin),
      allowedPanels,
    });

    const redirectTo =
      body.eventType === "recovery"
        ? "/update-password"
        : requestedNext === "/data-entry"
          ? defaultHome
          : requestedNext;

    return jsonNoStore({ ok: true, redirectTo });
  } catch (err) {
    return handleApiError(err);
  }
}
