import { renderPreviewText } from '../llm/ollama';
import type { PreviewPayload } from '../llm/preview';
import type { FindingView } from '../results/findingView';

/**
 * Specialist-agent system prompts (user-approved wording) and the user-text
 * builders that ground them in the already-approved preview. Architecture
 * anti-pattern detection is not a separate prompt: it piggybacks on the
 * logic pass via the addendum in LOGIC_SYSTEM_PROMPT (llm/ollama.ts), so
 * the only specialist prompts here are security, agentic-quality, and the
 * LLM fix-prompt writer for novel findings.
 *
 * Standing rules baked into every prompt: untrusted model output is
 * validated and grounded to the preview before use; agents never rewrite
 * code; no prompt claims any protection makes code undetectable or
 * unanalysable — fix prompts ask for remediation, nothing more.
 */

export const SECURITY_SYSTEM_PROMPT = [
  'You are the security reviewer in xREA, an anti-reverse-engineering scanner.',
  'You receive scanner findings (title, rule, file, line) and short excerpts',
  'with secret lines already redacted — never try to recover redacted values.',
  'Confirm or dispute each finding from the excerpt alone, explain its impact',
  'in one or two sentences, and flag any additional exposed attack surface the',
  'excerpt proves (internal routes, debug endpoints, entitlement checks).',
  'Reply with ONLY a JSON object',
  '{"findings":[{"file":"<path>","line":<number>,"summary":"<1-2 sentences>","severity":"high"|"medium"|"low"}]}.',
  'Use only files and lines shown. Omit findings the excerpt does not support;',
  'add none the excerpt does not prove. Do not rewrite the code.',
].join(' ');

export const AGENTIC_QUALITY_SYSTEM_PROMPT = [
  'You are the agentic-quality reviewer in xREA.',
  'You receive (1) project invariants quoted verbatim from the project\'s',
  'CLAUDE.md/AGENTS.md and (2) short code excerpts. Flag only where excerpt',
  'code contradicts a quoted invariant.',
  'Reply with ONLY a JSON object',
  '{"findings":[{"file":"<path>","line":<number>,"summary":"<what contradicts which invariant>","severity":"medium","invariant":"<short verbatim invariant text>"}]}.',
  'Use only files/lines shown and invariants quoted; never invent an invariant.',
  'If no invariants are provided or nothing contradicts them, reply {"findings":[]}.',
  'Do not rewrite the code.',
].join(' ');

/**
 * Writes the paste-ready fix request for findings with no template shape
 * (logic leaks, architecture judgment calls, invariant violations). The
 * reply is prompt text for the user's own coding agent — xREA never
 * executes it.
 */
export const FIX_PROMPT_SYSTEM_PROMPT = [
  'You write a paste-ready fix request for an AI coding assistant (Claude Code',
  'or Codex) working in the same project.',
  'Given one scanner finding and the code excerpt around it, write a markdown',
  'fix request that includes: the finding (location, severity, explanation),',
  'the violated project invariant if one is quoted, and concrete scoped steps',
  'to fix it safely, ending with constraints (keep the change scoped; do not',
  'print or commit secret values; explain verification).',
  'Reply with ONLY the markdown fix request, starting with "# Fix Request".',
  'Do not invent file paths, APIs, or behaviour the excerpt does not show.',
].join(' ');

/** Project instruction files as read by the read-only context transport. */
export interface AgentContextFiles {
  claudeMd: string | null;
  agentsMd: string | null;
}

const REDACTED_MARKER = '… redacted (secret line) …';

/**
 * Redacts credential-looking values from project instruction text before
 * it is shown for review or sent to a model: values assigned to
 * secret-ish keys, bearer tokens, common provider token shapes, and
 * long mixed-case/digit token strings. Ordinary invariant prose (no
 * credential shape) is left untouched.
 */
export function redactInstructionText(text: string): string {
  return text
    .replace(
      /\b(api[\s_-]?key|apikey|secret|password|passwd|pwd|token|access[\s_-]?token|auth[\s_-]?token|authorization|private[\s_-]?key|client[\s_-]?secret)\b(\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;]+)/gi,
      (_match, key: string, separator: string) => `${key}${separator}${REDACTED_MARKER}`,
    )
    .replace(
      /\b(api[\s_-]?key|secret|password|token)\s+is\s+("[^"]*"|'[^']*'|[^\s,;]+)/gi,
      (_match, key: string) => `${key} is ${REDACTED_MARKER}`,
    )
    .replace(/(:\/\/[^/\s:@]+:)[^/\s@]+(@)/g, `$1${REDACTED_MARKER}$2`)
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, `Bearer ${REDACTED_MARKER}`)
    .replace(
      /\b(?:sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{8,}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})\b/g,
      REDACTED_MARKER,
    )
    .replace(
      /\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{24,}\b/g,
      REDACTED_MARKER,
    );
}

/** Redacted copy of the instruction files; the raw text never leaves the screen. */
export function redactedContextOf(context: AgentContextFiles): AgentContextFiles {
  return {
    claudeMd: context.claudeMd === null ? null : redactInstructionText(context.claudeMd),
    agentsMd: context.agentsMd === null ? null : redactInstructionText(context.agentsMd),
  };
}

export function invariantsTextOf(context: AgentContextFiles): string | null {
  const parts: string[] = [];
  if (context.claudeMd !== null && context.claudeMd.trim() !== '') {
    parts.push(`## CLAUDE.md\n${context.claudeMd.trim()}`);
  }
  if (context.agentsMd !== null && context.agentsMd.trim() !== '') {
    parts.push(`## AGENTS.md\n${context.agentsMd.trim()}`);
  }
  return parts.length === 0 ? null : parts.join('\n\n');
}

export function buildSecurityUserText(
  payload: PreviewPayload,
  findings: readonly FindingView[],
): string {
  const listed = findings
    .filter((f) => f.category === 'vulnerability')
    .map((f) => `- ${f.title} (${f.sourceLabel} · ${f.rule}) at ${f.file}:${f.line}`)
    .join('\n');
  return [
    'Scanner findings to review (non-secret):',
    listed === '' ? '(none)' : listed,
    '',
    'Excerpts (secret lines redacted):',
    renderPreviewText(payload),
  ].join('\n');
}

export function buildAgenticUserText(
  context: AgentContextFiles,
  payload: PreviewPayload,
): string {
  // Redact here as well as at preview time: raw instruction text must
  // never be the text sent to a model.
  const invariants = invariantsTextOf(redactedContextOf(context));
  return [
    'Project invariants (quoted verbatim):',
    invariants ?? '(none found in CLAUDE.md/AGENTS.md)',
    '',
    'Excerpts:',
    renderPreviewText(payload),
  ].join('\n');
}

export function buildFixPromptUserText(
  finding: FindingView,
  excerptText: string,
): string {
  const lines = [
    `Finding: ${finding.title}`,
    `Location: ${finding.file}:${finding.line}${finding.column === null ? '' : `:${finding.column}`}`,
    `Severity: ${finding.riskTier} (tool severity: ${finding.severity})`,
    `Source: ${finding.sourceLabel} · Rule: ${finding.rule}`,
    `Explanation: ${finding.explanation}`,
  ];
  if (finding.invariant !== undefined && finding.invariant !== '') {
    lines.push(`Violated invariant: ${finding.invariant}`);
  }
  if (finding.advisoryUrl !== undefined) {
    lines.push(`Advisory: ${finding.advisoryUrl}`);
  }
  lines.push('', 'Excerpt:', excerptText.trim() === '' ? '(excerpt unavailable)' : excerptText);
  return lines.join('\n');
}
