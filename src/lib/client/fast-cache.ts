"use client";

interface CacheEntry<T> {
  data: T;
  savedAt: number;
  userScope: string;
}

const MEMORY_CACHE = new Map<string, CacheEntry<unknown>>();
const SESSION_PREFIX = "settlement_fc_v1:";
let activeUserScope = "";

export function setFastCacheUserScope(userId: string) {
  const normalized = userId || "";
  if (activeUserScope && activeUserScope !== normalized) {
    clearFastCache();
  }
  activeUserScope = normalized;
}

export function readFastCache<T>(key: string, maxAgeMs = 90_000): T | null {
  if (!activeUserScope) return null;
  const now = Date.now();
  const mem = MEMORY_CACHE.get(key);
  if (mem && mem.userScope === activeUserScope && now - mem.savedAt <= maxAgeMs) {
    return mem.data as T;
  }

  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(`${SESSION_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheEntry<T>;
    if (parsed.userScope !== activeUserScope || now - parsed.savedAt > maxAgeMs) {
      window.sessionStorage.removeItem(`${SESSION_PREFIX}${key}`);
      return null;
    }
    MEMORY_CACHE.set(key, parsed);
    return parsed.data;
  } catch {
    return null;
  }
}

export function writeFastCache<T>(key: string, data: T): void {
  if (!activeUserScope) return;
  const entry: CacheEntry<T> = {
    data,
    savedAt: Date.now(),
    userScope: activeUserScope,
  };
  MEMORY_CACHE.set(key, entry);

  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(`${SESSION_PREFIX}${key}`, JSON.stringify(entry));
    } catch {
      // Ignore quota / private browsing errors cleanly
    }
  }
}

export function invalidateFastCache(prefix?: string): void {
  if (!prefix) {
    MEMORY_CACHE.clear();
  } else {
    for (const key of MEMORY_CACHE.keys()) {
      if (key.startsWith(prefix)) MEMORY_CACHE.delete(key);
    }
  }

  if (typeof window !== "undefined") {
    try {
      const toDelete: string[] = [];
      for (let i = 0; i < window.sessionStorage.length; i += 1) {
        const storageKey = window.sessionStorage.key(i);
        if (!storageKey || !storageKey.startsWith(SESSION_PREFIX)) continue;
        const clean = storageKey.slice(SESSION_PREFIX.length);
        if (!prefix || clean.startsWith(prefix)) {
          toDelete.push(storageKey);
        }
      }
      for (const k of toDelete) {
        window.sessionStorage.removeItem(k);
      }
    } catch {
      // Ignore storage access errors
    }
  }
}

export function clearFastCache(): void {
  invalidateFastCache();
}
