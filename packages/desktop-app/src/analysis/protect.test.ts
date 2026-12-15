import { spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * End-to-end protect: runs the real bridge protect mode (config generation
 * + @xrea/cli Vite build) against a temp copy of the protect-sample
 * fixture, then checks the emitted bundle hides the marker string.
 */

const bridgeEntry = fileURLToPath(new URL('./bridgeMain.ts', import.meta.url));
const fixtureDir = fileURLToPath(
  new URL('../../fixtures/protect-sample', import.meta.url),
);

let workDir = '';

function runBridgeMode(
  mode: 'config-preview' | 'protect',
  root: string,
  previewToken?: string,
): Promise<{ code: number | null; message: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const child = spawn('bun', ['run', bridgeEntry, mode, root]);
    let out = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`${mode} bridge timed out`));
    }, 280_000);
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const line = out.trim().split('\n').at(-1) ?? '{}';
      resolve({
        code,
        message: JSON.parse(line) as Record<string, unknown>,
      });
    });
    child.stdin.write(
      JSON.stringify({
        findings: [{ file: 'src/features/payment/pricing.ts' }],
        ...(previewToken !== undefined ? { previewToken } : {}),
      }),
    );
    child.stdin.end();
  });
}

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), 'xrea-protect-test-'));
  cpSync(fixtureDir, workDir, { recursive: true });
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

/** A fresh copy of the fixture so token tests do not depend on earlier ones. */
function makeTokenWorkDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'xrea-protect-token-test-'));
  cpSync(fixtureDir, dir, { recursive: true });
  return dir;
}

describe('bridge protect mode (live CLI build)', () => {
  it('previews a generated config without writing it', async () => {
    const { code, message } = await runBridgeMode('config-preview', workDir);

    expect(code).toBe(0);
    expect(message.type).toBe('config-preview');
    const preview = message.preview as {
      configExists: boolean;
      proposedText: string;
      addedTargets: Array<{ name: string }>;
      previewToken: string;
    };
    expect(preview.configExists).toBe(false);
    expect(preview.previewToken.length).toBeGreaterThan(0);
    expect(preview.proposedText).toContain('features-payment');
    expect(preview.proposedText).not.toContain("from '@xrea/config-schema'");
    expect(preview.addedTargets.map((target) => target.name)).toEqual([
      'features-payment',
    ]);
    expect(existsSync(join(workDir, 'shield.config.ts'))).toBe(false);
  }, 120_000);

  it('writes the config, backs up on rerun, and hides the marker string', async () => {
    const first = await runBridgeMode('protect', workDir);

    expect(first.code).toBe(0);
    expect(first.message.type).toBe('protect-result');
    const result = first.message.result as {
      backupFile: string | null;
      addedTargetNames: string[];
      protectedFiles: string[];
      build: {
        matchedModules: number;
        targets: Array<{ name: string; matchedModules: number }>;
      };
    };
    expect(result.backupFile).toBeNull();
    expect(result.addedTargetNames).toEqual(['features-payment']);
    expect(result.build.targets[0]?.matchedModules).toBeGreaterThanOrEqual(1);
    expect(result.protectedFiles).toContain('src/features/payment/pricing.ts');
    expect(existsSync(join(workDir, 'shield.config.ts'))).toBe(true);
    expect(existsSync(join(workDir, 'CLAUDE.md'))).toBe(true);

    const assetsDir = join(workDir, 'dist', 'assets');
    const bundleText = readdirSync(assetsDir)
      .filter((name) => name.endsWith('.js'))
      .map((name) => readFileSync(join(assetsDir, name), 'utf8'))
      .join('\n');
    expect(bundleText).not.toContain('do-not-ship-this-string');

    const configBeforeSecondRun = readFileSync(join(workDir, 'shield.config.ts'));
    const second = await runBridgeMode('protect', workDir);
    expect(second.code).toBe(0);
    const secondResult = second.message.result as { backupFile: string | null };
    expect(secondResult.backupFile).toBe('shield.config.ts.bak');
    expect(existsSync(join(workDir, 'shield.config.ts.bak'))).toBe(true);
    expect(readFileSync(join(workDir, 'shield.config.ts.bak'))).toEqual(
      configBeforeSecondRun,
    );
  }, 300_000);

  it('rejects apply with a stale preview token without writing the config', async () => {
    const dir = makeTokenWorkDir();
    try {
      const configPath = join(dir, 'shield.config.ts');

      // Seed an existing config within this test, then preview against it.
      const seed = await runBridgeMode('config-preview', dir);
      const seedPreview = seed.message.preview as { proposedText: string };
      writeFileSync(configPath, seedPreview.proposedText);

      const previewRun = await runBridgeMode('config-preview', dir);
      const { previewToken } = previewRun.message.preview as { previewToken: string };
      expect(previewToken.length).toBeGreaterThan(0);

      const changedConfig = `${readFileSync(configPath, 'utf8')}\n// changed after preview\n`;
      writeFileSync(configPath, changedConfig);

      const stale = await runBridgeMode('protect', dir, previewToken);
      expect(stale.code).toBe(1);
      expect(stale.message.type).toBe('error');
      expect(stale.message.code).toBe('preview_stale');
      expect(readFileSync(configPath, 'utf8')).toBe(changedConfig);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it('applies protect with an unchanged-config preview token', async () => {
    const dir = makeTokenWorkDir();
    try {
      const configPath = join(dir, 'shield.config.ts');

      // Seed an existing config within this test, then preview against it.
      const seed = await runBridgeMode('config-preview', dir);
      const seedPreview = seed.message.preview as { proposedText: string };
      writeFileSync(configPath, seedPreview.proposedText);

      const previewRun = await runBridgeMode('config-preview', dir);
      expect(previewRun.code).toBe(0);
      const { previewToken } = previewRun.message.preview as { previewToken: string };
      expect(previewToken.length).toBeGreaterThan(0);

      const applied = await runBridgeMode('protect', dir, previewToken);
      expect(applied.code).toBe(0);
      expect(applied.message.type).toBe('protect-result');
      const result = applied.message.result as { backupFile: string | null };
      expect(result.backupFile).toBe('shield.config.ts.bak');
      expect(existsSync(configPath)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 300_000);
});
