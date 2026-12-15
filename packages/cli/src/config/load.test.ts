import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ShieldConfigError } from '@xrea/config-schema';
import { CliError } from '../errors.js';
import { loadShieldConfig } from './load.js';

const TMP_ROOT = path.join(process.cwd(), '.tmp');

function configSource(overrides: Record<string, unknown> = {}): string {
  const config = {
    schemaVersion: 1,
    targets: [{ name: 'licensing', files: ['src/features/licensing/**/*.ts'] }],
    runtime: {
      enabled: false,
      response: {
        mode: 'deferred',
        delay: { minMs: 3000, maxMs: 45_000 },
        actions: [{ type: 'noop', atScore: 0 }],
      },
    },
    ...overrides,
  };

  return `export default ${JSON.stringify(config)};`;
}

describe('loadShieldConfig', () => {
  let root: string;

  beforeEach(async () => {
    await mkdir(TMP_ROOT, { recursive: true });
    root = await mkdtemp(path.join(TMP_ROOT, 'load-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('loads and validates shield.config.ts from the project root', async () => {
    await writeFile(path.join(root, 'shield.config.ts'), configSource(), 'utf8');

    const loaded = await loadShieldConfig({ cwd: root });

    expect(loaded.configPath).toBe(path.join(root, 'shield.config.ts'));
    expect(loaded.config.schemaVersion).toBe(1);
    expect(loaded.config.targets[0]?.preset).toBe('balanced');
    expect(loaded.config.runtime.probes.decoys).toBe(3);
    expect(loaded.config.build).toBeUndefined();
  });

  it('loads an explicit config file', async () => {
    const custom = path.join(root, 'custom.config.ts');
    await writeFile(custom, configSource(), 'utf8');

    const loaded = await loadShieldConfig({ cwd: root, configFile: 'custom.config.ts' });

    expect(loaded.configPath).toBe(custom);
  });

  it('does not search parent directories', async () => {
    await writeFile(path.join(root, 'shield.config.ts'), configSource(), 'utf8');
    const child = path.join(root, 'nested');
    await mkdir(child);

    await expect(loadShieldConfig({ cwd: child })).rejects.toMatchObject({
      name: 'CliError',
      code: 'CONFIG',
    });
  });

  it('rejects a missing explicit config file', async () => {
    await expect(
      loadShieldConfig({ cwd: root, configFile: 'missing.config.ts' }),
    ).rejects.toBeInstanceOf(CliError);
  });

  it('surfaces schema failures as ShieldConfigError', async () => {
    await writeFile(path.join(root, 'shield.config.ts'), configSource({ schemaVersion: 2 }), 'utf8');

    await expect(loadShieldConfig({ cwd: root })).rejects.toBeInstanceOf(ShieldConfigError);
  });

  it('redacts syntax errors from the config source', async () => {
    await writeFile(
      path.join(root, 'shield.config.ts'),
      "throw new Error('super-secret'); export default {};",
      'utf8',
    );

    const error = await loadShieldConfig({ cwd: root }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(CliError);
    expect((error as CliError).code).toBe('CONFIG');
    expect(JSON.stringify((error as CliError).details)).not.toContain('super-secret');
  });
});
