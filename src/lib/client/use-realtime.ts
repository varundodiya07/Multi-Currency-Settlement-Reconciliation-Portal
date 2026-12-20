"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getSupabaseBrowserClient } from "./supabase-browser";

export type RealtimeStatus =
  | "connecting"
  | "live"
  | "reconnecting"
  | "offline"
  | "unavailable";

export function useRealtimeSync(options: {
  enabled: boolean;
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

    const supabase = getSupabaseBrowserClient();
    const watchedTopics = new Set(topicsKey.split(",").filter(Boolean));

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
        if (hadDisconnectRef.current) {
          hadDisconnectRef.current = false;
          onRefreshRef.current("reconnect");
        }
      });

      es.addEventListener("signal", (event) => {
        if (closed) return;
        try {
          const parsed = JSON.parse((event as MessageEvent<string>).data) as { topic?: string };
          const topic = parsed.topic ?? "";
          if (!watchedTopics.size || watchedTopics.has(topic)) {
            setLastSyncAt(new Date().toISOString());
            onRefreshRef.current(topic);
          }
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
      onRefreshRef.current("reconnect");
      if (!supabase) {
        connectSse();
      } else {
        void probeBackendHealth();
      }
    };

    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);

    if (!navigator.onLine) {
      hadDisconnectRef.current = true;
      setStatus("offline");
    }

    // Periodic server reachability watchdog so "Live" is never shown if backend goes down silently
    healthTimer = setInterval(() => {
      if (closed || document.visibilityState !== "visible") return;
      if (!navigator.onLine) {
        setStatus("offline");
        return;
      }
      void probeBackendHealth().then((healthy) => {
        if (closed) return;
        if (!healthy) return;
        if (!supabase && !es) {
          connectSse();
        }
      });
    }, 30_000);

    if (supabase) {
      const channel = supabase
        .channel(`settlement-live-${topicsKey}-${retrySeq}`)
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "realtime_signals" },
          (payload) => {
            const topic = String((payload.new as { topic?: string })?.topic ?? "");
            if (!watchedTopics.size || watchedTopics.has(topic)) {
              setLastSyncAt(new Date().toISOString());
              onRefreshRef.current(topic);
            }
          }
        )
        .subscribe((state) => {
          if (state === "SUBSCRIBED") {
            void probeBackendHealth().then((healthy) => {
              if (closed || !healthy) return;
              failureCountRef.current = 0;
              setStatus("live");
              setLastSyncAt(new Date().toISOString());
              if (hadDisconnectRef.current) {
                hadDisconnectRef.current = false;
                onRefreshRef.current("reconnect");
              }
            });
          } else if (state === "CHANNEL_ERROR" || state === "TIMED_OUT" || state === "CLOSED") {
            hadDisconnectRef.current = true;
            failureCountRef.current += 1;
            if (!navigator.onLine) {
              setStatus("offline");
              return;
            }
            void probeBackendHealth().then((healthy) => {
              if (closed) return;
              setStatus(healthy ? "reconnecting" : "unavailable");
            });
          }
        });

      return () => {
        closed = true;
        if (healthTimer) clearInterval(healthTimer);
        window.removeEventListener("offline", handleOffline);
        window.removeEventListener("online", handleOnline);
        void supabase.removeChannel(channel);
      };
    }

    connectSse();

    return () => {
      closed = true;
      if (healthTimer) clearInterval(healthTimer);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
      if (retryTimer) clearTimeout(retryTimer);
      es?.close();
    };
  }, [options.enabled, topicsKey, retrySeq]);

  return { status, lastSyncAt, retryConnection };
}
