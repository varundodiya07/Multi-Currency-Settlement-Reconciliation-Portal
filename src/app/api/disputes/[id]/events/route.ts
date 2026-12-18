import { NextRequest } from "next/server";
import { requireAuthenticatedUser } from "@/lib/server/auth";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { execServiceQuery, queryWithActor } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseAdminClient, createSupabaseServerClient } from "@/lib/server/supabase";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAuthenticatedUser();
    const { id } = await context.params;

    if (isLocalDevDbMode()) {
      const evRes = await queryWithActor<{
        id: string;
        from_status: string | null;
        to_status: string;
        note: string;
        actor_id: string | null;
        created_at: string;
      }>(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `SELECT id, from_status, to_status, note, actor_id, created_at
         FROM public.dispute_events
         WHERE dispute_id = $1::uuid
         ORDER BY created_at ASC`,
        [id]
      );

      let profileMap = new Map<string, { email: string; role: string }>();
      if (actor.role === "admin") {
        const ids = Array.from(
          new Set(evRes.rows.map((r) => r.actor_id).filter((v): v is string => Boolean(v)))
        );
        if (ids.length > 0) {
          const pRes = await execServiceQuery<{ id: string; email: string; role: string }>(
            `SELECT id, email, role FROM public.profiles WHERE id = ANY($1::uuid[])`,
            [ids]
          );
          profileMap = new Map(pRes.rows.map((p) => [p.id, { email: p.email, role: p.role }]));
        }
      }

      return jsonNoStore({
        events: evRes.rows.map((ev) => {
          const prof = ev.actor_id ? profileMap.get(ev.actor_id) : undefined;
          return {
            id: ev.id,
            from_status: ev.from_status,
            to_status: ev.to_status,
            note: ev.note,
            actor_label:
              actor.role === "admin"
                ? prof
                  ? `${prof.email} (${prof.role})`
                  : ev.actor_id || "System"
                : ev.actor_id === actor.id
                ? actor.email
                : "Portal User",
            created_at: ev.created_at,
          };
        }),
      });
    }

    const supabase = await createSupabaseServerClient();
    const { data: evRows, error } = await supabase
      .from("dispute_events")
      .select("id, from_status, to_status, note, actor_id, created_at")
      .eq("dispute_id", id)
      .order("created_at", { ascending: true });
    if (error) throw new Error(error.message);

    let profileMap = new Map<string, { email: string; role: string }>();
    if (actor.role === "admin") {
      const ids = Array.from(
        new Set((evRows ?? []).map((r) => r.actor_id).filter((v): v is string => Boolean(v)))
      );
      if (ids.length > 0) {
        const admin = createSupabaseAdminClient();
        const { data: profiles } = await admin
          .from("profiles")
          .select("id, email, role")
          .in("id", ids);
        profileMap = new Map(
          (profiles ?? []).map((p) => [p.id, { email: p.email, role: p.role }])
        );
      }
    }

    return jsonNoStore({
      events: (evRows ?? []).map((ev) => {
        const prof = ev.actor_id ? profileMap.get(ev.actor_id) : undefined;
        return {
          id: ev.id,
          from_status: ev.from_status,
          to_status: ev.to_status,
          note: ev.note,
          actor_label:
            actor.role === "admin"
              ? prof
                ? `${prof.email} (${prof.role})`
                : ev.actor_id || "System"
              : ev.actor_id === actor.id
              ? actor.email
              : "Portal User",
          created_at: ev.created_at,
        };
      }),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
