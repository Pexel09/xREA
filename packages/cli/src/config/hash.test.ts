import { describe, expect, it } from 'vitest';
import type { ShieldConfig } from '@xrea/config-schema';
import { buildIdFrom, hashConfig, hashText, stableStringify } from './hash.js';

function config(): ShieldConfig {
  return {
    schemaVersion: 1,
    targets: [
      {
        name: 'licensing',
        files: ['src/features/licensing/**/*.ts'],
        preset: 'balanced',
      },
    ],
    runtime: {
      enabled: true,
      injection: 'external',
      probes: {
        devtools: true,
        timing: true,
        integrity: true,
        automation: false,
        decoys: 3,
      },
      response: {
        mode: 'deferred',
        delay: { minMs: 3000, maxMs: 45_000 },
        cooldownMs: 21_600_000,
        actions: [{ type: 'noop', atScore: 0, probability: 1 }],
      },
    },
  };
}

describe('stableStringify', () => {
  it('sorts object keys recursively', () => {
    expect(stableStringify({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}');
  });

  it('preserves array order', () => {
    expect(stableStringify({ a: [3, 1, 2] })).toBe('{"a":[3,1,2]}');
  });

  it('omits undefined object properties and preserves JSON array behaviour', () => {
    expect(stableStringify({ a: undefined, b: [undefined, 1] })).toBe('{"b":[null,1]}');
  });
});

describe('hashConfig', () => {
  it('returns the same hash regardless of input key order', () => {
    const first = config();
    const second = {
      runtime: first.runtime,
      targets: first.targets,
      schemaVersion: first.schemaVersion,
    } as ShieldConfig;

    expect(hashConfig(first)).toBe(hashConfig(second));
  });

  it('returns a 64-character SHA-256 hex digest', () => {
    expect(hashConfig(config())).toMatch(/^[0-9a-f]{64}$/);
  });

  it('changes when the config changes', () => {
    const changed = config();
    const target = changed.targets[0]!;
    changed.targets[0] = { ...target, preset: 'aggressive' };

    expect(hashConfig(changed)).not.toBe(hashConfig(config()));
  });
});

describe('hashText', () => {
  it('hashes text deterministically', () => {
    expect(hashText('xrea')).toBe(hashText('xrea'));
    expect(hashText('xrea')).toMatch(/^[0-9a-f]{64}$/);
    expect(hashText('xrea')).not.toBe(hashText('xREA'));
  });
});

describe('buildIdFrom', () => {
  it('returns a stable 16-character build ID', () => {
    const configHash = hashConfig(config());
    const buildId = buildIdFrom(configHash, 42, '0.0.0');

    expect(buildId).toMatch(/^[0-9a-f]{16}$/);
    expect(buildIdFrom(configHash, 42, '0.0.0')).toBe(buildId);
  });

  it('changes with the config hash, seed, or tool version', () => {
    const configHash = hashConfig(config());
    const buildId = buildIdFrom(configHash, 42, '0.0.0');

    expect(buildIdFrom(hashText('other'), 42, '0.0.0')).not.toBe(buildId);
    expect(buildIdFrom(configHash, 43, '0.0.0')).not.toBe(buildId);
    expect(buildIdFrom(configHash, 42, '0.0.1')).not.toBe(buildId);
  });
});
