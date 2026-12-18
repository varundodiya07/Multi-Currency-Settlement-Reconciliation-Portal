interface BucketEntry {
  count: number;
  resetAt: number;
}

const globalForRateLimit = globalThis as unknown as {
  __settlementRateLimits?: Map<string, BucketEntry>;
};

function getStore(): Map<string, BucketEntry> {
  if (!globalForRateLimit.__settlementRateLimits) {
    globalForRateLimit.__settlementRateLimits = new Map<string, BucketEntry>();
  }
  return globalForRateLimit.__settlementRateLimits;
}

export function getClientIp(req: Request): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }
  return req.headers.get("x-real-ip")?.trim() || "local";
}

export function checkRateLimit(
  bucketKey: string,
  maxAttempts = 20,
  windowMs = 10 * 60 * 1000
): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
  const store = getStore();
  const now = Date.now();
  const cur = store.get(bucketKey);

  if (!cur || now >= cur.resetAt) {
    store.set(bucketKey, { count: 1, resetAt: now + windowMs });
    return {
      allowed: true,
      remaining: Math.max(0, maxAttempts - 1),
      retryAfterSeconds: Math.ceil(windowMs / 1000),
    };
  }

  if (cur.count >= maxAttempts) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((cur.resetAt - now) / 1000)),
    };
  }

  cur.count += 1;
  store.set(bucketKey, cur);
  return {
    allowed: true,
    remaining: Math.max(0, maxAttempts - cur.count),
    retryAfterSeconds: Math.max(1, Math.ceil((cur.resetAt - now) / 1000)),
  };
}

export function resetRateLimit(bucketKey: string): void {
  getStore().delete(bucketKey);
}
