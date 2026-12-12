export const WRITE_RATE_LIMIT_MAX = 10;
export const WRITE_RATE_LIMIT_WINDOW_MS = 60_000;
export const DEFAULT_RATE_LIMIT_MAX_ENTRIES = 10_000;

export interface RateLimitVerdict {
  allowed: boolean;
  retryAfterSeconds: number;
}

export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly maxEntries: number;

  constructor(maxRequests: number, windowMs: number, maxEntries = DEFAULT_RATE_LIMIT_MAX_ENTRIES) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.maxEntries = Number.isFinite(maxEntries)
      ? Math.max(1, Math.floor(maxEntries))
      : DEFAULT_RATE_LIMIT_MAX_ENTRIES;
  }

  get size(): number {
    return this.hits.size;
  }

  prune(now = Date.now()): number {
    const cutoff = now - this.windowMs;
    let removed = 0;
    for (const [key, timestamps] of this.hits) {
      const latest = timestamps[timestamps.length - 1];
      if (latest === undefined || latest <= cutoff) {
        this.hits.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  check(key: string, now = Date.now()): RateLimitVerdict {
    const cutoff = now - this.windowMs;
    const existing = this.hits.get(key);

    if (existing === undefined && this.hits.size >= this.maxEntries) {
      this.prune(now);
      while (this.hits.size >= this.maxEntries) {
        const oldestKey = this.hits.keys().next().value;
        if (oldestKey === undefined) {
          break;
        }
        this.hits.delete(oldestKey);
      }
    }

    const previous = (existing ?? []).filter((timestamp) => timestamp > cutoff);

    if (previous.length >= this.maxRequests) {
      const oldest = previous[0];
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      this.hits.delete(key);
      this.hits.set(key, previous);
      return { allowed: false, retryAfterSeconds };
    }

    previous.push(now);
    this.hits.delete(key);
    this.hits.set(key, previous);
    return { allowed: true, retryAfterSeconds: 0 };
  }

  reset(key?: string): void {
    if (key === undefined) {
      this.hits.clear();
      return;
    }
    this.hits.delete(key);
  }
}
