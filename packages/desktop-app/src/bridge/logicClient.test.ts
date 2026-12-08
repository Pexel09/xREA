import { describe, expect, it, vi } from 'vitest';
import { createMockLogicTransport, createTauriLogicTransport } from './logicClient';
import type { PreviewPayload } from '../llm/preview';

const payload: PreviewPayload = {
  files: [
    {
      file: 'src/features/billing/pricing.ts',
      excerpts: [
        {
          findingLines: [24],
          lines: [{ lineNumber: 24, text: 'if (plan.trialDays > 14) applyDiscount(0.3);', redacted: false }],
        },
      ],
    },
  ],
  findingsCount: 1,
  totalChars: 40,
  estimatedTokens: 10,
};

describe('createMockLogicTransport', () => {
  it('returns the mock logic findings that match the preview files', async () => {
    const transport = createMockLogicTransport();
    const findings = await transport.runLogicPass({
      providerId: 'ollama',
      model: 'llama3.1',
      payload,
    });

    expect(findings).toHaveLength(1);
    expect(findings[0]?.category).toBe('logic');
    expect(findings[0]?.file).toBe('src/features/billing/pricing.ts');
  });

  it('reports no cloud key in browser preview', async () => {
    const transport = createMockLogicTransport();

    await expect(transport.hasApiKey('openai')).resolves.toBe(false);
    await expect(transport.hasApiKey('ollama')).resolves.toBe(true);
  });
});

describe('createTauriLogicTransport', () => {
  it('invokes run_logic_pass and maps validated findings', async () => {
    const invokeFn = vi.fn().mockResolvedValue([
      {
        file: 'src/features/billing/pricing.ts',
        line: 24,
        column: null,
        severity: 'high',
        summary: 'Discount stacking is exposed.',
      },
    ]);
    const transport = createTauriLogicTransport(invokeFn);

    const findings = await transport.runLogicPass({
      providerId: 'ollama',
      model: 'llama3.1',
      payload,
    });

    expect(invokeFn).toHaveBeenCalledWith('run_logic_pass', {
      providerId: 'ollama',
      model: 'llama3.1',
      payload,
    });
    expect(findings[0]).toMatchObject({
      category: 'logic',
      title: 'Discount stacking is exposed.',
    });
  });

  it('rejects malformed bridge output', async () => {
    const transport = createTauriLogicTransport(
      vi.fn().mockResolvedValue([{ nope: true }]),
    );

    await expect(
      transport.runLogicPass({ providerId: 'ollama', model: 'llama3.1', payload }),
    ).rejects.toThrow();
  });
});
