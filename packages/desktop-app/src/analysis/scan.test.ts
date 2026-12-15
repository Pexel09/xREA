import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CommandRunner, CommandRunRequest, CommandRunResult } from './commandRunner.js';
import { ScanInputError, scanProject } from './scan.js';
import type { ScanProgressEvent } from './scan.js';

function runResult(partial: Partial<CommandRunResult>): CommandRunResult {
  return {
    exitCode: 0,
    stdout: '',
    stderr: '',
    timedOut: false,
    spawnError: null,
    truncated: false,
    durationMs: 1,
    ...partial,
  };
}

interface FakeToolsOptions {
  semgrepAvailable?: boolean;
}

function isToolCommand(command: string, tool: string): boolean {
  // Normalize Windows separators and accept the optional executable suffix,
  // so bare names, `C:\tools\tool.exe`, and `C:/tools/tool.exe` all match.
  const name = command.replace(/\\/g, '/').split('/').pop() ?? '';
  return name === tool || name === `${tool}.exe`;
}

function fakeRunner({ semgrepAvailable = true }: FakeToolsOptions): CommandRunner {
  return async (request: CommandRunRequest) => {
    const [command, ...args] = [request.command, ...request.args];

    if (isToolCommand(command, 'gitleaks') && args[0] === '--version') {
      return runResult({ stdout: 'gitleaks version 8.28.0' });
    }
    if (isToolCommand(command, 'semgrep') && args[0] === '--version') {
      return semgrepAvailable
        ? runResult({ stdout: 'semgrep 1.100.0' })
        : runResult({ exitCode: null, spawnError: 'ENOENT' });
    }
    if (isToolCommand(command, 'gitleaks') && args[0] === 'detect') {
      const reportPath = args[args.indexOf('--report-path') + 1] ?? '';
      writeFileSync(
        reportPath,
        JSON.stringify([
          {
            RuleID: 'generic-api-key',
            Description: 'Generic API Key',
            StartLine: 8,
            StartColumn: 13,
            Secret: 'must-never-appear',
            File: 'src/config.ts',
          },
        ]),
      );
      return runResult({ exitCode: 1 });
    }
    if (isToolCommand(command, 'semgrep') && args[0] === 'scan') {
      if (!semgrepAvailable) {
        return runResult({ exitCode: null, spawnError: 'ENOENT' });
      }
      return runResult({
        stdout: JSON.stringify({
          results: [
            {
              path: 'src/unsafe.ts',
              start: { line: 7, col: 10 },
              check_id: 'xrea.dangerous-eval',
              extra: { message: 'eval() executes arbitrary code.', severity: 'ERROR' },
            },
          ],
          errors: [],
          paths: { scanned: ['src/config.ts', 'src/unsafe.ts'] },
        }),
      });
    }
    return runResult({ exitCode: 99 });
  };
}

function makeProjectDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'xrea-scan-test-'));
  writeFileSync(join(dir, 'a.ts'), 'export const x = 1;\n');
  return dir;
}

describe('scanProject', () => {
  it('rejects a missing root', async () => {
    await expect(scanProject(join(tmpdir(), 'xrea-no-such-dir-xyz'))).rejects.toBeInstanceOf(
      ScanInputError,
    );
  });

  it('rejects a file as root', async () => {
    const dir = makeProjectDir();
    await expect(scanProject(join(dir, 'a.ts'))).rejects.toBeInstanceOf(ScanInputError);
  });

  it('merges both tools into one deterministic, redacted report', async () => {
    const dir = makeProjectDir();
    const report = await scanProject(dir, { runner: fakeRunner({}) });

    expect(report.schemaVersion).toBe(1);
    expect(report.items).toHaveLength(2);
    expect(report.items[0]?.kind).toBe('secret');
    expect(report.items[1]?.kind).toBe('vulnerability');
    expect(report.summary).toMatchObject({
      totalItems: 2,
      byKind: { secret: 1, vulnerability: 1 },
      filesScanned: 2,
    });
    expect(report.tools.map((t) => t.status)).toEqual(['ok', 'ok']);
    expect(JSON.stringify(report)).not.toContain('must-never-appear');
  });

  it('emits enumeration progress before the analyzers run', async () => {
    const dir = makeProjectDir();
    const events: ScanProgressEvent[] = [];

    const report = await scanProject(dir, {
      runner: fakeRunner({}),
      onProgress: (event) => events.push(event),
    });

    expect(events[0]).toEqual({ type: 'files-enumerated', files: ['a.ts'] });
    expect(events).toEqual([
      { type: 'files-enumerated', files: ['a.ts'] },
      { type: 'analyzers-started' },
    ]);
    expect(events.at(-1)).toEqual({ type: 'analyzers-started' });
    expect(report.filesEnumerated).toBe(1);
  });

  it('suppresses an ignored finding only when the entry carries a reason', async () => {
    const dir = makeProjectDir();
    writeFileSync(
      join(dir, '.xreaignore'),
      'src/config.ts # generated test fixture, tracked in issue #12\n',
    );
    const report = await scanProject(dir, { runner: fakeRunner({}) });

    expect(report.items.map((item) => item.file)).toEqual(['src/unsafe.ts']);
    expect(report.ignoredItems).toEqual([
      expect.objectContaining({
        file: 'src/config.ts',
        line: 8,
        reason: 'generated test fixture, tracked in issue #12',
      }),
    ]);
    expect(report.summary.totalItems).toBe(1);
  });

  it('keeps a finding when the ignore entry has no reason and warns', async () => {
    const dir = makeProjectDir();
    writeFileSync(join(dir, '.xreaignore'), 'src/config.ts\n');
    const report = await scanProject(dir, { runner: fakeRunner({}) });

    expect(report.items.map((item) => item.file)).toEqual([
      'src/config.ts',
      'src/unsafe.ts',
    ]);
    expect(report.ignoredItems).toEqual([]);
    expect(report.ignoreWarnings[0]).toContain('src/config.ts');
    expect(report.ignoreWarnings[0]).toContain('# reason');
  });

  it('still succeeds when one tool is unavailable', async () => {
    const dir = makeProjectDir();
    const report = await scanProject(dir, {
      runner: fakeRunner({ semgrepAvailable: false }),
    });

    expect(report.items).toHaveLength(1);
    expect(report.items[0]?.kind).toBe('secret');
    const semgrepStatus = report.tools.find((t) => t.tool === 'semgrep');
    expect(semgrepStatus?.status).toBe('unavailable');
    expect(report.summary.filesScanned).toBeNull();
  });
});
