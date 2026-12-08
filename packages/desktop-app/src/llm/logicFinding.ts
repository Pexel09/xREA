import { z } from 'zod';
import { riskTierOf } from '../results/findingView';
import type { FindingView } from '../results/findingView';

/**
 * Structured logic findings returned by a model pass. Model output is
 * untrusted: every entry is Zod-validated and cross-checked against the
 * approved preview (file present, line inside an excerpt) before it can
 * become a FindingView.
 */

export const logicFindingSchema = z.object({
  file: z.string().min(1),
  line: z.number().int().positive(),
  column: z.number().int().positive().nullable(),
  severity: z.enum(['high', 'medium', 'low']),
  summary: z.string().min(1),
});
export type LogicFinding = z.infer<typeof logicFindingSchema>;

export const logicFindingsSchema = z.array(logicFindingSchema);

export function toLogicFindingView(finding: LogicFinding, model: string): FindingView {
  return {
    id: `llm-${finding.file}-${finding.line}`,
    category: 'logic',
    severity: finding.severity,
    riskTier: riskTierOf({ category: 'logic', severity: finding.severity }),
    sourceLabel: `Ollama (${model})`,
    rule: 'llm.logic-pass',
    title: finding.summary,
    explanation: finding.summary,
    file: finding.file,
    line: finding.line,
    column: finding.column,
  };
}
