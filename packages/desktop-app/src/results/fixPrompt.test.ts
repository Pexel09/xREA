import { describe, expect, it } from 'vitest';
import {
  buildTemplateFixPrompt,
  findingSignature,
  hashText,
} from './fixPrompt';
import type { FindingView } from './findingView';

function view(overrides: Partial<FindingView> = {}): FindingView {
  return {
    id: 'f1',
    category: 'secret',
    severity: 'critical',
    riskTier: 'critical',
    sourceLabel: 'gitleaks',
    rule: 'generic-api-key',
    title: 'Generic API Key',
    explanation: 'Generic API Key',
    file: 'src/config.ts',
    line: 6,
    column: 4,
    ...overrides,
  };
}

describe('hashText / findingSignature', () => {
  it('hashes deterministically and changes with content', () => {
    expect(hashText('abc')).toBe(hashText('abc'));
    expect(hashText('abc')).not.toBe(hashText('abd'));
    expect(hashText('abc')).toMatch(/^[0-9a-f]{8}$/);
  });

  it('signature is stable and sensitive to location changes', () => {
    const a = findingSignature(view());
    expect(a).toBe(findingSignature(view()));
    expect(a).not.toBe(findingSignature(view({ line: 7 })));
    expect(a).not.toBe(findingSignature(view({ title: 'Other' })));
    expect(a).toMatch(/^fp-/);
  });
});

describe('buildTemplateFixPrompt', () => {
  it('builds a paste-ready secret prompt with location and rotation steps', () => {
    const prompt = buildTemplateFixPrompt(view())!;
    expect(prompt).not.toBeNull();
    expect(prompt).toContain('src/config.ts:6:4');
    expect(prompt).toContain('Critical');
    expect(prompt).toContain('gitleaks');
    expect(prompt).toContain('generic-api-key');
    expect(prompt.toLowerCase()).toContain('rotate');
    expect(prompt.toLowerCase()).toContain('server-side');
    expect(prompt).toContain('## Request');
    expect(prompt).toContain('## Constraints');
  });

  it('gives rule-aware guidance for eval findings', () => {
    const prompt = buildTemplateFixPrompt(
      view({
        category: 'vulnerability',
        sourceLabel: 'semgrep',
        rule: 'eval',
        title: 'eval() executes arbitrary code',
        severity: 'high',
        riskTier: 'high',
      }),
    )!;
    expect(prompt).toContain('eval');
    expect(prompt.toLowerCase()).toContain('remove eval');
  });

  it('builds a dependency upgrade prompt with the advisory URL', () => {
    const prompt = buildTemplateFixPrompt(
      view({
        category: 'dependency',
        sourceLabel: 'OSV',
        rule: 'CVE-2024-9999',
        title: 'widget 1.0.0 is affected by CVE-2024-9999',
        explanation: 'Prototype pollution in widget',
        file: 'package-lock.json',
        line: 1,
        column: null,
        advisoryUrl: 'https://github.com/advisories/GHSA-abcd-1234',
      }),
    )!;
    expect(prompt).not.toBeNull();
    expect(prompt).toContain('widget');
    expect(prompt).toContain('CVE-2024-9999');
    expect(prompt).toContain('https://github.com/advisories/GHSA-abcd-1234');
    expect(prompt.toLowerCase()).toContain('upgrade');
    expect(prompt.toLowerCase()).toContain('lockfile');
  });

  it('includes a violated invariant when the finding carries one', () => {
    const prompt = buildTemplateFixPrompt(
      view({ invariant: 'All API keys come from the server env' }),
    )!;
    expect(prompt).toContain('Violated invariant');
    expect(prompt).toContain('All API keys come from the server env');
  });

  it('returns null for logic findings (LLM-generated in the agents phase)', () => {
    expect(
      buildTemplateFixPrompt(view({ category: 'logic', riskTier: 'medium' })),
    ).toBeNull();
  });

  it('never claims undetectable/unbreakable protection', () => {
    for (const category of ['secret', 'vulnerability', 'dependency'] as const) {
      const prompt = buildTemplateFixPrompt(view({ category })) ?? '';
      expect(prompt.toLowerCase()).not.toContain('undetectable');
      expect(prompt.toLowerCase()).not.toContain('unbreakable');
      expect(prompt.toLowerCase()).not.toContain('no ai');
    }
  });
});
