import { NextRequest } from "next/server";
import { requireAuthenticatedUser } from "@/lib/server/auth";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { getRecentLocalSignalsAfter } from "@/lib/server/realtime-bus";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseAdminClient } from "@/lib/server/supabase";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const actor = await requireAuthenticatedUser();
    const { searchParams } = new URL(req.url);
    const sinceRaw = Number(searchParams.get("since") ?? "0");
    const since = Number.isFinite(sinceRaw) && sinceRaw > 0 ? Math.floor(sinceRaw) : 0;

    if (isLocalDevDbMode()) {
      const { latestId, events } = getRecentLocalSignalsAfter(since);
      const filtered =
        actor.role === "admin"
          ? events
          : events.filter((ev) => ev.topic !== "kyc" && ev.topic !== "audit");
      return jsonNoStore({ latestId, events: filtered });
    }

    const admin = createSupabaseAdminClient();
    if (since === 0) {
      const { data: latestRow, error } = await admin
        .from("realtime_signals")
        .select("id")
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return jsonNoStore({
        latestId: Number(latestRow?.id ?? 0),
        events: [],
      });
    }

    const { data: rows, error } = await admin
      .from("realtime_signals")
      .select("id, topic, record_id, event_type, created_at")
      .gt("id", since)
      .order("id", { ascending: true })
      .limit(100);

    if (error) throw new Error(error.message);

    const allEvents = (rows ?? []).map((r) => ({
      id: Number(r.id),
      topic: String(r.topic),
      recordId: String(r.record_id ?? ""),
      eventType: String(r.event_type ?? "update"),
      createdAt: String(r.created_at ?? ""),
    }));

    const latestId =
      allEvents.length > 0 ? allEvents[allEvents.length - 1]!.id : since;
    const filtered =
      actor.role === "admin"
        ? allEvents
        : allEvents.filter((ev) => ev.topic !== "kyc" && ev.topic !== "audit");

    return jsonNoStore({ latestId, events: filtered });
  } catch (err) {
    return handleApiError(err);
  }
}
