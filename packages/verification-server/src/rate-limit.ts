import { createHash, randomBytes } from 'node:crypto';

export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly retryAfterSeconds: number;
}

export interface RateLimiter {
  check(key: string): RateLimitDecision;
}

export interface RateLimitOptions {
  readonly windowMs: number;
  readonly maxRequests: number;
  readonly now?: () => number;
}

interface Bucket {
  start: number;
  count: number;
}

export function createRateLimiter(options: RateLimitOptions): RateLimiter {
  const now = options.now ?? (() => Date.now());
  const buckets = new Map<string, Bucket>();
  let checks = 0;

  return {
    check(key: string): RateLimitDecision {
      const at = now();
      let bucket = buckets.get(key);

      if (bucket === undefined || at - bucket.start >= options.windowMs) {
        bucket = { start: at, count: 0 };
        buckets.set(key, bucket);
      }

      if (bucket.count >= options.maxRequests) {
        return {
          allowed: false,
          retryAfterSeconds: Math.max(1, Math.ceil((bucket.start + options.windowMs - at) / 1000)),
        };
      }

      bucket.count += 1;

      if (++checks % 1024 === 0) {
        for (const [entryKey, entry] of buckets) {
          if (at - entry.start >= options.windowMs) {
            buckets.delete(entryKey);
          }
        }
      }

      return { allowed: true, retryAfterSeconds: 0 };
    },
  };
}

export interface HashedClientKeyOptions {
  /**
   * Whether forwarding headers from a trusted proxy may be consulted. Enable
   * only when a proxy in front of the server overwrites/appends them; when
   * disabled, client-supplied forwarding headers are ignored entirely.
   */
  readonly trustProxy?: boolean;
}

/**
 * Derives a non-reversible rate-limit key. The address stamped by the Node
 * adapter (`x-xrea-remote-address`) is the default source. Forwarding headers
 * are consulted only with `trustProxy` enabled, using the rightmost
 * hop in `X-Forwarded-For` (the entry appended by the trusted proxy).
 * Authorization material is never part of the key: routes reach the limiter
 * before authentication, and varying invalid credentials must not mint fresh
 * allowances. When no address is available at all, a per-call random source
 * keeps unrelated clients out of one shared empty-address bucket.
 */
export function hashedClientKey(
  headers: Headers,
  salt: string,
  options: HashedClientKeyOptions = {},
): string {
  const adapterAddress = headers.get('x-xrea-remote-address')?.trim() ?? '';
  let source: string;

  if (options.trustProxy === true) {
    const hops = (headers.get('x-forwarded-for') ?? '')
      .split(',')
      .map((hop) => hop.trim())
      .filter((hop) => hop.length > 0);
    const forwarded = hops[hops.length - 1] ?? headers.get('x-real-ip')?.trim() ?? '';

    source = forwarded.length > 0 ? `ip:${forwarded}` : '';
  } else {
    source = '';
  }

  if (source.length === 0 && adapterAddress.length > 0) {
    source = `ip:${adapterAddress}`;
  }

  if (source.length === 0) {
    source = `unknown:${randomBytes(16).toString('hex')}`;
  }

  return createHash('sha256').update(salt).update('\0').update(source).digest('hex');
}
