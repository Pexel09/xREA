import { parseLogicFindingsText } from '../llm/ollama';
import type { LogicFinding } from '../llm/logicFinding';
import type { PreviewPayload } from '../llm/preview';
import { hashText } from '../results/fixPrompt';
import { riskTierOf } from '../results/findingView';
import type { FindingView } from '../results/findingView';

/**
 * Specialist-agent result handling. Agents run through the exact same
 * transport/consent/preview machinery as the logic pass, and their raw
 * replies go through the same grounding validation (file present in the
 * approved preview, line inside an excerpt) before becoming findings —
 * model output is untrusted by construction.
 *
 * Authority limits (approved design): the security agent is additive only
 * (it explains deterministic findings and adds newly spotted surface; it
 * never removes or downgrades gitleaks/semgrep findings). Architecture
 * findings arrive piggybacked on the logic pass (`kind: "architecture"`).
 * Agentic-quality findings carry the violated invariant verbatim.
 */

/** Parses + grounds an agent JSON reply against the approved preview. */
export function parseAgentFindingsText(
  text: string,
  payload: PreviewPayload,
): LogicFinding[] {
  return parseLogicFindingsText(text, payload);
}

function agentFindingId(prefix: string, finding: LogicFinding): string {
  const material = [
    finding.file,
    String(finding.line),
    finding.column === null ? '' : String(finding.column),
    finding.severity,
    finding.kind ?? '',
    finding.summary,
    finding.invariant ?? '',
  ].join('\u0000');
  return `${prefix}-${finding.file}-${finding.line}-${hashText(material)}`;
}

/** Security-agent finding: a vulnerability-category view with agent provenance. */
export function toSecurityFindingView(
  finding: LogicFinding,
  sourceLabel: string,
): FindingView {
  return {
    id: agentFindingId('agent-security', finding),
    category: 'vulnerability',
    severity: finding.severity,
    riskTier: riskTierOf({ category: 'vulnerability', severity: finding.severity }),
    sourceLabel: `${sourceLabel} security agent`,
    rule: 'llm.security-agent',
    title: finding.summary,
    explanation: finding.summary,
    file: finding.file,
    line: finding.line,
    column: finding.column,
  };
}

/** Agentic-quality finding: invariant category, medium tier floor, invariant attached. */
export function toInvariantFindingView(
  finding: LogicFinding,
  sourceLabel: string,
): FindingView {
  return {
    id: agentFindingId('agent-invariant', finding),
    category: 'invariant',
    severity: finding.severity,
    riskTier: riskTierOf({ category: 'invariant', severity: finding.severity }),
    sourceLabel: `${sourceLabel} agentic-quality agent`,
    rule: 'llm.agentic-quality',
    title: finding.summary,
    explanation: finding.summary,
    file: finding.file,
    line: finding.line,
    column: finding.column,
    invariant: finding.invariant,
  };
}
