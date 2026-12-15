import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ShieldConfigInput } from '@xrea/config-schema';
import { build } from './build.js';
import { CliError } from './errors.js';
import { sha256Hex, type BuildManifest, type BuildReport } from './manifest.js';

const FIXTURE = path.join(process.cwd(), 'test', 'fixtures', 'app');
const TMP_ROOT = path.join(process.cwd(), '.tmp');

function baseConfig(overrides: Partial<ShieldConfigInput> = {}): ShieldConfigInput {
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
      enabled: true,
      injection: 'external',
      response: {
        mode: 'deferred',
        delay: { minMs: 3000, maxMs: 45_000 },
        actions: [{ type: 'noop', atScore: 0 }],
      },
    },
    ...overrides,
  };
}

async function writeConfig(project: string, overrides: Partial<ShieldConfigInput> = {}): Promise<void> {
  await writeFile(
    path.join(project, 'shield.config.ts'),
    `export default ${JSON.stringify(baseConfig(overrides))};`,
    'utf8',
  );
}

async function readJson<T>(filePath: string): Promise<T> {
  return JSON.parse(await readFile(filePath, 'utf8')) as T;
}

async function readDistFiles(dist: string): Promise<Map<string, Buffer>> {
  const files = await readdir(dist, { recursive: true });
  const contents = new Map<string, Buffer>();

  for (const file of files) {
    const relative = file.split(path.sep).join('/');

    if (!relative.endsWith('.js')) {
      continue;
    }

    contents.set(relative, await readFile(path.join(dist, file)));
  }

  return contents;
}

describe('build', () => {
  let project: string;

  beforeEach(async () => {
    await mkdir(TMP_ROOT, { recursive: true });
    project = await mkdtemp(path.join(TMP_ROOT, 'build-'));
    await cp(FIXTURE, project, { recursive: true });
  });

  afterEach(async () => {
    await rm(project, { recursive: true, force: true });
  });

  it('obfuscates only matched modules and injects the runtime asset once', async () => {
    const result = await build({ cwd: project, seed: 123, silent: true });

    expect(result.matchedModules).toBe(1);
    expect(result.unmatchedModules).toBeGreaterThanOrEqual(1);
    expect(result.runtimeAsset).toMatch(/^xr-[0-9a-f]{16}\.js$/);

    const manifest = await readJson<BuildManifest>(result.manifestPath);
    const report = await readJson<BuildReport>(result.reportPath);
    const distFiles = await readDistFiles(result.outDir);
    const allCode = [...distFiles.values()].map((content) => content.toString('utf8')).join('\n');
    const html = await readFile(path.join(result.outDir, 'index.html'), 'utf8');

    expect(allCode).not.toContain('LICENSE-SECRET-9f3a');
    expect(allCode).toContain('PLAIN-VISIBLE-4c1b');
    expect(html.match(/<script src="\/xr-[0-9a-f]{16}\.js" defer><\/script>/g)).toHaveLength(1);
    expect(html).toContain(result.runtimeAsset ?? '');

    const runtime = distFiles.get(result.runtimeAsset ?? '');
    expect(runtime).toBeDefined();
    const runtimeSource = runtime?.toString('utf8') ?? '';

    expect(runtimeSource.startsWith('(function(){')).toBe(true);
    expect(runtimeSource.endsWith('}());')).toBe(true);
    expect(runtimeSource).not.toMatch(/\bimport\b/);
    expect(runtimeSource).not.toMatch(/\brequire\s*\(/);
    expect(runtimeSource).not.toContain('sourceMappingURL');

    expect(manifest.buildId).toBe(result.buildId);
    expect(manifest.seed).toBe(123);
    expect(manifest.injection).toBe('external');
    expect(manifest.runtimeAsset).toBe(result.runtimeAsset);
    expect(manifest.targets).toEqual([
      { name: 'licensing', preset: 'balanced', matchedModules: 1 },
    ]);

    for (const asset of manifest.assets) {
      const content = await readFile(path.join(result.outDir, asset.fileName));

      expect(sha256Hex(content)).toBe(asset.sha256);
    }

    expect(manifest.integrity.length).toBeGreaterThan(0);
    expect(JSON.stringify(manifest)).not.toContain('LICENSE-SECRET-9f3a');
    expect(report.totals.matchedModules).toBe(1);
    expect(report.totals.unmatchedModules).toBeGreaterThanOrEqual(1);
    expect(report.warnings).toEqual([]);
  });

  it('hashes protected chunks after dynamic imports are rewritten', async () => {
    await writeFile(
      path.join(project, 'src/features/licensing/secret.ts'),
      [
        'export async function protectedValue(): Promise<string> {',
        "  const nested = await import('./nested.ts');",
        "  return `licensed:${nested.nestedValue()}`;",
        '}',
        '',
      ].join('\n'),
      'utf8',
    );
    await writeFile(
      path.join(project, 'src/features/licensing/nested.ts'),
      "export function nestedValue(): string {\n  return 'nested';\n}\n",
      'utf8',
    );

    const result = await build({ cwd: project, seed: 123, silent: true });
    const manifest = await readJson<BuildManifest>(result.manifestPath);
    const distFiles = await readDistFiles(result.outDir);

    expect(manifest.assets.length).toBeGreaterThanOrEqual(2);

    for (const asset of manifest.assets) {
      const content = distFiles.get(asset.fileName);

      expect(content).toBeDefined();
      expect(sha256Hex(content ?? Buffer.alloc(0))).toBe(asset.sha256);
    }

    for (const entry of manifest.integrity) {
      const content = distFiles.get(entry.u.replace(/^\//, ''));

      expect(content).toBeDefined();
      expect(sha256Hex(content ?? Buffer.alloc(0))).toBe(entry.h);
    }
  });

  it('applies multiple targets and leaves unmatched modules untouched', async () => {
    await writeConfig(project, {
      targets: [
        {
          name: 'licensing',
          files: ['src/features/licensing/**/*.ts'],
          preset: 'balanced',
        },
        {
          name: 'plain',
          files: ['src/features/plain/**/*.ts'],
          preset: 'balanced',
          overrides: { stringArray: true, stringArrayThreshold: 1 },
        },
      ],
    });

    const result = await build({ cwd: project, seed: 99, silent: true });
    const manifest = await readJson<BuildManifest>(result.manifestPath);
    const distFiles = await readDistFiles(result.outDir);
    const allCode = [...distFiles.values()].map((content) => content.toString('utf8')).join('\n');

    expect(result.matchedModules).toBe(2);
    expect(result.targets).toEqual([
      { name: 'licensing', matchedModules: 1, durationMs: expect.any(Number), overlaps: 0, modules: expect.any(Array) },
      { name: 'plain', matchedModules: 1, durationMs: expect.any(Number), overlaps: 0, modules: expect.any(Array) },
    ]);
    expect(result.targets[0]?.modules[0]).toMatch(/^src\/features\/licensing\//);
    expect(result.targets[1]?.modules[0]).toMatch(/^src\/features\/plain\//);
    expect(manifest.targets).toEqual([
      { name: 'licensing', preset: 'balanced', matchedModules: 1 },
      { name: 'plain', preset: 'balanced', matchedModules: 1 },
    ]);
    expect(allCode).not.toContain('LICENSE-SECRET-9f3a');
    expect(allCode).not.toContain('PLAIN-VISIBLE-4c1b');
    expect(allCode).toContain('UNTOUCHED-VISIBLE-77aa');
  });

  it('reproduces identical output for the same seed and differs for another seed', async () => {
    const first = await build({ cwd: project, seed: 123, outDir: 'dist-a', silent: true });
    const firstManifest = await readJson<BuildManifest>(first.manifestPath);
    const firstFiles = await readDistFiles(first.outDir);

    const second = await build({ cwd: project, seed: 123, outDir: 'dist-b', silent: true });
    const secondManifest = await readJson<BuildManifest>(second.manifestPath);
    const secondFiles = await readDistFiles(second.outDir);

    expect(second.buildId).toBe(first.buildId);
    expect(secondManifest.assets).toEqual(firstManifest.assets);

    for (const [fileName, content] of firstFiles) {
      expect(secondFiles.get(fileName)?.equals(content)).toBe(true);
    }

    const third = await build({ cwd: project, seed: 124, outDir: 'dist-c', silent: true });
    const thirdManifest = await readJson<BuildManifest>(third.manifestPath);

    expect(third.buildId).not.toBe(first.buildId);
    expect(thirdManifest.assets).not.toEqual(firstManifest.assets);
  });

  it('fails when a target matches zero modules', async () => {
    await writeConfig(project, {
      targets: [
        {
          name: 'missing',
          files: ['src/features/missing/**/*.ts'],
          preset: 'light',
        },
      ],
    });

    const error = await build({ cwd: project, silent: true }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(CliError);
    expect((error as CliError).code).toBe('MATCH');
  });

  it('warns instead of failing on zero matches when explicitly allowed', async () => {
    await writeConfig(project, {
      targets: [
        {
          name: 'missing',
          files: ['src/features/missing/**/*.ts'],
          preset: 'light',
        },
      ],
      build: { failOnUnmatchedTarget: false, seed: 7 },
      runtime: {
        enabled: false,
        injection: 'external',
        response: {
          mode: 'deferred',
          delay: { minMs: 3000, maxMs: 45_000 },
          actions: [{ type: 'noop', atScore: 0 }],
        },
      },
    });

    const result = await build({ cwd: project, silent: true });
    const report = await readJson<BuildReport>(result.reportPath);

    expect(result.matchedModules).toBe(0);
    expect(result.warnings.some((warning) => warning.includes('matched zero modules'))).toBe(true);
    expect(report.totals.matchedModules).toBe(0);
  });

  it('fails when Vite source maps are enabled', async () => {
    await writeFile(
      path.join(project, 'vite.config.ts'),
      'export default { build: { sourcemap: true } };\n',
      'utf8',
    );

    const error = await build({ cwd: project, silent: true }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(CliError);
    expect((error as CliError).code).toBe('BUILD');
    expect((error as CliError).message).toContain('Source maps');
  });

  it('fails when runtime injection has no HTML entry', async () => {
    await rm(path.join(project, 'index.html'));
    await writeFile(
      path.join(project, 'vite.config.ts'),
      `export default { build: { rollupOptions: { input: ${JSON.stringify(
        path.join(project, 'src', 'main.ts'),
      )} } } };\n`,
      'utf8',
    );

    const error = await build({ cwd: project, silent: true }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(CliError);
    expect((error as CliError).code).toBe('INJECT');
  });

  it('supports inline runtime injection without emitting a runtime asset', async () => {
    await writeConfig(project, {
      runtime: {
        enabled: true,
        injection: 'inline',
        response: {
          mode: 'deferred',
          delay: { minMs: 3000, maxMs: 45_000 },
          actions: [{ type: 'noop', atScore: 0 }],
        },
      },
    });

    const result = await build({ cwd: project, seed: 5, silent: true });
    const html = await readFile(path.join(result.outDir, 'index.html'), 'utf8');
    const manifest = await readJson<BuildManifest>(result.manifestPath);
    const distFiles = await readDistFiles(result.outDir);

    expect(result.runtimeAsset).toBeNull();
    expect(manifest.runtimeAsset).toBeNull();
    expect(html).toContain('<script>(function(){');
    expect([...distFiles.keys()].some((fileName) => /(^|\/)xr-[0-9a-f]{16}\.js$/.test(fileName))).toBe(
      false,
    );
    expect(manifest.integrity.length).toBeGreaterThan(0);
  });
});
