import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { CommandRunner, CommandRunResult } from './commandRunner.js';
import {
  parseGitleaksReport,
  runGitleaksScan,
} from './gitleaks.js';

const FAKE_SECRET = 'K9x2mP7qR4tY8wZ3vN6bH1jF5dS0aLcE2';
const ROOT = 'C:\\project';

const cannedReport = [
  {
    RuleID: 'generic-api-key',
    Description: 'Generic API Key',
    StartLine: 8,
    EndLine: 8,
    StartColumn: 13,
    EndColumn: 45,
    Match: `apiKey: '${FAKE_SECRET}'`,
    Secret: FAKE_SECRET,
    File: 'src\\config.ts',
    SymlinkFile: '',
    Commit: '',
    Entropy: 5.1,
    Author: '',
    Email: '',
    Date: '',
    Message: '',
    Tags: [],
  },
];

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

describe('parseGitleaksReport', () => {
  it('maps entries to critical secret items with portable paths', () => {
    const items = parseGitleaksReport(cannedReport, ROOT);

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      kind: 'secret',
      tool: 'gitleaks',
      severity: 'critical',
      rule: 'generic-api-key',
      file: 'src/config.ts',
      line: 8,
      column: 13,
    });
  });

  it('never copies secret material into the mapped items', () => {
    const items = parseGitleaksReport(cannedReport, ROOT);

    expect(JSON.stringify(items)).not.toContain(FAKE_SECRET);
  });

  it('treats a null report (gitleaks writes null when clean) as empty', () => {
    expect(parseGitleaksReport(null, ROOT)).toEqual([]);
  });
});

describe('runGitleaksScan', () => {
  it('reads the JSON report file the tool wrote and cleans up', async () => {
    let reportPath = '';
    const runner: CommandRunner = async (request) => {
      reportPath = request.args[request.args.indexOf('--report-path') + 1] ?? '';
      writeFileSync(reportPath, JSON.stringify(cannedReport));
      return runResult({ exitCode: 1 });
    };

    const outcome = await runGitleaksScan(ROOT, runner);

    expect(outcome.status).toBe('ok');
    expect(outcome.items).toHaveLength(1);
    expect(reportPath).not.toBe('');
    expect(() => readFileSync(reportPath, 'utf8')).toThrow();
  });

  it('reports a missing binary as unavailable', async () => {
    const runner: CommandRunner = async () =>
      runResult({ exitCode: null, spawnError: 'ENOENT' });

    const outcome = await runGitleaksScan(ROOT, runner);

    expect(outcome.status).toBe('unavailable');
    expect(outcome.items).toEqual([]);
  });

  it('reports timeouts as timeout status', async () => {
    const runner: CommandRunner = async () =>
      runResult({ exitCode: null, timedOut: true });

    const outcome = await runGitleaksScan(ROOT, runner);

    expect(outcome.status).toBe('timeout');
    expect(outcome.items).toEqual([]);
  });
});
