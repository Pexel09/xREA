import { describe, expect, it } from 'vitest';
import { LLM_PROVIDERS, getProvider } from './providers';

describe('LLM_PROVIDERS', () => {
  it('defaults to the local Ollama provider', () => {
    expect(LLM_PROVIDERS[0]?.id).toBe('ollama');
    expect(getProvider('ollama')?.kind).toBe('local');
  });

  it('marks every cloud provider as requiring an API key', () => {
    for (const provider of LLM_PROVIDERS.filter((p) => p.kind === 'cloud')) {
      expect(provider.requiresApiKey).toBe(true);
      expect(provider.retentionSummary.length).toBeGreaterThan(20);
    }
    expect(getProvider('ollama')?.requiresApiKey).toBe(false);
  });

  it('returns undefined for unknown providers', () => {
    expect(getProvider('nope')).toBeUndefined();
  });
});
