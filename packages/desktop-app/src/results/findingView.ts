import type { AnalysisItem, Severity } from '../analysis/reportModel';
import type { MockFinding } from '../mock/mockData';

/**
 * The shape every screen renders. Real analyzer items map 1:1 today; the
 * LLM pass (Phase 5) will add `logic` category items through the same view.
 */

export type FindingCategory = 'secret' | 'vulnerability' | 'logic';
export type FindingTone = 'critical' | 'warning' | 'notice';

export interface FindingView {
  id: string;
  category: FindingCategory;
  severity: Severity;
  sourceLabel: string;
  rule: string;
  title: string;
  explanation: string;
  file: string;
  line: number;
  column: number | null;
}

export function toFindingView(item: AnalysisItem): FindingView {
  return {
    id: item.id,
    category: item.kind,
    severity: item.severity,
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
