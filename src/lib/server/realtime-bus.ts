import crypto from "node:crypto";
import { EventEmitter } from "node:events";

export interface RealtimeSignalPayload {
  id: string;
  seq?: number;
  topic: string;
  recordId: string;
  eventType: string;
  ts: string;
}

interface BufferedSignal {
  id: number;
  topic: string;
  recordId: string;
  eventType: string;
  createdAt: string;
}

const globalForBus = globalThis as unknown as {
  __settlementRealtimeBus?: EventEmitter;
  __settlementRealtimeSeq?: number;
  __settlementRealtimeRing?: BufferedSignal[];
};

function getBus(): EventEmitter {
  if (!globalForBus.__settlementRealtimeBus) {
    const bus = new EventEmitter();
    bus.setMaxListeners(200);
    globalForBus.__settlementRealtimeBus = bus;
  }
  return globalForBus.__settlementRealtimeBus;
}

function getRing(): BufferedSignal[] {
  if (!globalForBus.__settlementRealtimeRing) {
    globalForBus.__settlementRealtimeRing = [];
  }
  return globalForBus.__settlementRealtimeRing;
}

export function broadcastLocalRealtimeSignal(
  topic: string,
  recordId = "all",
  eventType = "update"
): void {
  const nextSeq = (globalForBus.__settlementRealtimeSeq ?? 0) + 1;
  globalForBus.__settlementRealtimeSeq = nextSeq;
  const ts = new Date().toISOString();

  const ring = getRing();
  ring.push({
    id: nextSeq,
    topic,
    recordId,
    eventType,
    createdAt: ts,
  });
  if (ring.length > 500) {
    ring.splice(0, ring.length - 500);
  }

  const payload: RealtimeSignalPayload = {
    id: crypto.randomUUID(),
    seq: nextSeq,
    topic,
    recordId,
    eventType,
    ts,
  };
  getBus().emit("signal", payload);
}

export function getRecentLocalSignalsAfter(since: number): {
  latestId: number;
  events: BufferedSignal[];
} {
  const latestId = globalForBus.__settlementRealtimeSeq ?? 0;
  if (since <= 0) {
    return { latestId, events: [] };
  }
  const ring = getRing();
  return {
    latestId,
    events: ring.filter((entry) => entry.id > since),
  };
}

export function subscribeLocalRealtimeSignals(
  listener: (payload: RealtimeSignalPayload) => void
): () => void {
  const bus = getBus();
  bus.on("signal", listener);
  return () => {
    bus.off("signal", listener);
  };
}
