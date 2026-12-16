import { describe, expect, it } from 'vitest';
import {
  parseAgentFindingsText,
  toInvariantFindingView,
  toSecurityFindingView,
} from './agentFindings';
import {
  AGENTIC_QUALITY_SYSTEM_PROMPT,
  FIX_PROMPT_SYSTEM_PROMPT,
  SECURITY_SYSTEM_PROMPT,
  buildAgenticUserText,
  buildFixPromptUserText,
  buildSecurityUserText,
} from './prompts';
import { LOGIC_SYSTEM_PROMPT } from '../llm/ollama';
import { toLogicFindingView } from '../llm/logicFinding';
import type { PreviewPayload } from '../llm/preview';
import type { FindingView } from '../results/findingView';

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

describe('approved agent prompts', () => {
  it('security prompt is additive-only and redaction-aware', () => {
    expect(SECURITY_SYSTEM_PROMPT).toContain('never try to recover redacted values');
    expect(SECURITY_SYSTEM_PROMPT).toContain('Omit findings the excerpt does not support');
    expect(SECURITY_SYSTEM_PROMPT).toContain('Do not rewrite the code');
  });

  it('agentic-quality prompt only flags quoted invariants', () => {
    expect(AGENTIC_QUALITY_SYSTEM_PROMPT).toContain('never invent an invariant');
    expect(AGENTIC_QUALITY_SYSTEM_PROMPT).toContain('CLAUDE.md/AGENTS.md');
    expect(AGENTIC_QUALITY_SYSTEM_PROMPT).toContain('Do not rewrite the code');
  });

  it('logic prompt carries the architecture piggyback addendum', () => {
    expect(LOGIC_SYSTEM_PROMPT).toContain('N+1');
    expect(LOGIC_SYSTEM_PROMPT).toContain('"kind":"architecture"');
    expect(LOGIC_SYSTEM_PROMPT).toContain('Absence of evidence in an excerpt is not a finding');
  });

  it('no prompt uses banned undetectable/unbreakable language', () => {
    for (const prompt of [
      SECURITY_SYSTEM_PROMPT,
      AGENTIC_QUALITY_SYSTEM_PROMPT,
      FIX_PROMPT_SYSTEM_PROMPT,
      LOGIC_SYSTEM_PROMPT,
    ]) {
      const lower = prompt.toLowerCase();
      expect(lower).not.toContain('undetectable');
      expect(lower).not.toContain('unbreakable');
      expect(lower).not.toContain('no ai');
      expect(lower).not.toContain('cannot be understood');
    }
  });

  it('user text builders ground output in the preview', () => {
    const finding: FindingView = {
      id: 'x',
      category: 'logic',
      severity: 'high',
      riskTier: 'high',
      sourceLabel: 'Ollama (llama3.1)',
      rule: 'llm.logic-pass',
      title: 'Discount rules exposed.',
      explanation: 'Discount rules exposed.',
      file: 'src/pricing.ts',
      line: 24,
      column: null,
    };
    expect(buildSecurityUserText(payload, [finding])).toContain('src/pricing.ts');
    expect(buildAgenticUserText({ claudeMd: 'INVARIANT-TEXT', agentsMd: null }, payload)).toContain(
      'INVARIANT-TEXT',
    );
    expect(buildFixPromptUserText(finding, 'excerpt-line')).toContain('excerpt-line');
    expect(buildFixPromptUserText(finding, '')).toContain('Discount rules exposed.');
  });
});

describe('parseAgentFindingsText', () => {
  it('keeps grounded findings and drops hallucinated locations', () => {
    const text = JSON.stringify({
      findings: [
        { file: 'src/pricing.ts', line: 24, summary: 'Confirmed.', severity: 'high' },
        { file: 'src/pricing.ts', line: 999, summary: 'Hallucinated.', severity: 'low' },
      ],
    });
    const findings = parseAgentFindingsText(text, payload);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.summary).toBe('Confirmed.');
  });

  it('preserves the invariant field for agentic-quality findings', () => {
    const text = JSON.stringify({
      findings: [
        {
          file: 'src/pricing.ts',
          line: 24,
          summary: 'Calls external API directly, violating the server-only rule.',
          severity: 'medium',
          invariant: 'All external API calls go through the server',
        },
      ],
    });
    const findings = parseAgentFindingsText(text, payload);
    expect(findings[0]?.invariant).toBe('All external API calls go through the server');
  });

  it('preserves architecture kind from the piggybacked logic pass', () => {
    const text = JSON.stringify({
      findings: [
        {
          file: 'src/pricing.ts',
          line: 24,
          summary: 'Architecture: query inside a loop over plans.',
          severity: 'medium',
          kind: 'architecture',
        },
      ],
    });
    const findings = parseAgentFindingsText(text, payload);
    expect(findings[0]?.kind).toBe('architecture');
  });
});

describe('agent finding views', () => {
  const base = {
    file: 'src/pricing.ts',
    line: 24,
    column: null,
    severity: 'high' as const,
    summary: 'Confirmed exposed route.',
  };

  it('security findings map to vulnerability category with agent source label', () => {
    const view = toSecurityFindingView(base, 'Ollama (llama3.1)');
    expect(view.category).toBe('vulnerability');
    expect(view.riskTier).toBe('high');
    expect(view.sourceLabel).toBe('Ollama (llama3.1) security agent');
    expect(view.rule).toBe('llm.security-agent');
  });

  it('invariant findings carry the invariant and floor at medium tier', () => {
    const view = toInvariantFindingView(
      { ...base, severity: 'low', invariant: 'Server-only external calls' },
      'Ollama (llama3.1)',
    );
    expect(view.category).toBe('invariant');
    expect(view.riskTier).toBe('medium');
    expect(view.invariant).toBe('Server-only external calls');
    expect(view.rule).toBe('llm.agentic-quality');
  });

  it('architecture logic findings map to the architecture category', () => {
    const view = toLogicFindingView(
      { ...base, severity: 'medium', kind: 'architecture' },
      'llama3.1',
    );
    expect(view.category).toBe('architecture');
    expect(view.riskTier).toBe('medium');
    expect(view.id).toContain('architecture');
  });

  it('gives distinct findings on the same file and line distinct stable ids', () => {
    const securityA = toSecurityFindingView({ ...base, summary: 'First issue.' }, 'Ollama (llama3.1)');
    const securityB = toSecurityFindingView({ ...base, summary: 'Second issue.' }, 'Ollama (llama3.1)');
    expect(securityA.id).not.toBe(securityB.id);
    expect(
      toSecurityFindingView({ ...base, summary: 'First issue.' }, 'Ollama (llama3.1)').id,
    ).toBe(securityA.id);

    const invariantA = toInvariantFindingView(
      { ...base, summary: 'Same summary.', invariant: 'Rule one' },
      'Ollama (llama3.1)',
    );
    const invariantB = toInvariantFindingView(
      { ...base, summary: 'Same summary.', invariant: 'Rule two' },
      'Ollama (llama3.1)',
    );
    expect(invariantA.id).not.toBe(invariantB.id);

    const logicA = toLogicFindingView({ ...base, severity: 'medium', summary: 'First.' }, 'llama3.1');
    const logicB = toLogicFindingView({ ...base, severity: 'medium', summary: 'Second.' }, 'llama3.1');
    expect(logicA.id).not.toBe(logicB.id);
  });
});
