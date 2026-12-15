import { describe, expect, it } from 'vitest';
import { mergeProposedTargets, proposeTargets } from './configTargets';
import type { ShieldTarget } from '@xrea/config-schema';

describe('proposeTargets', () => {
  it('groups feature-directory findings into one directory target', () => {
    const targets = proposeTargets([
      { file: 'src/features/billing/pricing.ts' },
      { file: 'src/features/billing/checkout.ts' },
      { file: 'src/features/auth/session.ts' },
    ]);

    expect(targets).toHaveLength(2);
    const billing = targets.find((target) => target.name === 'features-billing');
    expect(billing).toMatchObject({ preset: 'balanced' });
    expect(billing?.files).toContain('src/features/billing/**/*.ts');
    expect(targets.some((target) => target.name === 'features-auth')).toBe(true);
  });

  it('uses a literal file pattern for top-level src files', () => {
    const targets = proposeTargets([{ file: 'src/config.ts' }]);

    expect(targets).toHaveLength(1);
    expect(targets[0]?.files).toEqual(['src/config.ts']);
    expect(targets[0]?.name).toBe('config');
  });

  it('dedupes repeated files', () => {
    const targets = proposeTargets([
      { file: 'src/config.ts' },
      { file: 'src/config.ts' },
    ]);

    expect(targets).toHaveLength(1);
  });
});

describe('mergeProposedTargets', () => {
  const existing: ShieldTarget[] = [
    { name: 'licensing', files: ['src/features/licensing/**/*.ts'], preset: 'balanced' },
  ];

  it('adds new targets and reports them', () => {
    const proposed = proposeTargets([{ file: 'src/features/billing/pricing.ts' }]);
    const merged = mergeProposedTargets(existing, proposed);

    expect(merged.targets.map((t) => t.name)).toEqual(['licensing', 'features-billing']);
    expect(merged.added.map((t) => t.name)).toEqual(['features-billing']);
    expect(merged.modified).toEqual([]);
  });

  it('merges files into an existing target of the same name', () => {
    const proposed: ShieldTarget[] = [
      { name: 'licensing', files: ['src/features/licensing/extra.ts'], preset: 'aggressive' },
    ];
    const merged = mergeProposedTargets(existing, proposed);

    expect(merged.targets).toHaveLength(1);
    expect(merged.targets[0]?.files).toContain('src/features/licensing/extra.ts');
    expect(merged.modified.map((t) => t.name)).toEqual(['licensing']);
    expect(merged.added).toEqual([]);
  });

  it('skips patterns already covered by another target', () => {
    const proposed: ShieldTarget[] = [
      {
        name: 'billing',
        files: ['src/features/licensing/**/*.ts', 'src/features/billing/**/*.ts'],
        preset: 'balanced',
      },
    ];
    const merged = mergeProposedTargets(existing, proposed);

    expect(merged.added).toHaveLength(1);
    expect(merged.added[0]?.files).toEqual(['src/features/billing/**/*.ts']);
  });
});
