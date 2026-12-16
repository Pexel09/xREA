import { describe, expect, it } from 'vitest';
import type { ShieldConfig } from '@xrea/config-schema';
import { compileRuntimePolicy } from './runtime-policy.js';

function config(): ShieldConfig {
  return {
    schemaVersion: 1,
    targets: [{ name: 'licensing', files: ['src/features/licensing/**/*.ts'], preset: 'balanced' }],
    runtime: {
      enabled: true,
      injection: 'external',
      probes: {
        devtools: true,
        timing: false,
        integrity: true,
        automation: true,
        decoys: 5,
      },
      response: {
        mode: 'deferred',
        delay: { minMs: 4000, maxMs: 60_000 },
        cooldownMs: 120_000,
        actions: [
          { type: 'noop', atScore: 0, probability: 1 },
          { type: 'reload', atScore: 40, probability: 0.5, maxPerSession: 2 },
          {
            type: 'overlay',
            atScore: 70,
            probability: 0.25,
            maxPerSession: 1,
            title: 'Notice',
            message: 'Contact support.',
          },
          {
            type: 'redirect',
            atScore: 90,
            probability: 1,
            maxPerSession: 1,
            url: 'https://example.com/support',
          },
        ],
      },
    },
  };
}

describe('compileRuntimePolicy', () => {
  it('maps probes, delay, cooldown, and build metadata to opaque keys', () => {
    const policy = compileRuntimePolicy({
      config: config(),
      buildId: '0123456789abcdef',
      integrity: [{ u: '/assets/app.js', h: 'a'.repeat(64) }],
    });

    expect(policy).toEqual({
      v: 1,
      b: '0123456789abcdef',
      p: [1, 0, 1, 1, 5],
      d: [4000, 60_000],
      c: 120_000,
      a: [
        { k: 0, s: 0, p: 1, c: 1 },
        { k: 1, s: 40, p: 0.5, c: 2 },
        { k: 2, s: 70, p: 0.25, c: 1, m: 'Contact support.', t: 'Notice' },
        { k: 3, s: 90, p: 1, c: 1, u: 'https://example.com/support' },
      ],
      i: [{ u: '/assets/app.js', h: 'a'.repeat(64) }],
    });
  });

  it('is deterministic and does not mutate the config', () => {
    const input = config();
    const snapshot = JSON.stringify(input);

    const first = compileRuntimePolicy({ config: input, buildId: 'build' });
    const second = compileRuntimePolicy({ config: input, buildId: 'build' });

    expect(first).toEqual(second);
    expect(JSON.stringify(input)).toBe(snapshot);
  });

  it('defaults integrity entries to an empty list', () => {
    expect(compileRuntimePolicy({ config: config(), buildId: 'build' }).i).toEqual([]);
  });

  it('uses only opaque keys in the compiled policy', () => {
    const policy = compileRuntimePolicy({ config: config(), buildId: 'build' });
    const keys = Object.keys(policy);

    expect(keys.sort()).toEqual(['a', 'b', 'c', 'd', 'i', 'p', 'v']);

    for (const action of policy.a) {
      for (const key of Object.keys(action)) {
        expect(key).toMatch(/^[a-z]$/);
      }
    }
  });

  it('compiles enabled verification settings into an opaque block', () => {
    const input = config();
    input.verification = {
      enabled: true,
      endpoint: 'https://verify.example.com/',
      jwksUrl: 'https://verify.example.com/.well-known/jwks.json',
      report: {
        enabled: true,
        minScore: 40,
        sampleRate: 0.5,
        batchSize: 10,
        intervalMs: 60_000,
      },
      license: {
        enabled: true,
        tokenSource: 'meta',
        tokenName: 'xrea-license',
        domainLock: true,
      },
    };

    const policy = compileRuntimePolicy({ config: input, buildId: 'build' });

    expect(policy.f).toEqual({
      e: 'https://verify.example.com',
      r: [40, 0.5, 10, 60_000],
      l: [1, 'xrea-license'],
    });

    for (const key of Object.keys(policy.f ?? {})) {
      expect(key).toMatch(/^[a-z]$/);
    }
  });

  it('omits disabled verification subsections', () => {
    const input = config();
    input.verification = {
      enabled: true,
      endpoint: 'https://verify.example.com',
      report: {
        enabled: false,
        minScore: 30,
        sampleRate: 1,
        batchSize: 20,
        intervalMs: 30_000,
      },
      license: {
        enabled: true,
        tokenSource: 'cookie',
        tokenName: 'xrea_session',
        domainLock: true,
      },
    };

    const policy = compileRuntimePolicy({ config: input, buildId: 'build' });

    expect(policy.f).toEqual({
      e: 'https://verify.example.com',
      l: [2, 'xrea_session'],
    });
    expect(policy.f?.r).toBeUndefined();
  });

  it('does not compile disabled verification', () => {
    const input = config();
    input.verification = { enabled: false };

    expect(compileRuntimePolicy({ config: input, buildId: 'build' }).f).toBeUndefined();
  });
});
