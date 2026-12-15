import { describe, expect, it } from 'vitest';
import { deriveModuleSeed, resolveMasterSeed, seedFingerprint } from './seed.js';

const MAX_UINT32 = 4_294_967_295;

describe('resolveMasterSeed', () => {
  it('returns a numeric seed unchanged', () => {
    expect(resolveMasterSeed(0)).toBe(0);
    expect(resolveMasterSeed(123456789)).toBe(123456789);
    expect(resolveMasterSeed(MAX_UINT32)).toBe(MAX_UINT32);
  });

  it('generates a 32-bit unsigned integer for random seeds', () => {
    for (let index = 0; index < 20; index += 1) {
      const seed = resolveMasterSeed('random');

      expect(Number.isInteger(seed)).toBe(true);
      expect(seed).toBeGreaterThanOrEqual(0);
      expect(seed).toBeLessThanOrEqual(MAX_UINT32);
    }
  });
});

describe('deriveModuleSeed', () => {
  it('is deterministic for the same inputs', () => {
    const first = deriveModuleSeed(42, 'licensing', 'src/features/licensing/a.ts');
    const second = deriveModuleSeed(42, 'licensing', 'src/features/licensing/a.ts');

    expect(first).toBe(second);
  });

  it('changes with the master seed, target, or module ID', () => {
    const base = deriveModuleSeed(42, 'licensing', 'src/features/licensing/a.ts');

    expect(deriveModuleSeed(43, 'licensing', 'src/features/licensing/a.ts')).not.toBe(base);
    expect(deriveModuleSeed(42, 'billing', 'src/features/licensing/a.ts')).not.toBe(base);
    expect(deriveModuleSeed(42, 'licensing', 'src/features/licensing/b.ts')).not.toBe(base);
  });

  it('always returns a 32-bit unsigned integer', () => {
    const seed = deriveModuleSeed(MAX_UINT32, 'target', 'src/a/b.ts');

    expect(Number.isInteger(seed)).toBe(true);
    expect(seed).toBeGreaterThanOrEqual(0);
    expect(seed).toBeLessThanOrEqual(MAX_UINT32);
  });
});

describe('seedFingerprint', () => {
  it('returns a stable 16-character fingerprint', () => {
    const fingerprint = seedFingerprint(42);

    expect(fingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(seedFingerprint(42)).toBe(fingerprint);
    expect(seedFingerprint(43)).not.toBe(fingerprint);
  });
});
