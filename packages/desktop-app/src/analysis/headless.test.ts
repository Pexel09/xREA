import { describe, expect, it } from 'vitest';
import {
  formatTextReport,
  meetsFailOn,
  parseHeadlessArgs,
  runHeadless,
} from './headless';
import { ScanInputError } from './scan';
import { scanReportSchema, summarizeItems } from './reportModel';
import type { AnalysisItem, ScanReport, Severity } from './reportModel';

function item(severity: Severity, file = 'src/a.ts', line = 1): AnalysisItem {
  return {
    id: `${file}:${line}:${severity}`,
    kind: 'vulnerability',
    severity,
    tool: 'semgrep',
    rule: 'xrea.rule',
    title: 'A finding',
    file,
    line,
    column: null,
  };
}

const OK_TOOLS: ScanReport['tools'] = [
  {
    tool: 'gitleaks',
    status: 'ok',
    version: '8.0.0',
    itemCount: 0,
    durationMs: 1,
    message: null,
  },
  {
    tool: 'semgrep',
    status: 'ok',
    version: '1.0.0',
    itemCount: 0,
    durationMs: 1,
    message: null,
  },
];

function report(
  items: AnalysisItem[],
  tools: ScanReport['tools'] = OK_TOOLS,
): ScanReport {
  return scanReportSchema.parse({
    schemaVersion: 1,
    root: 'C:\\Work\\App',
    startedAt: '2026-12-08T10:00:00.000Z',
    durationMs: 5,
    filesEnumerated: 2,
    items,
    tools,
    summary: summarizeItems(items, 2),
  });
}

describe('parseHeadlessArgs', () => {
  it('defaults to the current directory, JSON, and no gate', () => {
    expect(parseHeadlessArgs([])).toEqual({
      options: { root: '.', failOn: null, format: 'json' },
      errors: [],
      help: false,
    });
  });

  it('parses root, --fail-on, and --format in both spellings', () => {
    expect(
      parseHeadlessArgs(['C:\\Work\\App', '--fail-on', 'high', '--format=text'])
        .options,
    ).toEqual({ root: 'C:\\Work\\App', failOn: 'high', format: 'text' });
    expect(parseHeadlessArgs(['--fail-on=medium', '--format', 'json']).options)
      .toEqual({ root: '.', failOn: 'medium', format: 'json' });
  });

  it('rejects bad values, unknown flags, and two roots', () => {
    const parsed = parseHeadlessArgs([
      'a',
      'b',
      '--fail-on',
      'severe',
      '--format',
      'yaml',
      '--wat',
    ]);
    expect(parsed.errors).toHaveLength(4);
  });

  it('recognizes help', () => {
    expect(parseHeadlessArgs(['--help']).help).toBe(true);
  });
});

describe('meetsFailOn', () => {
  it('gates at or above the threshold and never for info', () => {
    expect(meetsFailOn(report([item('critical')]), 'high')).toBe(true);
    expect(meetsFailOn(report([item('high')]), 'high')).toBe(true);
    expect(meetsFailOn(report([item('medium')]), 'high')).toBe(false);
    expect(meetsFailOn(report([item('info')]), 'low')).toBe(false);
    expect(meetsFailOn(report([item('critical')]), null)).toBe(false);
  });
});

describe('formatTextReport', () => {
  it('lists findings and ignored reasons without source text', () => {
    const base = report([item('high', 'src/x.ts', 4)]);
    const text = formatTextReport({
      ...base,
      warnings: ['The file ledger is incomplete.'],
      ignoredItems: [
        { id: 'i', file: 'src/generated.ts', line: 2, reason: 'generated' },
      ],
      ignoreWarnings: ['.xreaignore:3 has no reason'],
    });
    expect(text).toContain('[high] src/x.ts:4 semgrep/xrea.rule: A finding');
    expect(text).toContain('src/generated.ts:2 — generated');
    expect(text).toContain('has no reason');
    expect(text).toContain('The file ledger is incomplete.');
    expect(text).toContain('ignored: 1');
    // Both warning categories are printed under their own headings.
    expect(text).toContain('warnings:');
    expect(text).toContain('ignore warnings:');
  });
});

describe('runHeadless', () => {
  function capture() {
    let stdout = '';
    let stderr = '';
    return {
      io: {
        writeStdout: (text: string) => {
          stdout += text;
        },
        writeStderr: (text: string) => {
          stderr += text;
        },
      },
      stdout: () => stdout,
      stderr: () => stderr,
    };
  }

  it('exits 0 for a clean complete scan', async () => {
    const out = capture();
    const code = await runHeadless([], {
      ...out.io,
      scan: async () => report([]),
    });
    expect(code).toBe(0);
    expect(JSON.parse(out.stdout()).items).toEqual([]);
  });

  it('exits 1 when --fail-on is met', async () => {
    const out = capture();
    const code = await runHeadless(['--fail-on', 'critical'], {
      ...out.io,
      scan: async () => report([item('critical')]),
    });
    expect(code).toBe(1);
  });

  it('exits 2 for a partial scan without a gated finding', async () => {
    const out = capture();
    const code = await runHeadless([], {
      ...out.io,
      scan: async () =>
        report(
          [],
          [{ ...OK_TOOLS[1]!, status: 'unavailable', message: 'missing' }],
        ),
    });
    expect(code).toBe(2);
  });

  it('exits 2 when the report carries a coverage warning', async () => {
    const out = capture();
    const code = await runHeadless(['--fail-on', 'critical'], {
      ...out.io,
      scan: async () => ({
        ...report([item('critical')]),
        warnings: ['The project has more than 50000 files'],
      }),
    });
    expect(code).toBe(2);
  });

  it('exits 2 for a partial scan even when a gated finding is present', async () => {
    const out = capture();
    const code = await runHeadless(['--fail-on', 'critical'], {
      ...out.io,
      scan: async () =>
        report(
          [item('critical')],
          [{ ...OK_TOOLS[1]!, status: 'unavailable', message: 'missing' }],
        ),
    });
    expect(code).toBe(2);
  });

  it('exits 1 for invalid input without scanning', async () => {
    const out = capture();
    let called = false;
    const code = await runHeadless(['missing-dir'], {
      ...out.io,
      scan: async () => {
        called = true;
        throw new ScanInputError('root_missing', 'Scan root does not exist');
      },
    });
    expect(code).toBe(1);
    expect(called).toBe(true);
    expect(out.stderr()).toContain('root_missing');
  });

  it('exits 1 for bad flags', async () => {
    const out = capture();
    const code = await runHeadless(['--fail-on', 'nope'], {
      ...out.io,
      scan: async () => report([]),
    });
    expect(code).toBe(1);
    expect(out.stderr()).toContain('bad_flags');
  });
});
