import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isWithinRoot, normalizeModuleId, toPosixPath } from './paths.js';

const ROOT = path.resolve('C:/project');

describe('toPosixPath', () => {
  it('converts backslashes to forward slashes', () => {
    expect(toPosixPath('src\\features\\licensing\\a.ts')).toBe('src/features/licensing/a.ts');
  });

  it('leaves forward-slash paths unchanged', () => {
    expect(toPosixPath('src/features/licensing/a.ts')).toBe('src/features/licensing/a.ts');
  });
});

describe('isWithinRoot', () => {
  it('accepts a child path and the root itself', () => {
    expect(isWithinRoot(ROOT, path.join(ROOT, 'src/app.ts'))).toBe(true);
    expect(isWithinRoot(ROOT, ROOT)).toBe(true);
  });

  it('accepts descendants whose names merely start with two dots', () => {
    expect(isWithinRoot(ROOT, path.join(ROOT, '..foo', 'app.ts'))).toBe(true);
    expect(normalizeModuleId(path.join(ROOT, '..foo', 'app.ts'), ROOT)).toBe(
      toPosixPath(path.join('..foo', 'app.ts')),
    );
  });

  it('rejects siblings and parent traversal', () => {
    expect(isWithinRoot(ROOT, path.resolve('C:/other/app.ts'))).toBe(false);
    expect(isWithinRoot(ROOT, path.join(ROOT, '..', 'app.ts'))).toBe(false);
  });
});

describe('normalizeModuleId', () => {
  it('returns a project-relative POSIX path for an absolute module inside the root', () => {
    expect(normalizeModuleId(path.join(ROOT, 'src', 'features', 'licensing', 'a.ts'), ROOT)).toBe(
      'src/features/licensing/a.ts',
    );
  });

  it('strips Vite query strings and hash fragments', () => {
    expect(
      normalizeModuleId(path.join(ROOT, 'src', 'features', 'licensing', 'a.ts') + '?used', ROOT),
    ).toBe('src/features/licensing/a.ts');
    expect(
      normalizeModuleId(path.join(ROOT, 'src', 'features', 'licensing', 'a.ts') + '#frag', ROOT),
    ).toBe('src/features/licensing/a.ts');
  });

  it('accepts relative IDs and resolves them against the root', () => {
    expect(normalizeModuleId('src/features/licensing/a.ts', ROOT)).toBe(
      'src/features/licensing/a.ts',
    );
  });

  it('normalises Vite /@fs/ IDs', () => {
    const fsId = `/@fs/${toPosixPath(path.join(ROOT, 'src', 'features', 'licensing', 'a.ts'))}`;

    expect(normalizeModuleId(fsId, ROOT)).toBe('src/features/licensing/a.ts');
  });

  it('rejects virtual modules and escaped roots', () => {
    expect(normalizeModuleId('\0virtual:module', ROOT)).toBeNull();
    expect(normalizeModuleId(path.resolve('C:/outside/app.ts'), ROOT)).toBeNull();
    expect(normalizeModuleId(path.join(ROOT, '..', 'app.ts'), ROOT)).toBeNull();
  });

  it('rejects excluded segments anywhere in the path', () => {
    for (const segment of ['node_modules', '.git', '.xrea', 'dist']) {
      expect(normalizeModuleId(path.join(ROOT, 'src', segment, 'app.ts'), ROOT)).toBeNull();
    }
  });

  it('rejects empty IDs', () => {
    expect(normalizeModuleId('', ROOT)).toBeNull();
    expect(normalizeModuleId('?used', ROOT)).toBeNull();
  });
});
