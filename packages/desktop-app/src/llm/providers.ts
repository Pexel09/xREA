export type LlmProviderId = 'ollama' | 'openrouter' | 'anthropic' | 'openai';
export type LlmProviderKind = 'local' | 'cloud';

export interface LlmProvider {
  id: LlmProviderId;
  name: string;
  kind: LlmProviderKind;
  endpointLabel: string;
  requiresApiKey: boolean;
  defaultModel: string;
  modelPlaceholder: string;
  retentionSummary: string;
  blurb: string;
}

/**
 * Provider catalogue for the Phase 5 consent flow. Ollama (local) is the
 * default and recommended path — zero network calls. Cloud providers are
 * listed so their retention terms can be reviewed *before* any opt-in;
 * no cloud call is wired until the consent UX is approved.
 * Retention wording is deliberately cautious: check the provider's current
 * policy at its site before enabling it.
 */
export const LLM_PROVIDERS: readonly LlmProvider[] = [
  {
    id: 'ollama',
    name: 'Ollama (local)',
    kind: 'local',
    endpointLabel: 'http://localhost:11434',
    requiresApiKey: false,
    defaultModel: 'llama3.1',
    modelPlaceholder: 'llama3.1, qwen2.5-coder, mistral…',
    retentionSummary:
      'Runs entirely on this device. Flagged excerpts never leave the machine.',
    blurb: 'Recommended. Works offline, no account, no API key.',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    kind: 'cloud',
    endpointLabel: 'https://openrouter.ai',
    requiresApiKey: true,
    defaultModel: '',
    modelPlaceholder: 'provider/model-name',
    retentionSummary:
      'OpenRouter forwards your request to the model provider you choose; that provider’s retention policy applies to what they receive.',
    blurb: 'One key for many models. Review the upstream provider per model.',
  },
  {
    id: 'anthropic',
    name: 'Claude API',
    kind: 'cloud',
    endpointLabel: 'https://api.anthropic.com',
    requiresApiKey: true,
    defaultModel: '',
    modelPlaceholder: 'claude model id',
    retentionSummary:
      'Anthropic’s API terms govern how request data is handled and retained. Review the current policy before enabling.',
    blurb: 'Direct Anthropic API access with your own key.',
  },
  {
    id: 'openai',
    name: 'OpenAI API',
    kind: 'cloud',
    endpointLabel: 'https://api.openai.com',
    requiresApiKey: true,
    defaultModel: '',
    modelPlaceholder: 'gpt model id',
    retentionSummary:
      'OpenAI’s API terms govern how request data is handled and retained. Review the current policy before enabling.',
    blurb: 'Direct OpenAI API access with your own key.',
  },
];

export function getProvider(id: string): LlmProvider | undefined {
  return LLM_PROVIDERS.find((provider) => provider.id === id);
}
