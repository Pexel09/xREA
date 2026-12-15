import { domainToASCII } from 'node:url';

/**
 * Normalises a hostname to lowercase ASCII without a port or trailing dot.
 * Returns null for anything that is not a plausible hostname.
 */
export function normalizeHostname(value: string): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  let trimmed = value.trim().toLowerCase();

  if (trimmed.length === 0 || trimmed.length > 254) {
    return null;
  }

  if (/[\s/\\@?#]/.test(trimmed)) {
    return null;
  }

  if (trimmed.endsWith('.')) {
    trimmed = trimmed.slice(0, -1);
  }

  if (trimmed.length === 0 || trimmed.includes('..')) {
    return null;
  }

  const ascii = domainToASCII(trimmed);

  if (!ascii || ascii.length === 0 || ascii.length > 253) {
    return null;
  }

  if (ascii.includes('*') || ascii.includes(':')) {
    return null;
  }

  const labels = ascii.split('.');

  if (labels.some((label) => label.length === 0 || label.length > 63)) {
    return null;
  }

  return ascii;
}

/**
 * Normalises an exact hostname or a single leftmost `*.` wildcard.
 */
export function normalizeDomainPattern(value: string): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim().toLowerCase();

  if (trimmed.startsWith('*.')) {
    const suffix = normalizeHostname(trimmed.slice(2));

    if (suffix === null || !suffix.includes('.')) {
      return null;
    }

    return `*.${suffix}`;
  }

  if (trimmed.includes('*')) {
    return null;
  }

  return normalizeHostname(trimmed);
}

/**
 * Matches a normalised hostname against exact hostnames and leftmost wildcard
 * patterns. A wildcard replaces exactly one leading label.
 */
export function matchesDomain(host: string, patterns: readonly string[]): boolean {
  const normalizedHost = normalizeHostname(host);

  if (normalizedHost === null) {
    return false;
  }

  for (const rawPattern of patterns) {
    const pattern = normalizeDomainPattern(rawPattern);

    if (pattern === null) {
      continue;
    }

    if (!pattern.startsWith('*.')) {
      if (normalizedHost === pattern) {
        return true;
      }

      continue;
    }

    const suffix = pattern.slice(2);

    if (!normalizedHost.endsWith(`.${suffix}`)) {
      continue;
    }

    const prefix = normalizedHost.slice(0, normalizedHost.length - suffix.length - 1);

    if (prefix.length > 0 && !prefix.includes('.')) {
      return true;
    }
  }

  return false;
}

/**
 * Resolves the request hostname, preferring Origin over Host as required by the
 * domain-lock contract. Body-supplied values are never used.
 */
export function requestHostname(
  origin: string | undefined,
  host: string | undefined,
): string | null {
  if (origin !== undefined) {
    try {
      const url = new URL(origin);

      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        return null;
      }

      if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
        return null;
      }

      return normalizeHostname(url.hostname);
    } catch {
      return null;
    }
  }

  if (host === undefined) {
    return null;
  }

  const trimmed = host.trim();

  if (trimmed.length === 0 || /[\s/\\@?#]/.test(trimmed)) {
    return null;
  }

  try {
    const url = new URL(`http://${trimmed}`);

    if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
      return null;
    }

    return normalizeHostname(url.hostname);
  } catch {
    return null;
  }
}
