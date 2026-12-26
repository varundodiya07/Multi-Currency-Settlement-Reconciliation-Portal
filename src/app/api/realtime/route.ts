import { NextRequest } from "next/server";
import { getSessionUser } from "@/lib/server/auth";
import { subscribeLocalRealtimeSignals } from "@/lib/server/realtime-bus";
import { isLocalDevDbMode } from "@/lib/server/runtime";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!isLocalDevDbMode()) {
    return new Response("Not used in Supabase mode", { status: 404 });
  }

  const { user, disabled } = await getSessionUser();
  if (!user || disabled) {
    return new Response("Unauthorized", { status: disabled ? 403 : 401 });
  }

  const encoder = new TextEncoder();
  let unsubscribe: (() => void) | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const sendEvent = (event: string, data: unknown) => {
        try {
          controller.enqueue(
            encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
          );
        } catch {
          // Stream closed
        }
      };

      sendEvent("connected", { ok: true, ts: new Date().toISOString() });

      unsubscribe = subscribeLocalRealtimeSignals((payload) => {
        // Strictly sanitized invalidation message: zero sensitive amounts or margins
        sendEvent("signal", {
          id: payload.id,
          topic: payload.topic,
          eventType: payload.eventType,
          ts: payload.ts,
        });
      });

      heartbeat = setInterval(() => {
        sendEvent("ping", { ts: new Date().toISOString() });
      }, 20_000);

      req.signal.addEventListener("abort", () => {
        if (unsubscribe) unsubscribe();
        if (heartbeat) clearInterval(heartbeat);
        try {
          controller.close();
        } catch {
          // Already closed
        }
      });
    },
    cancel() {
      if (unsubscribe) unsubscribe();
      if (heartbeat) clearInterval(heartbeat);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "Content-Encoding": "none",
      "X-Accel-Buffering": "no",
      Connection: "keep-alive",
    },
  });
}
