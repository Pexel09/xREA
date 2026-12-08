import type { AnalysisItem, Severity } from '../analysis/reportModel';
import type { MockFinding } from '../mock/mockData';

/**
 * The shape every screen renders. Real analyzer items map 1:1 today; logic
 * findings from the LLM pass come through the same view.
 */

export type FindingCategory = 'secret' | 'vulnerability' | 'logic';
export type FindingTone = 'critical' | 'warning' | 'notice';

/**
 * Four decision tiers, in the order they must be surfaced. The tier is
 * derived from the finding's source category and the reporting tool's own
 * severity: credentials are always critical, logic leaks are at least
 * medium, and a vulnerability's tool severity decides high/medium/low.
 */
export type RiskTier = 'critical' | 'high' | 'medium' | 'low';

export const RISK_TIERS: readonly RiskTier[] = [
  'critical',
  'high',
  'medium',
  'low',
];

const TIER_RANK: Record<RiskTier, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export interface FindingView {
  id: string;
  category: FindingCategory;
  severity: Severity;
  riskTier: RiskTier;
  sourceLabel: string;
  rule: string;
  title: string;
  explanation: string;
  file: string;
  line: number;
  column: number | null;
}

export function riskTierOf(input: {
  category: FindingCategory;
  severity: Severity;
}): RiskTier {
  if (input.category === 'secret') return 'critical';
  // Logic findings are at least medium: a low/info model severity must not
  // demote them below the documented floor.
  if (input.category === 'logic') return 'medium';
  if (input.severity === 'critical' || input.severity === 'high') {
    return 'high';
  }
  if (input.severity === 'medium') return 'medium';
  return 'low';
}

export function toFindingView(item: AnalysisItem): FindingView {
  return {
    id: item.id,
    category: item.kind,
    severity: item.severity,
    riskTier: riskTierOf({ category: item.kind, severity: item.severity }),
    sourceLabel: item.tool,
    rule: item.rule,
    title: item.title,
    explanation: item.title,
    file: item.file,
    line: item.line,
    column: item.column,
  };
}

export function mockToFindingView(finding: MockFinding): FindingView {
  return {
    id: finding.id,
    category: finding.category,
    severity: finding.severity,
    riskTier: riskTierOf({
      category: finding.category,
      severity: finding.severity,
    }),
    sourceLabel: finding.source === 'llm' ? 'Local model pass (mock)' : finding.source,
    rule: finding.rule,
    title: finding.title,
    explanation: finding.explanation,
    file: finding.file,
    line: finding.line,
    column: finding.column,
  };
}

export function categoryTone(category: FindingCategory): FindingTone {
  if (category === 'secret') return 'critical';
  if (category === 'vulnerability') return 'warning';
  return 'notice';
}

/** Stable order for every finding list: tier first, then location. */
export function compareFindingViews(a: FindingView, b: FindingView): number {
  const tierDelta = TIER_RANK[a.riskTier] - TIER_RANK[b.riskTier];
  if (tierDelta !== 0) return tierDelta;
  if (a.file !== b.file) return a.file < b.file ? -1 : 1;
  if (a.line !== b.line) return a.line - b.line;
  const columnDelta = (a.column ?? 0) - (b.column ?? 0);
  if (columnDelta !== 0) return columnDelta;
  if (a.rule !== b.rule) return a.rule < b.rule ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function sortFindingViews(
  findings: readonly FindingView[],
): FindingView[] {
  return [...findings].sort(compareFindingViews);
}

export interface FindingTierCounts {
  critical: number;
  high: number;
  medium: number;
  low: number;
  total: number;
}

export function countFindingTiers(
  findings: readonly Pick<FindingView, 'riskTier'>[],
): FindingTierCounts {
  const counts: FindingTierCounts = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    total: findings.length,
  };
  for (const finding of findings) {
    counts[finding.riskTier] += 1;
  }
  return counts;
}

export interface FindingCategoryCounts {
  secrets: number;
  vulnerabilities: number;
  logicFlags: number;
  total: number;
}

export function countFindingViews(findings: readonly FindingView[]): FindingCategoryCounts {
  const counts: FindingCategoryCounts = {
    secrets: 0,
    vulnerabilities: 0,
    logicFlags: 0,
    total: findings.length,
  };
  for (const finding of findings) {
    if (finding.category === 'secret') counts.secrets += 1;
    else if (finding.category === 'vulnerability') counts.vulnerabilities += 1;
    else counts.logicFlags += 1;
  }
  return counts;
}
