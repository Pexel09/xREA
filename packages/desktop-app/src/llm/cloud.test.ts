import { describe, expect, it } from 'vitest';
import {
  buildAnthropicRequest,
  buildOpenAiCompatibleRequest,
  extractAnthropicText,
  extractOpenAiText,
  providerBaseUrl,
} from './cloud';
import type { PreviewPayload } from './preview';

const payload: PreviewPayload = {
  files: [
    {
      file: 'src/pricing.ts',
      excerpts: [
        {
          findingLines: [24],
          lines: [{ lineNumber: 24, text: 'applyDiscount(0.3);', redacted: false }],
        },
      ],
    },
  ],
  findingsCount: 1,
  totalChars: 18,
  estimatedTokens: 5,
};

describe('buildOpenAiCompatibleRequest', () => {
  it('builds a chat completions body with auth-ready messages', () => {
    const request = buildOpenAiCompatibleRequest({ model: 'gpt-x', payload });

    expect(request.model).toBe('gpt-x');
    expect(request.messages[1]?.content).toContain('applyDiscount(0.3);');
  });

  it('extracts assistant text from the response shape', () => {
    expect(
      extractOpenAiText({
        choices: [{ message: { role: 'assistant', content: ' {"findings":[]} ' } }],
      }),
    ).toBe('{"findings":[]}');
    expect(() => extractOpenAiText({ choices: [] })).toThrow();
  });
});

describe('buildAnthropicRequest', () => {
  it('separates system from messages and caps output tokens', () => {
    const request = buildAnthropicRequest({ model: 'claude-x', payload });

    expect(request.model).toBe('claude-x');
    expect(request.max_tokens).toBeGreaterThan(0);
    expect(request.system).toContain('JSON');
    expect(request.messages[0]?.content).toContain('applyDiscount(0.3);');
  });

  it('joins text blocks from the response', () => {
    expect(
      extractAnthropicText({
        content: [
          { type: 'text', text: '{"findings":' },
          { type: 'text', text: '[]}' },
        ],
      }),
    ).toBe('{"findings":[]}');
  });
});

describe('providerBaseUrl', () => {
  it('defaults per provider and honors env overrides', () => {
    expect(providerBaseUrl('openai', {})).toBe('https://api.openai.com/v1');
    expect(
      providerBaseUrl('anthropic', { XREA_ANTHROPIC_BASE_URL: 'http://127.0.0.1:9' }),
    ).toBe('http://127.0.0.1:9');
  });
});
