import { describe, expect, it } from 'vitest';
import { globMatches } from './glob';

describe('globMatches', () => {
  it('lets **/ match zero or more directories', () => {
    const pattern = 'src/features/payment/**/*.ts';
    expect(globMatches('src/features/payment/pricing.ts', pattern)).toBe(true);
    expect(globMatches('src/features/payment/sub/pricing.ts', pattern)).toBe(
      true,
    );
    expect(globMatches('src/features/billing/pricing.ts', pattern)).toBe(false);
  });

  it('keeps * inside one path segment', () => {
    expect(globMatches('src/a.ts', 'src/*.ts')).toBe(true);
    expect(globMatches('src/deep/a.ts', 'src/*.ts')).toBe(false);
  });

  it('supports ? and a trailing **', () => {
    expect(globMatches('src/a1.ts', 'src/a?.ts')).toBe(true);
    expect(globMatches('src/any/deep/file.ts', 'src/**')).toBe(true);
  });

  it('is case-sensitive unless the caller opts in', () => {
    expect(globMatches('SRC/A.ts', 'src/*.ts')).toBe(false);
    expect(
      globMatches('SRC/A.ts', 'src/*.ts', { caseInsensitive: true }),
    ).toBe(true);
  });

  it('does not let a dot act as a regex wildcard', () => {
    expect(globMatches('src/axts', 'src/a.ts')).toBe(false);
  });

  it('finishes an adversarial pattern promptly (no regex backtracking)', () => {
    const started = Date.now();
    const result = globMatches('a'.repeat(40), `${'*a'.repeat(30)}b`);
    expect(result).toBe(false);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
