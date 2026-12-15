import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from './cli.js';
import { formatBuildResult } from './commands/build.js';
import type { BuildOutcome } from './build.js';
import { TOOL_VERSION } from './version.js';

const TMP_ROOT = path.join(process.cwd(), '.tmp');

const STACK_FRAME_PATTERN =
  /(?:^|\\n|\n)\s*at\s+(?:[^\n(]+?\s*)?\([^)]*:\d+:\d+\)|(?:^|\\n|\n)\s*at\s+\S+:\d+:\d+/;
const ERROR_WITH_STACK_PATTERN = /Error:[\s\S]*?(?:\\n|\n)\s*at\s+\S+/;

function expectNoStackTrace(text: string): void {
  expect(text).not.toMatch(STACK_FRAME_PATTERN);
  expect(text).not.toMatch(ERROR_WITH_STACK_PATTERN);
}

function configSource(): string {
  return `export default ${JSON.stringify({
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
  })};`;
}

describe('runCli', () => {
  let root: string;
  let stdout: string;
  let stderr: string;

  beforeEach(async () => {
    await mkdir(TMP_ROOT, { recursive: true });
    root = await mkdtemp(path.join(TMP_ROOT, 'cli-'));
    stdout = '';
    stderr = '';
    process.exitCode = 0;

    vi.spyOn(process.stdout, 'write').mockImplementation(((
      chunk: string | Uint8Array,
    ) => {
      stdout += chunk.toString();
      return true;
    }) as typeof process.stdout.write);
    vi.spyOn(process.stderr, 'write').mockImplementation(((
      chunk: string | Uint8Array,
    ) => {
      stderr += chunk.toString();
      return true;
    }) as typeof process.stderr.write);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    process.exitCode = 0;
    await rm(root, { recursive: true, force: true });
  });

  it('prints the tool version', async () => {
    expect(await runCli(['--version'])).toBe(0);
    expect(stdout.trim()).toBe(TOOL_VERSION);
  });

  it('emits doctor JSON with a zero exit code on success', async () => {
    await writeFile(path.join(root, 'shield.config.ts'), configSource(), 'utf8');
    await mkdir(path.join(root, 'src', 'features', 'licensing'), { recursive: true });
    await writeFile(
      path.join(root, 'src', 'features', 'licensing', 'a.ts'),
      'export const a = 1;\n',
      'utf8',
    );

    const code = await runCli(['doctor', '--cwd', root, '--json']);
    const result = JSON.parse(stdout) as { ok: boolean; targets: { name: string }[] };

    expect(code).toBe(0);
    expect(result.ok).toBe(true);
    expect(result.targets[0]?.name).toBe('licensing');
    expect(stderr).toBe('');
  });

  it('emits a redacted JSON error and exit code 1 for a missing config', async () => {
    const code = await runCli(['doctor', '--cwd', root, '--json']);
    const result = JSON.parse(stderr) as {
      ok: boolean;
      error: { code: string; message: string; details: string[] };
    };

    expect(code).toBe(1);
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe('CONFIG');
    expect(result.error.message).toContain('shield.config.ts');
    expectNoStackTrace(stderr);
    expect(stdout).toBe('');
  });

  it('creates a config and refuses to overwrite it', async () => {
    expect(await runCli(['init', '--cwd', root])).toBe(0);
    expect(stdout).toContain('Created shield.config.ts');

    stdout = '';
    stderr = '';

    expect(await runCli(['init', '--cwd', root])).toBe(1);
    expect(stderr).toContain('already exists');
  });

  it('rejects an invalid seed before starting a build', async () => {
    const code = await runCli(['build', '--cwd', root, '--seed', 'nope', '--json']);
    const result = JSON.parse(stderr) as { error: { code: string; message: string } };

    expect(code).toBe(1);
    expect(result.error.code).toBe('FLAGS');
    expect(result.error.message).toContain('seed');
  });

  it('reports cli parse failures without a stack trace', async () => {
    const code = await runCli(['unknown-command']);

    expect(code).toBe(1);
    expect(stderr).toContain('Unknown command');
    expectNoStackTrace(stderr);
  });
});

describe('formatBuildResult', () => {
  it('serializes the resolved root and each target’s protected modules', () => {
    const outcome: BuildOutcome = {
      buildId: '0123456789abcdef',
      root: 'C:/repo/app',
      configPath: 'shield.config.ts',
      configHash: 'hash',
      seed: 1,
      seedFingerprint: 'fingerprint',
      injection: 'external',
      runtimeAsset: null,
      targets: [
        {
          name: 'licensing',
          matchedModules: 1,
          durationMs: 2,
          overlaps: 0,
          modules: ['src/licensing/check.ts'],
        },
      ],
      matchedModules: 1,
      unmatchedModules: 0,
      overlapWarnings: 0,
      warnings: [],
      manifestPath: '.xrea/builds/0123456789abcdef/manifest.json',
      reportPath: '.xrea/builds/0123456789abcdef/report.json',
      outDir: 'dist',
    };

    const parsed = JSON.parse(formatBuildResult(outcome, true)) as {
      root: string;
      targets: Array<{ modules: string[] }>;
    };

    expect(parsed.root).toBe('C:/repo/app');
    expect(parsed.targets[0]?.modules).toEqual(['src/licensing/check.ts']);
  });
});
