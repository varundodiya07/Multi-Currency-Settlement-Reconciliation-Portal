"use client";

import { useEffect, useRef, useState } from "react";
import { getSupabaseBrowserClient } from "./supabase-browser";

export type RealtimeStatus = "connecting" | "live" | "reconnecting" | "offline";

export function useRealtimeSync(options: {
  enabled: boolean;
  topics: string[];
  onRefresh: (topic: string) => void;
}) {
  const [status, setStatus] = useState<RealtimeStatus>("connecting");
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const onRefreshRef = useRef(options.onRefresh);
  onRefreshRef.current = options.onRefresh;
  const topicsKey = options.topics.join(",");
  const hadDisconnectRef = useRef(false);

  useEffect(() => {
    if (!options.enabled) return;

    let es: EventSource | null = null;
    let closed = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const supabase = getSupabaseBrowserClient();
    const watchedTopics = new Set(topicsKey.split(",").filter(Boolean));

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

      es.addEventListener("connected", () => {
        if (closed) return;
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

      es.onerror = () => {
        if (closed) return;
        hadDisconnectRef.current = true;
        es?.close();
        es = null;
        setStatus(navigator.onLine ? "reconnecting" : "offline");
        if (navigator.onLine) {
          retryTimer = setTimeout(connectSse, 1500);
        }
      };
    };

    const handleOffline = () => {
      hadDisconnectRef.current = true;
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      es?.close();
      es = null;
      setStatus("offline");
    };
    const handleOnline = () => {
      setStatus("reconnecting");
      onRefreshRef.current("reconnect");
      if (!supabase) {
        connectSse();
      }
    };

    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);

    if (!navigator.onLine) {
      hadDisconnectRef.current = true;
      setStatus("offline");
    }

    if (supabase) {
      const channel = supabase
        .channel(`settlement-live-${topicsKey}`)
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
            setStatus("live");
            setLastSyncAt(new Date().toISOString());
            if (hadDisconnectRef.current) {
              hadDisconnectRef.current = false;
              onRefreshRef.current("reconnect");
            }
          } else if (state === "CHANNEL_ERROR" || state === "TIMED_OUT" || state === "CLOSED") {
            hadDisconnectRef.current = true;
            setStatus(navigator.onLine ? "reconnecting" : "offline");
          }
        });

      return () => {
        closed = true;
        window.removeEventListener("offline", handleOffline);
        window.removeEventListener("online", handleOnline);
        void supabase.removeChannel(channel);
      };
    }

    connectSse();

    return () => {
      closed = true;
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
      if (retryTimer) clearTimeout(retryTimer);
      es?.close();
    };
  }, [options.enabled, topicsKey]);

  return { status, lastSyncAt };
}
