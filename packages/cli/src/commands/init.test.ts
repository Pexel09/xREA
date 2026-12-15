import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadShieldConfig } from '../config/load.js';
import { CliError } from '../errors.js';
import { runInit } from './init.js';

const TMP_ROOT = path.join(process.cwd(), '.tmp');

describe('runInit', () => {
  let root: string;

  beforeEach(async () => {
    await mkdir(TMP_ROOT, { recursive: true });
    root = await mkdtemp(path.join(TMP_ROOT, 'init-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('writes a valid commented configuration template', async () => {
    const result = await runInit({ cwd: root });
    const source = await readFile(result.path, 'utf8');
    const loaded = await loadShieldConfig({ cwd: root });

    expect(result.relativePath).toBe('shield.config.ts');
    expect(source).toContain("import { defineConfig } from '@xrea/config-schema';");
    expect(source).toContain('Replace the placeholder subtree');
    expect(loaded.config.targets[0]?.name).toBe('protected');
    expect(loaded.config.runtime.enabled).toBe(true);
  });

  it('refuses to overwrite an existing configuration', async () => {
    await writeFile(path.join(root, 'shield.config.ts'), 'existing', 'utf8');

    const error = await runInit({ cwd: root }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(CliError);
    expect((error as CliError).code).toBe('INIT');
    expect(await readFile(path.join(root, 'shield.config.ts'), 'utf8')).toBe('existing');
  });
});
