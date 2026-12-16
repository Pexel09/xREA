import { z } from 'zod';
import { hashText } from '../results/fixPrompt';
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
  /** Piggybacked architecture anti-patterns from the logic pass. */
  kind: z.enum(['architecture']).optional(),
  /** Violated CLAUDE.md/AGENTS.md invariant (agentic-quality agent). */
  invariant: z.string().min(1).optional(),
});
export type LogicFinding = z.infer<typeof logicFindingSchema>;

export const logicFindingsSchema = z.array(logicFindingSchema);

export function toLogicFindingView(finding: LogicFinding, model: string): FindingView {
  const category = finding.kind === 'architecture' ? 'architecture' : 'logic';
  const material = [
    finding.file,
    String(finding.line),
    finding.column === null ? '' : String(finding.column),
    finding.severity,
    finding.kind ?? '',
    finding.summary,
    finding.invariant ?? '',
  ].join('\u0000');
  return {
    id:
      category === 'logic'
        ? `llm-${finding.file}-${finding.line}-${hashText(material)}`
        : `llm-${category}-${finding.file}-${finding.line}-${hashText(material)}`,
    category,
    severity: finding.severity,
    riskTier: riskTierOf({ category, severity: finding.severity }),
    sourceLabel: `Ollama (${model})`,
    rule: category === 'logic' ? 'llm.logic-pass' : 'llm.architecture',
    title: finding.summary,
    explanation: finding.summary,
    file: finding.file,
    line: finding.line,
    column: finding.column,
    invariant: finding.invariant,
  };
}
