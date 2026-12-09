import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { coveredProjectFiles } from './coverage';

describe('coveredProjectFiles', () => {
  it('keeps module IDs when Vite root equals the project root', () => {
    const covered = coveredProjectFiles({
      projectRoot: 'C:/repo',
      buildRoot: 'C:/repo',
      modules: ['src/features/payment/pricing.ts'],
    });
    expect(covered.has('src/features/payment/pricing.ts')).toBe(true);
  });

  it('rebases IDs when Vite root is a subdirectory of the project', () => {
    const covered = coveredProjectFiles({
      projectRoot: 'C:/repo',
      buildRoot: 'C:/repo/app',
      modules: ['src/pricing.ts'],
    });
    expect(covered.has('app/src/pricing.ts')).toBe(true);
    // The raw ID belongs to Vite's root, not to the project tree.
    expect(covered.has('src/pricing.ts')).toBe(false);
  });

  it('normalizes a native absolute module ID', () => {
    const projectRoot = resolve('repo');
    const absolute = resolve(projectRoot, 'src', 'a.ts');
    const covered = coveredProjectFiles({
      projectRoot,
      modules: [absolute],
    });
    expect(covered.has('src/a.ts')).toBe(true);
  });

  it('normalizes Windows-style absolute IDs on Windows', () => {
    if (process.platform !== 'win32') return;
    const covered = coveredProjectFiles({
      projectRoot: 'C:/repo',
      modules: ['C:\\repo\\src\\a.ts'],
    });
    expect(covered.has('src/a.ts')).toBe(true);
  });

  it('treats a missing build root as the project root', () => {
    const covered = coveredProjectFiles({
      projectRoot: 'C:/repo',
      modules: ['src/a.ts'],
    });
    expect(covered.has('src/a.ts')).toBe(true);
  });
});
