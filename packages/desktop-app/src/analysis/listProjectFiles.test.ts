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

  it('respects the maxFiles cap deterministically', async () => {
    const root = makeTree();
    const files = await listProjectFiles(root, { maxFiles: 2 });

    expect(files).toEqual(['README.md', 'src/main.ts']);
  });
});
