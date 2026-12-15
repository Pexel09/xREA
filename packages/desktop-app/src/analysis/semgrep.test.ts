import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { CommandRunner, CommandRunResult } from './commandRunner.js';
import { DEFAULT_RULES_YAML } from './rulesText.js';
import { defaultRulesPath, parseSemgrepReport, runSemgrepScan } from './semgrep.js';

const ROOT = 'C:\\project';

const cannedReport = {
  results: [
    {
      path: 'src\\unsafe.ts',
      start: { line: 7, col: 10 },
      end: { line: 7, col: 15 },
      check_id: 'xrea.dangerous-eval',
      extra: { message: 'eval() executes arbitrary code.', severity: 'ERROR' },
    },
    {
      path: 'src/unsafe.ts',
      start: { line: 10, col: 3 },
      end: { line: 10, col: 20 },
      check_id: 'xrea.dom-inner-html',
      extra: { message: 'innerHTML assignment can enable XSS.', severity: 'WARNING' },
    },
  ],
  errors: [],
  paths: { scanned: ['src/config.ts', 'src/unsafe.ts'] },
};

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

describe('parseSemgrepReport', () => {
  it('maps results to vulnerability items with mapped severities', () => {
    const parsed = parseSemgrepReport(cannedReport, ROOT);

    expect(parsed.items).toHaveLength(2);
    expect(parsed.items[0]).toMatchObject({
      kind: 'vulnerability',
      tool: 'semgrep',
      severity: 'high',
      rule: 'xrea.dangerous-eval',
      file: 'src/unsafe.ts',
      line: 7,
      column: 10,
    });
    expect(parsed.items[1]?.severity).toBe('medium');
    expect(parsed.filesScanned).toBe(2);
  });

  it('strips semgrep path prefixes from bundled rule IDs', () => {
    const parsed = parseSemgrepReport(
      {
        results: [
          {
            path: 'src/unsafe.ts',
            start: { line: 7, col: 10 },
            check_id: 'src.analysis.rules.xrea.dangerous-eval',
            extra: { message: 'eval detected', severity: 'ERROR' },
          },
          {
            path: 'src/other.ts',
            start: { line: 1, col: 1 },
            check_id: 'someone-elses.rule',
            extra: { message: 'other', severity: 'INFO' },
          },
        ],
        errors: [],
      },
      ROOT,
    );

    // Sorted by file: src/other.ts precedes src/unsafe.ts.
    expect(parsed.items.map((item) => item.rule)).toEqual([
      'someone-elses.rule',
      'xrea.dangerous-eval',
    ]);
    expect(parsed.items[0]?.severity).toBe('low');
  });

  it('handles an empty result set', () => {
    const parsed = parseSemgrepReport({ results: [], errors: [] }, ROOT);

    expect(parsed.items).toEqual([]);
    expect(parsed.filesScanned).toBeNull();
  });
});

describe('defaultRulesPath', () => {
  it('materializes the embedded ruleset to an existing file', () => {
    const path = defaultRulesPath();

    expect(readFileSync(path, 'utf8')).toBe(DEFAULT_RULES_YAML);
  });
});

describe('runSemgrepScan', () => {
  it('reports an error when semgrep errors out with no results', async () => {
    const runner: CommandRunner = async () =>
      runResult({
        stdout: JSON.stringify({
          results: [],
          errors: [{ message: 'could not load config' }],
          paths: { scanned: [] },
        }),
      });

    const outcome = await runSemgrepScan(ROOT, runner);

    expect(outcome.status).toBe('error');
    expect(outcome.items).toEqual([]);
  });
  it('parses JSON stdout from the tool', async () => {
    const runner: CommandRunner = async () =>
      runResult({ stdout: JSON.stringify(cannedReport) });

    const outcome = await runSemgrepScan(ROOT, runner);

    expect(outcome.status).toBe('ok');
    expect(outcome.items).toHaveLength(2);
    expect(outcome.filesScanned).toBe(2);
  });

  it('reports unparseable output as a generic error without leaking it', async () => {
    const runner: CommandRunner = async () =>
      runResult({ stdout: 'not json: sensitive-path-value' });

    const outcome = await runSemgrepScan(ROOT, runner);

    expect(outcome.status).toBe('error');
    expect(outcome.message ?? '').not.toContain('sensitive-path-value');
    expect(outcome.items).toEqual([]);
  });

  it('reports a missing binary as unavailable', async () => {
    const runner: CommandRunner = async () =>
      runResult({ exitCode: null, spawnError: 'ENOENT' });

    const outcome = await runSemgrepScan(ROOT, runner);

    expect(outcome.status).toBe('unavailable');
  });
});
