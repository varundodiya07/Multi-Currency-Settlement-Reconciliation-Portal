import { NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentSessionTokenId, requireAuthenticatedUser } from "@/lib/server/auth";
import { writeSystemAudit } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { getUserDetailsAndHierarchy } from "@/lib/server/invitations";
import { execServiceQuery } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseAdminClient, createSupabaseServerClient } from "@/lib/server/supabase";

const SessionActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("revoke_session"),
    sessionId: z.string().uuid(),
  }),
  z.object({
    action: z.literal("revoke_other_sessions"),
  }),
]);

export async function GET() {
  try {
    const actor = await requireAuthenticatedUser();
    const currentTokenId = await getCurrentSessionTokenId();
    const googleOAuthConfigured =
      !isLocalDevDbMode() && process.env.NEXT_PUBLIC_GOOGLE_OAUTH_ENABLED === "1";

    if (isLocalDevDbMode()) {
      const [profRes, sessRes, histRes, secRes] = await Promise.all([
        execServiceQuery<{
          id: string;
          email: string;
          personal_email: string;
          full_name: string;
          role: string;
          is_main_admin: boolean;
          staff_code: string | null;
          phone_number: string;
          address: string;
          govt_id_masked: string;
          birth_date: string | null;
          created_at: string;
        }>(
          `SELECT id, email, COALESCE(personal_email, '') AS personal_email, full_name, role,
                  COALESCE(is_main_admin, false) AS is_main_admin, staff_code,
                  phone_number, address, govt_id_masked, birth_date::text AS birth_date, created_at
           FROM public.profiles WHERE id = $1 LIMIT 1`,
          [actor.id]
        ),
        execServiceQuery<{
          id: string;
          session_token_id: string;
          user_agent: string;
          ip_address: string;
          mfa_verified: boolean;
          remember_me: boolean;
          created_at: string;
          last_seen_at: string;
        }>(
          `SELECT id, session_token_id, user_agent, ip_address, mfa_verified, remember_me, created_at, last_seen_at
           FROM public.user_sessions
           WHERE user_id = $1 AND revoked_at IS NULL
           ORDER BY last_seen_at DESC
           LIMIT 20`,
          [actor.id]
        ),
        execServiceQuery<{
          id: string;
          action: string;
          new_value: Record<string, unknown> | null;
          created_at: string;
        }>(
          `SELECT id, action, new_value, created_at
           FROM public.audit_events
           WHERE actor_id = $1 AND action LIKE 'auth.%'
           ORDER BY created_at DESC
           LIMIT 25`,
          [actor.id]
        ),
        execServiceQuery<{ totp_enabled: boolean; totp_enforced: boolean }>(
          `SELECT totp_enabled, COALESCE(totp_enforced, false) AS totp_enforced
           FROM public.user_security WHERE user_id = $1 LIMIT 1`,
          [actor.id]
        ),
      ]);

      const hierarchyDetails = await getUserDetailsAndHierarchy({
        targetUserId: actor.id,
        includeFullAudit: false,
      });

      return jsonNoStore({
        profile: profRes.rows[0] ?? null,
        hierarchy: hierarchyDetails
          ? {
              account_tier: hierarchyDetails.profile.account_tier,
              account_tier_label: hierarchyDetails.profile.account_tier_label,
              permissions: hierarchyDetails.profile.permissions,
              activated_at: hierarchyDetails.profile.activated_at,
              updated_at: hierarchyDetails.profile.updated_at,
              createdBy: hierarchyDetails.createdBy,
              lastModifiedBy: hierarchyDetails.lastModifiedBy,
              latestInvitation: hierarchyDetails.latestInvitation,
              lastLogin: hierarchyDetails.lastLogin,
              creationAncestors: hierarchyDetails.creationAncestors,
              createdDescendants:
                actor.role === "admin" ? hierarchyDetails.createdDescendants : [],
            }
          : null,
        activeSessions: sessRes.rows.map((s) => ({
          id: s.id,
          user_agent: s.user_agent,
          ip_address: s.ip_address,
          mfa_verified: s.mfa_verified,
          remember_me: s.remember_me,
          created_at: s.created_at,
          last_seen_at: s.last_seen_at,
          is_current: Boolean(currentTokenId && s.session_token_id === currentTokenId),
        })),
        loginHistory: histRes.rows,
        security: {
          totpEnabled: Boolean(secRes.rows[0]?.totp_enabled),
          totpEnforced: Boolean(secRes.rows[0]?.totp_enforced),
          googleOAuthConfigured,
          googleLinked: false,
          runtimeMode: "local",
        },
      });
    }

    const admin = createSupabaseAdminClient();
    const supabase = await createSupabaseServerClient();
    const [{ data: prof }, { data: sessions }, { data: history }, { data: sec }, { data: authData }] =
      await Promise.all([
        admin
          .from("profiles")
          .select(
            "id, email, personal_email, full_name, role, is_main_admin, staff_code, phone_number, address, govt_id_masked, birth_date, created_at"
          )
          .eq("id", actor.id)
          .single(),
        admin
          .from("user_sessions")
          .select("id, session_token_id, user_agent, ip_address, mfa_verified, remember_me, created_at, last_seen_at")
          .eq("user_id", actor.id)
          .is("revoked_at", null)
          .order("last_seen_at", { ascending: false })
          .limit(20),
        admin
          .from("audit_events")
          .select("id, action, new_value, created_at")
          .eq("actor_id", actor.id)
          .like("action", "auth.%")
          .order("created_at", { ascending: false })
          .limit(25),
        admin
          .from("user_security")
          .select("totp_enabled, totp_enforced")
          .eq("user_id", actor.id)
          .single(),
        supabase.auth.getUser(),
      ]);

    const identities = authData.user?.identities ?? [];
    const googleLinked = identities.some((id) => id.provider === "google");

    const hierarchyDetails = await getUserDetailsAndHierarchy({
      targetUserId: actor.id,
      includeFullAudit: false,
    });

    return jsonNoStore({
      profile: prof ?? null,
      hierarchy: hierarchyDetails
        ? {
            account_tier: hierarchyDetails.profile.account_tier,
            account_tier_label: hierarchyDetails.profile.account_tier_label,
            permissions: hierarchyDetails.profile.permissions,
            activated_at: hierarchyDetails.profile.activated_at,
            updated_at: hierarchyDetails.profile.updated_at,
            createdBy: hierarchyDetails.createdBy,
            lastModifiedBy: hierarchyDetails.lastModifiedBy,
            latestInvitation: hierarchyDetails.latestInvitation,
            lastLogin: hierarchyDetails.lastLogin,
            creationAncestors: hierarchyDetails.creationAncestors,
            createdDescendants:
              actor.role === "admin" ? hierarchyDetails.createdDescendants : [],
          }
        : null,
      activeSessions: (sessions ?? []).map((s) => ({
        id: s.id,
        user_agent: s.user_agent,
        ip_address: s.ip_address,
        mfa_verified: s.mfa_verified,
        remember_me: s.remember_me,
        created_at: s.created_at,
        last_seen_at: s.last_seen_at,
        is_current: Boolean(currentTokenId && s.session_token_id === currentTokenId),
      })),
      loginHistory: history ?? [],
      security: {
        totpEnabled: Boolean(sec?.totp_enabled),
        totpEnforced: Boolean(sec?.totp_enforced),
        googleOAuthConfigured,
        googleLinked,
        runtimeMode: "supabase",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireAuthenticatedUser();
    const body = SessionActionSchema.parse(await req.json());
    const currentTokenId = await getCurrentSessionTokenId();

    if (body.action === "revoke_session") {
      if (isLocalDevDbMode()) {
        const res = await execServiceQuery<{ id: string }>(
          `UPDATE public.user_sessions
           SET revoked_at = now()
           WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL
           RETURNING id`,
          [body.sessionId, actor.id]
        );
        if (res.rows.length === 0) {
          return jsonNoStore({ error: "Active session not found" }, 404);
        }
      } else {
        const admin = createSupabaseAdminClient();
        const { data, error } = await admin
          .from("user_sessions")
          .update({ revoked_at: new Date().toISOString() })
          .eq("id", body.sessionId)
          .eq("user_id", actor.id)
          .is("revoked_at", null)
          .select("id");
        if (error) throw new Error(error.message);
        if (!data || data.length === 0) {
          return jsonNoStore({ error: "Active session not found" }, 404);
        }
      }

      await writeSystemAudit(actor, "auth.session_revoked", "user_sessions", body.sessionId, null, {
        email: actor.email,
      });
      return jsonNoStore({ ok: true });
    }

    if (isLocalDevDbMode()) {
      await execServiceQuery(
        `UPDATE public.user_sessions
         SET revoked_at = now()
         WHERE user_id = $1 AND revoked_at IS NULL
           AND ($2::text IS NULL OR session_token_id <> $2)`,
        [actor.id, currentTokenId]
      );
    } else {
      const admin = createSupabaseAdminClient();
      let q = admin
        .from("user_sessions")
        .update({ revoked_at: new Date().toISOString() })
        .eq("user_id", actor.id)
        .is("revoked_at", null);
      if (currentTokenId) {
        q = q.neq("session_token_id", currentTokenId);
      }
      await q;
    }

    await writeSystemAudit(actor, "auth.other_sessions_revoked", "profiles", actor.id, null, {
      email: actor.email,
    });
    return jsonNoStore({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
