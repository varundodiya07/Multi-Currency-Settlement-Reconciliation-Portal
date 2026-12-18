import crypto from "node:crypto";
import { EventEmitter } from "node:events";

export interface RealtimeSignalPayload {
  id: string;
  topic: string;
  recordId: string;
  eventType: string;
  ts: string;
}

const globalForBus = globalThis as unknown as {
  __settlementRealtimeBus?: EventEmitter;
};

function getBus(): EventEmitter {
  if (!globalForBus.__settlementRealtimeBus) {
    const bus = new EventEmitter();
    bus.setMaxListeners(200);
    globalForBus.__settlementRealtimeBus = bus;
  }
  return globalForBus.__settlementRealtimeBus;
}

export function broadcastLocalRealtimeSignal(topic: string, recordId = "all", eventType = "update"): void {
  const payload: RealtimeSignalPayload = {
    id: crypto.randomUUID(),
    topic,
    recordId,
    eventType,
    ts: new Date().toISOString(),
  };
  getBus().emit("signal", payload);
}

export function subscribeLocalRealtimeSignals(listener: (payload: RealtimeSignalPayload) => void): () => void {
  const bus = getBus();
  bus.on("signal", listener);
  return () => {
    bus.off("signal", listener);
  };
}
