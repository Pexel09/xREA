import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listProjectFiles } from './files.js';

const TMP_ROOT = path.join(process.cwd(), '.tmp');

describe('listProjectFiles', () => {
  let root: string;

  beforeEach(async () => {
    await mkdir(TMP_ROOT, { recursive: true });
    root = await mkdtemp(path.join(TMP_ROOT, 'files-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('returns supported source files as sorted POSIX paths', async () => {
    await mkdir(path.join(root, 'src', 'features'), { recursive: true });
    await writeFile(path.join(root, 'src', 'z.ts'), 'export {};', 'utf8');
    await writeFile(path.join(root, 'src', 'features', 'a.tsx'), 'export {};', 'utf8');
    await writeFile(path.join(root, 'src', 'styles.css'), 'body {}', 'utf8');
    await writeFile(path.join(root, 'README.md'), '# x', 'utf8');

    expect(await listProjectFiles(root)).toEqual(['src/features/a.tsx', 'src/z.ts']);
  });

  it('skips generated, dependency, and cache directories', async () => {
    for (const directory of ['node_modules/pkg', 'dist', '.xrea', '.git', 'build', 'coverage']) {
      await mkdir(path.join(root, directory), { recursive: true });
      await writeFile(path.join(root, directory, 'hidden.ts'), 'export {};', 'utf8');
    }

    await writeFile(path.join(root, 'app.ts'), 'export {};', 'utf8');

    expect(await listProjectFiles(root)).toEqual(['app.ts']);
  });
});
