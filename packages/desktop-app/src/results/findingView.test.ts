import { describe, expect, it } from 'vitest';
import {
  countFindingTiers,
  mockToFindingView,
  riskTierOf,
  sortFindingViews,
  toFindingView,
} from './findingView';
import type { FindingView, RiskTier } from './findingView';
import type { AnalysisItem } from '../analysis/reportModel';
import type { MockFinding } from '../mock/mockData';

function view(
  id: string,
  file: string,
  line: number,
  riskTier: RiskTier,
): FindingView {
  return {
    id,
    category: 'vulnerability',
    severity: 'high',
    riskTier,
    sourceLabel: 'semgrep',
    rule: 'rule',
    title: 'title',
    explanation: 'title',
    file,
    line,
    column: null,
  };
}

describe('riskTierOf', () => {
  it('always ranks exposed credentials critical', () => {
    expect(riskTierOf({ category: 'secret', severity: 'low' })).toBe('critical');
    expect(riskTierOf({ category: 'secret', severity: 'critical' })).toBe(
      'critical',
    );
  });

  it('maps vulnerability tool severity into high/medium/low', () => {
    expect(riskTierOf({ category: 'vulnerability', severity: 'critical' })).toBe(
      'high',
    );
    expect(riskTierOf({ category: 'vulnerability', severity: 'high' })).toBe(
      'high',
    );
    expect(riskTierOf({ category: 'vulnerability', severity: 'medium' })).toBe(
      'medium',
    );
    expect(riskTierOf({ category: 'vulnerability', severity: 'low' })).toBe(
      'low',
    );
    expect(riskTierOf({ category: 'vulnerability', severity: 'info' })).toBe(
      'low',
    );
  });

  it('keeps logic leaks at medium even when the model says low', () => {
    expect(riskTierOf({ category: 'logic', severity: 'high' })).toBe('medium');
    expect(riskTierOf({ category: 'logic', severity: 'medium' })).toBe('medium');
    expect(riskTierOf({ category: 'logic', severity: 'low' })).toBe('medium');
    expect(riskTierOf({ category: 'logic', severity: 'info' })).toBe('medium');
  });
});

describe('view mappers', () => {
  it('carries the tier onto real analyzer items', () => {
    const item: AnalysisItem = {
      id: 'i1',
      kind: 'secret',
      severity: 'high',
      tool: 'gitleaks',
      rule: 'generic-api-key',
      title: 'Hardcoded key',
      file: 'src/config.ts',
      line: 6,
      column: 4,
    };
    expect(toFindingView(item).riskTier).toBe('critical');
  });

  it('carries the tier onto mock logic findings', () => {
    const mock: MockFinding = {
      id: 'm1',
      category: 'logic',
      severity: 'medium',
      source: 'llm',
      rule: 'llm.pricing',
      title: 'Pricing exposed',
      explanation: 'Pricing exposed',
      file: 'src/pricing.ts',
      line: 2,
      column: 1,
    };
    const mapped = mockToFindingView(mock);
    expect(mapped.riskTier).toBe('medium');
    expect(mapped.sourceLabel).toContain('Local model pass');
  });
});

describe('sortFindingViews', () => {
  it('surfaces critical first, then file and line', () => {
    const sorted = sortFindingViews([
      view('low', 'src/a.ts', 1, 'low'),
      view('high-b', 'src/b.ts', 9, 'high'),
      view('critical', 'src/z.ts', 4, 'critical'),
      view('high-a', 'src/a.ts', 2, 'high'),
    ]);
    expect(sorted.map((finding) => finding.id)).toEqual([
      'critical',
      'high-a',
      'high-b',
      'low',
    ]);
  });

  it('does not mutate its input', () => {
    const input = [view('low', 'a.ts', 1, 'low'), view('critical', 'b.ts', 1, 'critical')];
    const sorted = sortFindingViews(input);
    expect(input[0]?.id).toBe('low');
    expect(sorted[0]?.id).toBe('critical');
  });
});

describe('countFindingTiers', () => {
  it('counts each tier and the total', () => {
    const counts = countFindingTiers([
      view('1', 'a.ts', 1, 'critical'),
      view('2', 'a.ts', 2, 'high'),
      view('3', 'a.ts', 3, 'high'),
      view('4', 'a.ts', 4, 'low'),
    ]);
    expect(counts).toEqual({
      critical: 1,
      high: 2,
      medium: 0,
      low: 1,
      total: 4,
    });
  });
});
