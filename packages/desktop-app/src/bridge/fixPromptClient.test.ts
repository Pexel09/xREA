import { describe, expect, it, vi } from 'vitest';
import {
  createMemoryFixPromptStore,
  resolveFixPrompt,
} from './fixPromptClient';
import type { PreviewTransport } from './previewClient';
import type { FindingView } from '../results/findingView';

function view(overrides: Partial<FindingView> = {}): FindingView {
  return {
    id: 'f1',
    category: 'vulnerability',
    severity: 'high',
    riskTier: 'high',
    sourceLabel: 'semgrep',
    rule: 'eval',
    title: 'eval() executes arbitrary code',
    explanation: 'eval() executes arbitrary code',
    file: 'src/export.ts',
    line: 42,
    column: 14,
    ...overrides,
  };
}

function previewWithText(text: string): PreviewTransport {
  return {
    dataSource: 'mock',
    buildPreview: vi.fn(async () => ({
      files: [
        {
          file: 'src/export.ts',
          excerpts: [
            {
              findingLines: [42],
              lines: [{ lineNumber: 42, text, redacted: false }],
            },
          ],
        },
      ],
      findingsCount: 1,
      totalChars: text.length,
      estimatedTokens: 1,
    })),
  } as PreviewTransport;
}

describe('memory fix prompt store', () => {
  it('round-trips entries by signature + file hash', async () => {
    const store = createMemoryFixPromptStore();
    await store.put({
      findingId: 'fp-1',
      promptText: 'prompt',
      generatedBy: 'template',
      fileHash: 'abc12345',
      createdAt: '2026-12-14T00:00:00.000Z',
    });
    expect(await store.get('fp-1', 'abc12345')).toBe('prompt');
    expect(await store.get('fp-1', 'other')).toBeNull();
    expect(await store.get('fp-2', 'abc12345')).toBeNull();
  });
});

describe('resolveFixPrompt', () => {
  it('returns the template directly without reading preview context or the cache', async () => {
    const store = createMemoryFixPromptStore();
    const put = vi.spyOn(store, 'put');
    const get = vi.spyOn(store, 'get');
    const buildPreview = vi.fn(async () => ({
      files: [],
      findingsCount: 0,
      totalChars: 0,
      estimatedTokens: 0,
    }));
    const preview = { dataSource: 'mock', buildPreview } as unknown as PreviewTransport;

    const first = await resolveFixPrompt(view(), {
      store,
      previewTransport: preview,
      previewRoot: null,
    });
    const second = await resolveFixPrompt(view(), {
      store,
      previewTransport: preview,
      previewRoot: null,
    });

    expect(first).not.toBeNull();
    expect(first).toContain('src/export.ts:42:14');
    expect(second).toBe(first);
    expect(buildPreview).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
  });

  it('regenerates an LLM prompt when the file content hash changes', async () => {
    const store = createMemoryFixPromptStore();
    const put = vi.spyOn(store, 'put');
    const logic = view({ category: 'logic', riskTier: 'medium' });
    const generateLlmPrompt = vi.fn(async ({ excerptText }: { excerptText: string }) =>
      excerptText.includes('other') ? 'prompt for other' : 'prompt for input',
    ) as never;

    await resolveFixPrompt(logic, {
      store,
      previewTransport: previewWithText('return eval(input);'),
      previewRoot: null,
      generateLlmPrompt,
    });
    await resolveFixPrompt(logic, {
      store,
      previewTransport: previewWithText('return eval(other);'),
      previewRoot: null,
      generateLlmPrompt,
    });

    expect(put).toHaveBeenCalledTimes(2);
    expect(put.mock.calls[1]?.[0].fileHash).not.toBe(put.mock.calls[0]?.[0].fileHash);
  });

  it('returns null for logic findings without persisting anything', async () => {
    const store = createMemoryFixPromptStore();
    const put = vi.spyOn(store, 'put');
    const result = await resolveFixPrompt(
      view({ category: 'logic', riskTier: 'medium' }),
      { store, previewTransport: previewWithText('x'), previewRoot: null },
    );
    expect(result).toBeNull();
    expect(put).not.toHaveBeenCalled();
  });

  it('generates an LLM prompt for logic findings when a generator is wired', async () => {
    const store = createMemoryFixPromptStore();
    const put = vi.spyOn(store, 'put');
    const generateLlmPrompt = vi
      .fn()
      .mockResolvedValue('# Fix Request (llm)\n\nHide the pricing logic server-side.');
    const logic = view({ category: 'logic', riskTier: 'medium' });

    const first = await resolveFixPrompt(logic, {
      store,
      previewTransport: previewWithText('if (plan.trialDays > 14) applyDiscount(0.3);'),
      previewRoot: null,
      generateLlmPrompt,
    });
    const second = await resolveFixPrompt(logic, {
      store,
      previewTransport: previewWithText('if (plan.trialDays > 14) applyDiscount(0.3);'),
      previewRoot: null,
      generateLlmPrompt,
    });

    expect(first).toContain('Hide the pricing logic server-side');
    expect(second).toBe(first);
    expect(generateLlmPrompt).toHaveBeenCalledTimes(1);
    expect(generateLlmPrompt.mock.calls[0]?.[0]).toMatchObject({
      finding: expect.objectContaining({ category: 'logic' }),
    });
    expect(generateLlmPrompt.mock.calls[0]?.[0].excerptText).toContain('applyDiscount');
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0]?.[0]).toMatchObject({ generatedBy: 'llm' });
  });

  it('still prefers the template over LLM generation for templated findings', async () => {
    const store = createMemoryFixPromptStore();
    const generateLlmPrompt = vi.fn().mockResolvedValue('llm text');
    const prompt = await resolveFixPrompt(view(), {
      store,
      previewTransport: previewWithText('return eval(input);'),
      previewRoot: null,
      generateLlmPrompt,
    });
    expect(prompt).toContain('eval');
    expect(generateLlmPrompt).not.toHaveBeenCalled();
  });

  it('falls back to a signature hash when the preview cannot be built', async () => {
    const store = createMemoryFixPromptStore();
    const preview: PreviewTransport = {
      dataSource: 'mock',
      buildPreview: vi.fn(async () => {
        throw new Error('unreadable');
      }),
    };
    const prompt = await resolveFixPrompt(view(), {
      store,
      previewTransport: preview,
      previewRoot: null,
    });
    expect(prompt).toContain('src/export.ts:42:14');
    const again = await resolveFixPrompt(view(), {
      store,
      previewTransport: preview,
      previewRoot: null,
    });
    expect(again).toBe(prompt);
  });
});
