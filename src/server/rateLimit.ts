export const WRITE_RATE_LIMIT_MAX = 10;
export const WRITE_RATE_LIMIT_WINDOW_MS = 60_000;

export interface RateLimitVerdict {
  allowed: boolean;
  retryAfterSeconds: number;
}

export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly maxRequests: number;
  private readonly windowMs: number;

  constructor(maxRequests: number, windowMs: number) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  check(key: string, now = Date.now()): RateLimitVerdict {
    const cutoff = now - this.windowMs;
    const previous = (this.hits.get(key) ?? []).filter((timestamp) => timestamp > cutoff);

    if (previous.length >= this.maxRequests) {
      const oldest = previous[0];
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      this.hits.set(key, previous);
      return { allowed: false, retryAfterSeconds };
    }

    previous.push(now);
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
