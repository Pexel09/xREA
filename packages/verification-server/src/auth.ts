import { createHash, timingSafeEqual } from 'node:crypto';

export function bearerToken(header: string | undefined): string | null {
  if (header === undefined) {
    return null;
  }

  const match = /^Bearer ([^\s]+)$/i.exec(header.trim());

  return match?.[1] ?? null;
}

/**
 * Constant-time comparison over fixed-size digests so token length does not
 * influence comparison time.
 */
export function safeEqual(left: string, right: string): boolean {
  const leftDigest = createHash('sha256').update(left, 'utf8').digest();
  const rightDigest = createHash('sha256').update(right, 'utf8').digest();

  return timingSafeEqual(leftDigest, rightDigest);
}

export function isAdminAuthorized(header: string | undefined, expected: string): boolean {
  const token = bearerToken(header);

  return token !== null && safeEqual(token, expected);
}
