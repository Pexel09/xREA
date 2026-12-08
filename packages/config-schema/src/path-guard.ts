const GLOB_SYNTAX = /[*?[\]{}]/;
const FORBIDDEN_SEGMENTS = new Set(['node_modules', '.git', '.xrea', 'dist']);

function isGlobSegment(segment: string): boolean {
  return GLOB_SYNTAX.test(segment);
}

/**
 * Returns a human-readable reason when an allowlist pattern is unsafe, or null
 * when it is acceptable. This is deliberately stricter than a general glob
 * matcher: the contract only permits explicit project subtrees.
 */
export function validateAllowlistPattern(pattern: string): string | null {
  if (pattern.length === 0) {
    return 'allowlist pattern must not be empty';
  }

  if (pattern.trim() !== pattern) {
    return 'allowlist pattern must not have leading or trailing whitespace';
  }

  if (pattern.includes('\0')) {
    return 'allowlist pattern must not contain NUL bytes';
  }

  if (pattern.startsWith('!')) {
    return 'negated allowlist patterns are not supported';
  }

  if (pattern.includes('\\')) {
    return 'allowlist patterns must use forward slashes';
  }

  if (pattern.startsWith('/') || /^[A-Za-z]:/.test(pattern)) {
    return 'allowlist patterns must be project-relative';
  }

  if (pattern === '.' || pattern.startsWith('./')) {
    return 'allowlist patterns must not start with ./';
  }

  const segments = pattern.split('/');

  if (segments.some((segment) => segment === '')) {
    return 'allowlist patterns must not contain empty path segments';
  }

  if (segments.some((segment) => segment === '..')) {
    return 'allowlist patterns must not contain .. segments';
  }

  const forbidden = segments.find((segment) => FORBIDDEN_SEGMENTS.has(segment));
  if (forbidden !== undefined) {
    return `allowlist patterns must not include ${forbidden}`;
  }

  const firstGlobIndex = segments.findIndex(isGlobSegment);
  const literalPrefix =
    firstGlobIndex === -1 ? segments : segments.slice(0, firstGlobIndex);

  if (literalPrefix.length < 2) {
    return 'allowlist pattern must target a specific subtree (at least two literal path segments before the first wildcard)';
  }

  return null;
}
