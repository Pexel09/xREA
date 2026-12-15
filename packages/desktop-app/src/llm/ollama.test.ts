import { describe, expect, it, vi } from 'vitest';
import {
  buildOllamaChatRequest,
  checkOllamaReachable,
  parseOllamaChatResponse,
} from './ollama';
import type { PreviewPayload } from './preview';

const payload: PreviewPayload = {
  files: [
    {
      file: 'src/unsafe.ts',
      excerpts: [
        {
          findingLines: [2],
          lines: [{ lineNumber: 2, text: 'return eval(input);', redacted: false }],
        },
      ],
    },
  ],
  findingsCount: 1,
  totalChars: 21,
  estimatedTokens: 6,
};

describe('buildOllamaChatRequest', () => {
  it('builds a non-streaming chat request containing only the preview', () => {
    const request = buildOllamaChatRequest({ model: 'llama3.1', payload });

    expect(request.model).toBe('llama3.1');
    expect(request.stream).toBe(false);
    expect(request.messages[0]?.role).toBe('system');
    expect(request.messages[1]?.content).toContain('src/unsafe.ts');
    expect(request.messages[1]?.content).toContain('return eval(input);');
  });
});

describe('parseOllamaChatResponse', () => {
  it('extracts the assistant content', () => {
    expect(
      parseOllamaChatResponse({ message: { role: 'assistant', content: ' findings ' } }),
    ).toBe('findings');
  });

  it('rejects unexpected shapes', () => {
    expect(() => parseOllamaChatResponse({})).toThrow();
    expect(() => parseOllamaChatResponse(null)).toThrow();
  });
});

describe('checkOllamaReachable', () => {
  it('is true only on an ok response', async () => {
    const okFetch = vi.fn().mockResolvedValue({ ok: true });
    const badFetch = vi.fn().mockResolvedValue({ ok: false });
    const throwingFetch = vi.fn().mockRejectedValue(new Error('refused'));

    await expect(checkOllamaReachable(okFetch)).resolves.toBe(true);
    await expect(checkOllamaReachable(badFetch)).resolves.toBe(false);
    await expect(checkOllamaReachable(throwingFetch)).resolves.toBe(false);
    expect(okFetch).toHaveBeenCalledWith(
      'http://localhost:11434/api/tags',
      expect.anything(),
    );
  });
});
