import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ShieldConfigInput } from '@xrea/config-schema';
import { runDoctor } from './doctor.js';

const TMP_ROOT = path.join(process.cwd(), '.tmp');

function config(overrides: Partial<ShieldConfigInput> = {}): ShieldConfigInput {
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
      enabled: false,
      response: {
        mode: 'deferred',
        delay: { minMs: 3000, maxMs: 45_000 },
        actions: [{ type: 'noop', atScore: 0 }],
      },
    },
    ...overrides,
  };
}

async function writeConfig(root: string, value: ShieldConfigInput): Promise<void> {
  await writeFile(
    path.join(root, 'shield.config.ts'),
    `export default ${JSON.stringify(value)};`,
    'utf8',
  );
}

async function seedSources(root: string): Promise<void> {
  await mkdir(path.join(root, 'src', 'features', 'licensing', 'nested'), { recursive: true });
  await mkdir(path.join(root, 'src', 'features', 'plain'), { recursive: true });
  await writeFile(path.join(root, 'src', 'app.ts'), 'export const app = 1;\n', 'utf8');
  await writeFile(
    path.join(root, 'src', 'features', 'licensing', 'a.ts'),
    'export const a = 1;\n',
    'utf8',
  );
  await writeFile(
    path.join(root, 'src', 'features', 'licensing', 'nested', 'b.ts'),
    'export const b = 1;\n',
    'utf8',
  );
  await writeFile(
    path.join(root, 'src', 'features', 'plain', 'c.ts'),
    'export const c = 1;\n',
    'utf8',
  );
}

describe('runDoctor', () => {
  let root: string;

  beforeEach(async () => {
    await mkdir(TMP_ROOT, { recursive: true });
    root = await mkdtemp(path.join(TMP_ROOT, 'doctor-'));
    await seedSources(root);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('reports matched and unmatched files without writing anything', async () => {
    await writeConfig(root, config());

    const result = await runDoctor({ cwd: root });

    expect(result.ok).toBe(true);
    expect(result.configPath).toBe('shield.config.ts');
    expect(result.targets).toEqual([
      {
        name: 'licensing',
        preset: 'balanced',
        matchedFiles: ['src/features/licensing/a.ts', 'src/features/licensing/nested/b.ts'],
      },
    ]);
    expect(result.unmatchedFiles).toEqual([
      'shield.config.ts',
      'src/app.ts',
      'src/features/plain/c.ts',
    ]);
    expect(result.overlaps).toEqual([]);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it('warns about overlapping targets', async () => {
    await writeConfig(
      root,
      config({
        targets: [
          {
            name: 'features',
            files: ['src/features/**/*.ts'],
            preset: 'light',
          },
          {
            name: 'licensing',
            files: ['src/features/licensing/**/*.ts'],
            preset: 'balanced',
          },
        ],
      }),
    );

    const result = await runDoctor({ cwd: root });

    expect(result.ok).toBe(true);
    expect(result.overlaps).toHaveLength(2);
    expect(result.warnings.some((warning) => warning.includes('matches multiple targets'))).toBe(
      true,
    );
  });

  it('fails on a zero-match target by default', async () => {
    await writeConfig(
      root,
      config({
        targets: [
          {
            name: 'missing',
            files: ['src/features/missing/**/*.ts'],
            preset: 'light',
          },
        ],
      }),
    );

    const result = await runDoctor({ cwd: root });

    expect(result.ok).toBe(false);
    expect(result.errors.some((error) => error.includes('matched zero'))).toBe(true);
  });

  it('warns on a zero-match target when explicitly allowed', async () => {
    await writeConfig(
      root,
      config({
        targets: [
          {
            name: 'missing',
            files: ['src/features/missing/**/*.ts'],
            preset: 'light',
          },
        ],
        build: { failOnUnmatchedTarget: false, seed: 1 },
      }),
    );

    const result = await runDoctor({ cwd: root });

    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.warnings.some((warning) => warning.includes('failOnUnmatchedTarget'))).toBe(true);
  });

  it('fails when the Vite config enables source maps', async () => {
    await writeConfig(root, config());
    await writeFile(
      path.join(root, 'vite.config.ts'),
      'export default { build: { sourcemap: true } };\n',
      'utf8',
    );

    const result = await runDoctor({ cwd: root });

    expect(result.ok).toBe(false);
    expect(result.errors.some((error) => error.includes('sourcemap'))).toBe(true);
  });
});
