import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { listProjectFiles } from './listProjectFiles.js';

function makeTree(): string {
  const root = mkdtempSync(join(tmpdir(), 'xrea-list-test-'));
  mkdirSync(join(root, 'src', 'nested'), { recursive: true });
  mkdirSync(join(root, 'node_modules', 'pkg'), { recursive: true });
  mkdirSync(join(root, '.git'), { recursive: true });
  mkdirSync(join(root, 'dist'), { recursive: true });
  writeFileSync(join(root, 'src', 'main.ts'), 'export const a = 1;\n');
  writeFileSync(join(root, 'src', 'nested', 'b.tsx'), 'export const b = 2;\n');
  writeFileSync(join(root, 'README.md'), '# sample\n');
  writeFileSync(join(root, 'logo.png'), 'not really a png');
  writeFileSync(join(root, 'node_modules', 'pkg', 'index.js'), 'module.exports = {};\n');
  writeFileSync(join(root, '.git', 'config'), '[core]\n');
  writeFileSync(join(root, 'dist', 'bundle.js'), 'bundled();\n');
  return root;
}

describe('listProjectFiles', () => {
  it('returns sorted POSIX-relative paths and skips generated trees', async () => {
    const root = makeTree();
    const files = await listProjectFiles(root);

    expect(files).toEqual(['README.md', 'src/main.ts', 'src/nested/b.tsx']);
  });

  it('respects the maxFiles cap deterministically and reports truncation', async () => {
    const root = makeTree();
    const truncated: number[] = [];
    const files = await listProjectFiles(root, {
      maxFiles: 2,
      onTruncated: (max) => truncated.push(max),
    });

    expect(files).toEqual(['README.md', 'src/main.ts']);
    expect(truncated).toEqual([2]);
  });

  it('does not report truncation when every file fits', async () => {
    const root = makeTree();
    const truncated: number[] = [];
    await listProjectFiles(root, { onTruncated: (max) => truncated.push(max) });

    expect(truncated).toEqual([]);
  });

  it('does not report truncation for excluded entries after the cap', async () => {
    const root = mkdtempSync(join(tmpdir(), 'xrea-list-excluded-'));
    mkdirSync(join(root, 'node_modules'));
    writeFileSync(join(root, 'aaa.ts'), 'a();\n');
    writeFileSync(join(root, 'bbb.ts'), 'b();\n');
    writeFileSync(join(root, 'ccc.ts'), 'c();\n');
    writeFileSync(join(root, 'node_modules', 'dep.js'), 'dep();\n');

    const truncated: number[] = [];
    const files = await listProjectFiles(root, {
      maxFiles: 3,
      onTruncated: (max) => truncated.push(max),
    });

    expect(files).toEqual(['aaa.ts', 'bbb.ts', 'ccc.ts']);
    expect(truncated).toEqual([]);
  });
});
