import { describe, expect, it } from 'vitest';
import { buildPreview } from './preview';
import type { PreviewFindingInput } from './preview';
import type { FindingView } from '../results/findingView';

const LINES: Record<string, string[]> = {
  'src/config.ts': [
    'export const config = {',
    "  apiKey: 'FAKESECRET',",
    '};',
  ],
  'src/unsafe.ts': [
    'export function evaluate(input: string) {',
    '  return eval(input);',
    '}',
    'export const x = 1;',
    'export const y = 2;',
  ],
};

function input(partial: Partial<PreviewFindingInput>): PreviewFindingInput {
  return {
    file: 'src/unsafe.ts',
    line: 2,
    column: 10,
    title: 'eval() executes arbitrary code',
    category: 'vulnerability',
    ...partial,
  };
}

describe('buildPreview', () => {
  it('includes flagged excerpts with context, grouped by file', () => {
    const payload = buildPreview([input({})], {
      getLines: (file) => LINES[file] ?? null,
      contextLines: 1,
    });

    expect(payload.files).toHaveLength(1);
    expect(payload.findingsCount).toBe(1);
    const excerpt = payload.files[0]?.excerpts[0];
    expect(excerpt?.lines.map((line) => line.lineNumber)).toEqual([1, 2, 3]);
    expect(payload.totalChars).toBeGreaterThan(0);
    expect(payload.estimatedTokens).toBeGreaterThan(0);
  });

  it('redacts secret finding lines inside excerpts and never sends secrets', () => {
    const secretView: FindingView = {
      id: 's1',
      category: 'secret',
      severity: 'critical',
      riskTier: 'critical',
      sourceLabel: 'gitleaks',
      rule: 'generic-api-key',
      title: 'Hardcoded API key',
      explanation: 'Hardcoded API key',
      file: 'src/config.ts',
      line: 2,
      column: 3,
    };
    const payload = buildPreview(
      [
        input({ file: 'src/config.ts', line: 1, title: 'config shape' }),
        {
          file: 'src/config.ts',
          line: 2,
          column: 3,
          title: 'Hardcoded API key',
          category: 'secret',
        },
        secretView as unknown as PreviewFindingInput,
      ],
      { getLines: (file) => LINES[file] ?? null, contextLines: 2 },
    );

    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain('FAKESECRET');
    expect(serialized).toContain('redacted');
    const configFile = payload.files.find((file) => file.file === 'src/config.ts');
    const secretLine = configFile?.excerpts
      .flatMap((excerpt) => excerpt.lines)
      .find((line) => line.lineNumber === 2);
    expect(secretLine).toBeDefined();
    expect(secretLine?.redacted).toBe(true);
    expect(secretLine?.text).not.toBe(LINES['src/config.ts']?.[1]);
    expect(secretLine?.text).not.toContain('FAKESECRET');
    // The secret finding itself is not an excerpt subject.
    expect(payload.findingsCount).toBe(1);
  });

  it('skips findings whose file cannot be read', () => {
    const payload = buildPreview([input({ file: 'src/missing.ts' })], {
      getLines: () => null,
    });

    expect(payload.files).toEqual([]);
    expect(payload.findingsCount).toBe(0);
  });

  it('merges overlapping excerpts in the same file', () => {
    const payload = buildPreview(
      [input({ line: 2 }), input({ line: 3, title: 'another' })],
      { getLines: (file) => LINES[file] ?? null, contextLines: 1 },
    );

    expect(payload.files[0]?.excerpts).toHaveLength(1);
    expect(payload.findingsCount).toBe(2);
  });
});
