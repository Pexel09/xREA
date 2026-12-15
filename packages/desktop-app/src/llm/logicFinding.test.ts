import { describe, expect, it } from 'vitest';
import { parseLogicFindingsText, toLogicFindingView } from './ollama';
import type { PreviewPayload } from './preview';

const payload: PreviewPayload = {
  files: [
    {
      file: 'src/pricing.ts',
      excerpts: [
        {
          findingLines: [24],
          lines: [
            { lineNumber: 24, text: 'if (plan.trialDays > 14) applyDiscount(0.3);', redacted: false },
          ],
        },
      ],
    },
  ],
  findingsCount: 1,
  totalChars: 40,
  estimatedTokens: 10,
};

describe('parseLogicFindingsText', () => {
  it('parses structured findings and validates them against the preview', () => {
    const text = JSON.stringify({
      findings: [
        { file: 'src/pricing.ts', line: 24, summary: 'Discount stacking rules are exposed.', severity: 'high' },
        { file: 'src/not-in-preview.ts', line: 1, summary: 'Hallucinated file.', severity: 'low' },
        { file: 'src/pricing.ts', line: 999, summary: 'Hallucinated line.', severity: 'low' },
      ],
    });

    const findings = parseLogicFindingsText(text, payload);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      file: 'src/pricing.ts',
      line: 24,
      severity: 'high',
    });
  });

  it('tolerates code fences around the JSON', () => {
    const text = '```json\n{"findings":[{"file":"src/pricing.ts","line":24,"summary":"Exposed."}]}\n```';

    expect(parseLogicFindingsText(text, payload)).toHaveLength(1);
  });

  it('defaults an unknown severity to medium', () => {
    const text = JSON.stringify({
      findings: [{ file: 'src/pricing.ts', line: 24, summary: 'Exposed.', severity: 'critical-ish' }],
    });

    expect(parseLogicFindingsText(text, payload)[0]?.severity).toBe('medium');
  });

  it('rejects non-JSON output', () => {
    expect(() => parseLogicFindingsText('here is my analysis…', payload)).toThrow();
  });
});

describe('toLogicFindingView', () => {
  it('maps a logic finding into the shared finding view', () => {
    const view = toLogicFindingView(
      { file: 'src/pricing.ts', line: 24, column: null, severity: 'high', summary: 'Discount rules exposed.' },
      'llama3.1',
    );

    expect(view).toMatchObject({
      category: 'logic',
      sourceLabel: 'Ollama (llama3.1)',
      title: 'Discount rules exposed.',
      file: 'src/pricing.ts',
      line: 24,
    });
  });
});
