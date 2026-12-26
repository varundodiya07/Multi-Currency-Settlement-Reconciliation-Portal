"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getSupabaseBrowserClient } from "./supabase-browser";

export type RealtimeStatus =
  | "connecting"
  | "live"
  | "reconnecting"
  | "offline"
  | "unavailable";

const SYNC_CHANNEL_NAME = "settlement-portal-sync";

export function broadcastPortalSync(topic: string, recordId = "all"): void {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") {
    return;
  }
  try {
    const ch = new BroadcastChannel(SYNC_CHANNEL_NAME);
    ch.postMessage({ topic, recordId, ts: Date.now() });
    ch.close();
  } catch {
    // Ignore environments where BroadcastChannel is restricted
  }
}

export function useRealtimeSync(options: {
  enabled: boolean;
  runtimeMode?: "local" | "supabase";
  topics: string[];
  onRefresh: (topic: string) => void;
}) {
  const [status, setStatus] = useState<RealtimeStatus>("connecting");
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [retrySeq, setRetrySeq] = useState(0);

  const onRefreshRef = useRef(options.onRefresh);
  onRefreshRef.current = options.onRefresh;
  const topicsKey = options.topics.join(",");
  const hadDisconnectRef = useRef(false);
  const failureCountRef = useRef(0);
  const pollCursorRef = useRef<number>(0);

  const retryConnection = useCallback(() => {
    failureCountRef.current = 0;
    setStatus(navigator.onLine ? "reconnecting" : "offline");
    setRetrySeq((s) => s + 1);
  }, []);

  useEffect(() => {
    if (!options.enabled) return;

    let es: EventSource | null = null;
    let closed = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let healthTimer: ReturnType<typeof setInterval> | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let wsSubscribed = false;

    const supabase = getSupabaseBrowserClient(options.runtimeMode);
    const watchedTopics = new Set(topicsKey.split(",").filter(Boolean));

    const emitTopic = (topic: string) => {
      if (closed || !topic) return;
      if (
        topic === "reconnect" ||
        !watchedTopics.size ||
        watchedTopics.has(topic)
      ) {
        setLastSyncAt(new Date().toISOString());
        onRefreshRef.current(topic);
      }
    };

    const probeBackendHealth = async (): Promise<boolean> => {
      if (!navigator.onLine) {
        hadDisconnectRef.current = true;
        if (!closed) setStatus("offline");
        return false;
      }
      try {
        const ctrl = new AbortController();
        const tid = setTimeout(() => ctrl.abort(), 5000);
        const res = await fetch("/api/health", {
          cache: "no-store",
          signal: ctrl.signal,
        });
        clearTimeout(tid);
        if (!res.ok) {
          if (!closed) setStatus("unavailable");
          return false;
        }
        const json = (await res.json().catch(() => null)) as { ok?: boolean } | null;
        if (!json?.ok) {
          if (!closed) setStatus("unavailable");
          return false;
        }
        return true;
      } catch {
        if (!closed) {
          setStatus(navigator.onLine ? "unavailable" : "offline");
        }
        return false;
      }
    };

    let bc: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== "undefined") {
      try {
        bc = new BroadcastChannel(SYNC_CHANNEL_NAME);
        bc.onmessage = (msg) => {
          const topic = String((msg.data as { topic?: string } | null)?.topic ?? "");
          if (topic) emitTopic(topic);
        };
      } catch {
        bc = null;
      }
    }

    const runSignalPoll = async (updateCloudLiveStatus = false) => {
      if (closed || !navigator.onLine) {
        return;
      }
      try {
        const res = await fetch(`/api/realtime/poll?since=${pollCursorRef.current}`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const json = (await res.json()) as {
          latestId?: number;
          events?: Array<{ id: number; topic: string }>;
        };
        if (typeof json.latestId === "number" && json.latestId > pollCursorRef.current) {
          pollCursorRef.current = json.latestId;
        }
        const seen = new Set<string>();
        for (const ev of json.events ?? []) {
          if (ev.id > pollCursorRef.current) pollCursorRef.current = ev.id;
          if (ev.topic && !seen.has(ev.topic)) {
            seen.add(ev.topic);
            emitTopic(ev.topic);
          }
        }
        if (
          updateCloudLiveStatus &&
          supabase &&
          !wsSubscribed &&
          (await probeBackendHealth()) &&
          !closed
        ) {
          setStatus("live");
        }
      } catch {
        // Non-fatal fallback polling error
      }
    };

    const connectSse = () => {
      if (closed || supabase) return;
      if (!navigator.onLine) {
        hadDisconnectRef.current = true;
        setStatus("offline");
        return;
      }
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      if (es) {
        es.close();
        es = null;
      }

      es = new EventSource("/api/realtime");

      es.addEventListener("connected", async () => {
        if (closed) return;
        const healthy = await probeBackendHealth();
        if (closed || !healthy) return;
        failureCountRef.current = 0;
        setStatus("live");
        setLastSyncAt(new Date().toISOString());
        void runSignalPoll(false);
        if (hadDisconnectRef.current) {
          hadDisconnectRef.current = false;
          emitTopic("reconnect");
        }
      });

      es.addEventListener("signal", (event) => {
        if (closed) return;
        try {
          const parsed = JSON.parse((event as MessageEvent<string>).data) as {
            topic?: string;
            seq?: number;
          };
          if (typeof parsed.seq === "number" && parsed.seq > pollCursorRef.current) {
            pollCursorRef.current = parsed.seq;
          }
          emitTopic(parsed.topic ?? "");
        } catch {
          // Ignore malformed keepalive
        }
      });

      es.onerror = async () => {
        if (closed) return;
        hadDisconnectRef.current = true;
        failureCountRef.current += 1;
        es?.close();
        es = null;

        if (!navigator.onLine) {
          setStatus("offline");
          return;
        }

        setStatus(failureCountRef.current >= 2 ? "unavailable" : "reconnecting");
        const healthy = await probeBackendHealth();
        if (closed) return;
        if (!healthy) {
          setStatus(navigator.onLine ? "unavailable" : "offline");
          retryTimer = setTimeout(connectSse, 5000);
          return;
        }
        retryTimer = setTimeout(connectSse, 1500);
      };
    };

    const handleOffline = () => {
      hadDisconnectRef.current = true;
      failureCountRef.current = 0;
      wsSubscribed = false;
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      es?.close();
      es = null;
      setStatus("offline");
    };

    const handleOnline = () => {
      failureCountRef.current = 0;
      setStatus("reconnecting");
      emitTopic("reconnect");
      if (!supabase) {
        connectSse();
      } else {
        setRetrySeq((s) => s + 1);
      }
    };

    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);

    if (!navigator.onLine) {
      hadDisconnectRef.current = true;
      setStatus("offline");
    }

    healthTimer = setInterval(() => {
      if (closed || document.visibilityState !== "visible") return;
      if (!navigator.onLine) {
        setStatus("offline");
        return;
      }
      void probeBackendHealth().then((healthy) => {
        if (closed || !healthy) return;
        if (!supabase && !es) {
          connectSse();
        }
      });
    }, 30_000);

    if (supabase) {
      let currentChannel: ReturnType<typeof supabase.channel> | null = null;
      let authSub: { subscription: { unsubscribe: () => void } } | null = null;
      let tickCount = 0;

      const runCloudPoll = () => runSignalPoll(true);

      const initCloudRealtime = async () => {
        try {
          const {
            data: { session },
          } = await supabase.auth.getSession();
          if (session?.access_token) {
            await supabase.realtime.setAuth(session.access_token);
          }
        } catch {
          // Continue even if getSession is unavailable
        }
        if (closed) return;

        // Prime poll cursor at current head so fallback never replays historical rows
        void runCloudPoll();

        const authListener = supabase.auth.onAuthStateChange((_event, nextSession) => {
          if (nextSession?.access_token && !closed) {
            void supabase.realtime.setAuth(nextSession.access_token);
          }
        });
        authSub = authListener.data;

        currentChannel = supabase
          .channel(`settlement-live-${retrySeq}-${Date.now()}`)
          .on(
            "postgres_changes",
            { event: "INSERT", schema: "public", table: "realtime_signals" },
            (payload) => {
              const row = payload.new as { id?: number; topic?: string } | null;
              if (typeof row?.id === "number" && row.id > pollCursorRef.current) {
                pollCursorRef.current = row.id;
              }
              emitTopic(String(row?.topic ?? ""));
            }
          )
          .subscribe((state) => {
            if (closed) return;
            if (state === "SUBSCRIBED") {
              wsSubscribed = true;
              void probeBackendHealth().then((healthy) => {
                if (closed || !healthy) return;
                failureCountRef.current = 0;
                setStatus("live");
                setLastSyncAt(new Date().toISOString());
                if (hadDisconnectRef.current) {
                  hadDisconnectRef.current = false;
                  emitTopic("reconnect");
                }
              });
            } else if (
              state === "CHANNEL_ERROR" ||
              state === "TIMED_OUT" ||
              state === "CLOSED"
            ) {
              wsSubscribed = false;
              hadDisconnectRef.current = true;
              failureCountRef.current += 1;
              if (!navigator.onLine) {
                setStatus("offline");
                return;
              }
              void probeBackendHealth().then((healthy) => {
                if (closed) return;
                setStatus(healthy ? "reconnecting" : "unavailable");
                if (retryTimer) clearTimeout(retryTimer);
                retryTimer = setTimeout(() => {
                  if (!closed) setRetrySeq((s) => s + 1);
                }, healthy ? 3500 : 7000);
              });
            }
          });

        // Poll every 4s when WS isn't subscribed; silent 16s catch-up even when subscribed
        pollTimer = setInterval(() => {
          tickCount += 1;
          if (wsSubscribed && tickCount % 4 !== 0) return;
          void runCloudPoll();
        }, 4000);
      };

      void initCloudRealtime();

      return () => {
        closed = true;
        wsSubscribed = false;
        if (retryTimer) clearTimeout(retryTimer);
        if (healthTimer) clearInterval(healthTimer);
        if (pollTimer) clearInterval(pollTimer);
        window.removeEventListener("offline", handleOffline);
        window.removeEventListener("online", handleOnline);
        bc?.close();
        authSub?.subscription.unsubscribe();
        if (currentChannel) {
          void supabase.removeChannel(currentChannel);
        }
      };
    }

    connectSse();
    // Resilient lightweight cursor catch-up for local SSE mode so cross-context signals never stall
    pollTimer = setInterval(() => {
      if (!closed && failureCountRef.current === 0) {
        void runSignalPoll(false);
      }
    }, 2000);

    return () => {
      closed = true;
      if (healthTimer) clearInterval(healthTimer);
      if (pollTimer) clearInterval(pollTimer);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
      bc?.close();
      if (retryTimer) clearTimeout(retryTimer);
      es?.close();
    };
  }, [options.enabled, options.runtimeMode, topicsKey, retrySeq]);

  return { status, lastSyncAt, retryConnection };
}
