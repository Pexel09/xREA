import { describe, expect, it } from 'vitest';
import type { ShieldConfig, ShieldTarget } from '@xrea/config-schema';
import { createTargetMatchers, matchModule } from './matcher.js';

function target(name: string, files: string[]): ShieldTarget {
  return {
    name,
    files,
    preset: 'balanced',
  };
}

function config(targets: ShieldTarget[]): ShieldConfig {
  return {
    schemaVersion: 1,
    targets,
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

describe('createTargetMatchers', () => {
  it('matches only the configured subtree', () => {
    const matchers = createTargetMatchers(
      config([target('licensing', ['src/features/licensing/**/*.ts'])]),
    );

    expect(matchers).toHaveLength(1);
    expect(matchers[0]?.matches('src/features/licensing/a.ts')).toBe(true);
    expect(matchers[0]?.matches('src/features/licensing/nested/b.ts')).toBe(true);
    expect(matchers[0]?.matches('src/features/billing/a.ts')).toBe(false);
    expect(matchers[0]?.matches('src/features/licensing/a.js')).toBe(false);
  });

  it('matches an exact file allowlist entry', () => {
    const matchers = createTargetMatchers(
      config([target('licensing', ['src/features/licensing/crypto.ts'])]),
    );

    expect(matchers[0]?.matches('src/features/licensing/crypto.ts')).toBe(true);
    expect(matchers[0]?.matches('src/features/licensing/other.ts')).toBe(false);
  });
});

describe('matchModule', () => {
  it('returns no match when no target matches', () => {
    const matchers = createTargetMatchers(
      config([target('licensing', ['src/features/licensing/**/*.ts'])]),
    );

    expect(matchModule('src/app.ts', matchers)).toEqual({ match: null, overlaps: [] });
  });

  it('selects the first matching target and reports overlaps', () => {
    const matchers = createTargetMatchers(
      config([
        target('features', ['src/features/**/*.ts']),
        target('licensing', ['src/features/licensing/**/*.ts']),
      ]),
    );

    const outcome = matchModule('src/features/licensing/a.ts', matchers);

    expect(outcome.match).toMatchObject({
      targetIndex: 0,
      moduleId: 'src/features/licensing/a.ts',
      target: { name: 'features' },
    });
    expect(outcome.overlaps).toEqual(['licensing']);
  });

  it('does not report overlaps for a single matching target', () => {
    const matchers = createTargetMatchers(
      config([target('licensing', ['src/features/licensing/**/*.ts'])]),
    );

    const outcome = matchModule('src/features/licensing/a.ts', matchers);

    expect(outcome.match?.target.name).toBe('licensing');
    expect(outcome.overlaps).toEqual([]);
  });
});
