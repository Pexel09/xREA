import { describe, expect, it } from 'vitest';
import { ShieldConfigError, parseShieldConfig } from './index.js';

type Base = Record<string, unknown>;

function config(overrides: Base = {}): Base {
  return {
    schemaVersion: 1,
    targets: [
      {
        name: 'licensing',
        files: ['src/features/licensing/**/*.ts'],
      },
    ],
    runtime: {
      enabled: true,
      response: {
        mode: 'deferred',
        delay: { minMs: 3000, maxMs: 45_000 },
        actions: [{ type: 'noop', atScore: 0 }],
      },
    },
    ...overrides,
  };
}

function expectRejected(value: unknown): ShieldConfigError {
  try {
    parseShieldConfig(value);
  } catch (error) {
    expect(error).toBeInstanceOf(ShieldConfigError);
    return error as ShieldConfigError;
  }

  throw new Error('Expected configuration to be rejected');
}

function credentialUrl(username: string, password: string): string {
  const url = new URL('https://example.com');
  url.username = username;
  url.password = password;
  return url.toString();
}

describe('defaults and boundary values', () => {
  it('fills missing probe fields when a partial probe object is provided', () => {
    const parsed = parseShieldConfig(
      config({
        runtime: {
          enabled: true,
          probes: { automation: true },
          response: {
            mode: 'deferred',
            delay: { minMs: 500, maxMs: 600_000 },
            actions: [{ type: 'noop', atScore: 0 }],
          },
        },
      }),
    );

    expect(parsed.runtime.probes).toEqual({
      devtools: true,
      timing: true,
      integrity: true,
      automation: true,
      decoys: 3,
    });
  });

  it('accepts the documented boundary values', () => {
    const parsed = parseShieldConfig(
      config({
        targets: [
          {
            name: 'a'.repeat(64),
            files: ['src/features/licensing/**/*.ts'],
            preset: 'light',
          },
        ],
        runtime: {
          enabled: true,
          injection: 'inline',
          probes: { decoys: 32 },
          response: {
            mode: 'deferred',
            delay: { minMs: 500, maxMs: 600_000 },
            cooldownMs: 2_592_000_000,
            actions: [
              {
                type: 'reload',
                atScore: 100,
                probability: 1,
                maxPerSession: 100,
              },
            ],
          },
        },
        build: { seed: 4_294_967_295, failOnUnmatchedTarget: false },
      }),
    );

    expect(parsed.runtime.probes.decoys).toBe(32);
    expect(parsed.build?.seed).toBe(4_294_967_295);
  });

  it('rejects malformed allowlist forms not covered by the main suite', () => {
    for (const pattern of [
      '',
      ' src/features/licensing/**/*.ts',
      'C:/src/features/licensing/**/*.ts',
      './src/features/licensing/**/*.ts',
      'src/features/licensing/',
      'src/dist/app.ts',
    ]) {
      expectRejected({
        ...config(),
        targets: [{ name: 'licensing', files: [pattern] }],
      });
    }
  });

  it('reports the root path for top-level failures', () => {
    const error = expectRejected('not-a-config');

    expect(error.issues.some((issue) => issue.path === '<root>')).toBe(true);
  });
});

describe('URL and verification edge cases', () => {
  it('accepts loopback IPv4 for a local verification endpoint', () => {
    expect(() =>
      parseShieldConfig(
        config({
          verification: {
            enabled: true,
            endpoint: 'http://127.0.0.1:8787',
          },
        }),
      ),
    ).not.toThrow();
  });

  it('defaults a present report block to disabled', () => {
    const parsed = parseShieldConfig(
      config({
        verification: {
          enabled: true,
          endpoint: 'https://verify.example.com',
          report: {},
        },
      }),
    );

    expect(parsed.verification?.report).toEqual({
      enabled: false,
      minScore: 30,
      sampleRate: 1,
      batchSize: 20,
      intervalMs: 30_000,
    });
  });

  it('rejects query strings and fragments on verification endpoints', () => {
    for (const endpoint of [
      'https://verify.example.com?token=secret',
      'https://verify.example.com#fragment',
    ]) {
      expectRejected(
        config({
          verification: { enabled: true, endpoint },
        }),
      );
    }
  });

  it('rejects tokenName without a token source and a missing tokenName', () => {
    expectRejected(
      config({
        verification: {
          enabled: true,
          endpoint: 'https://verify.example.com',
          license: { tokenSource: 'none', tokenName: 'xrea-license' },
        },
      }),
    );
    expectRejected(
      config({
        verification: {
          enabled: true,
          endpoint: 'https://verify.example.com',
          license: { enabled: true, tokenSource: 'cookie' },
        },
      }),
    );
  });

  it('rejects redirect credentials without echoing them', () => {
    const secret = 'redirect-secret';
    const error = expectRejected(
      config({
        runtime: {
          enabled: true,
          response: {
            mode: 'deferred',
            delay: { minMs: 3000, maxMs: 4000 },
            actions: [
              {
                type: 'redirect',
                atScore: 50,
                url: credentialUrl('user', secret),
              },
            ],
          },
        },
      }),
    );

    expect(JSON.stringify(error.issues)).not.toContain(secret);
  });
});
