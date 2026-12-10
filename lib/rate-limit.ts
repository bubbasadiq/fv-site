import "server-only";

type Rule = { window: number; max: number };
type Bucket = { windowStart: number; count: number };

/**
 * Fixed-window rate limiting kept in process memory.
 *
 * Better Auth's built-in store only resets a counter after a full quiet
 * window, so steady traffic from one office IP never resets and everyone is
 * locked out. Here each window starts on the first request and ends after
 * `window` seconds regardless of later traffic.
 *
 * Memory storage assumes one app process. Run a single instance, or move this
 * to the database before scaling out.
 */
const buckets = new Map<string, Bucket>();
let lastPrune = 0;

function prune(now: number) {
  if (now - lastPrune < 60_000) return;
  lastPrune = now;
  for (const [key, bucket] of buckets) {
    if (now - bucket.windowStart > 3_600_000) buckets.delete(key);
  }
}

export const fixedWindowStorage = {
  async consume(key: string, rule: Rule) {
    const now = Date.now();
    prune(now);
    const windowMs = rule.window * 1000;
    const bucket = buckets.get(key);
    if (!bucket || now - bucket.windowStart >= windowMs) {
      buckets.set(key, { windowStart: now, count: 1 });
      return { allowed: true, retryAfter: null };
    }
    if (bucket.count >= rule.max) {
      return { allowed: false, retryAfter: Math.max(1, Math.ceil((bucket.windowStart + windowMs - now) / 1000)) };
    }
    bucket.count += 1;
    return { allowed: true, retryAfter: null };
  },
};

export function limitFromEnv(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}
