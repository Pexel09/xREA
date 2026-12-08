import { z } from 'zod';
import { LOGIC_SYSTEM_PROMPT, renderPreviewText } from './ollama.js';
import type { PreviewPayload } from './preview.js';
import type { LlmProviderId } from './providers.js';

/**
 * Cloud chat request builders/parsers (OpenAI-compatible + Anthropic).
 * Pure functions — the bridge performs the HTTPS call with the key it
 * received over its stdin channel from the Rust shell (the key itself
 * comes from Windows Credential Manager and never touches the frontend).
 */

export interface OpenAiCompatibleRequest {
  model: string;
  messages: Array<{ role: string; content: string }>;
}

export function buildOpenAiCompatibleRequest(input: {
  model: string;
  payload: PreviewPayload;
}): OpenAiCompatibleRequest {
  return {
    model: input.model,
    messages: [
      { role: 'system', content: LOGIC_SYSTEM_PROMPT },
      { role: 'user', content: renderPreviewText(input.payload) },
    ],
  };
}

const openAiResponseSchema = z.object({
  choices: z.array(
    z.object({
      message: z.object({ content: z.string() }),
    }),
  ),
});

export function extractOpenAiText(raw: unknown): string {
  const parsed = openAiResponseSchema.parse(raw);
  const first = parsed.choices[0];
  if (first === undefined) {
    throw new Error('empty choices');
  }
  return first.message.content.trim();
}

export interface AnthropicRequest {
  model: string;
  max_tokens: number;
  system: string;
  messages: Array<{ role: string; content: string }>;
}

export function buildAnthropicRequest(input: {
  model: string;
  payload: PreviewPayload;
}): AnthropicRequest {
  return {
    model: input.model,
    max_tokens: 4096,
    system: LOGIC_SYSTEM_PROMPT,
    messages: [{ role: 'user', content: renderPreviewText(input.payload) }],
  };
}

const anthropicResponseSchema = z.object({
  content: z.array(
    z.object({
      type: z.string(),
      text: z.string().optional(),
    }),
  ),
});

export function extractAnthropicText(raw: unknown): string {
  const parsed = anthropicResponseSchema.parse(raw);
  return parsed.content
    .filter((block) => block.type === 'text' && block.text !== undefined)
    .map((block) => block.text ?? '')
    .join('')
    .trim();
}

const DEFAULT_BASE_URLS: Record<LlmProviderId, string> = {
  ollama: 'http://localhost:11434',
  openrouter: 'https://openrouter.ai/api/v1',
  anthropic: 'https://api.anthropic.com',
  openai: 'https://api.openai.com/v1',
};

const ENV_KEYS: Record<LlmProviderId, string> = {
  ollama: 'XREA_OLLAMA_BASE_URL',
  openrouter: 'XREA_OPENROUTER_BASE_URL',
  anthropic: 'XREA_ANTHROPIC_BASE_URL',
  openai: 'XREA_OPENAI_BASE_URL',
};

export function providerBaseUrl(
  providerId: LlmProviderId,
  env: Record<string, string | undefined> = process.env,
): string {
  const override = env[ENV_KEYS[providerId]];
  return override !== undefined && override.length > 0
    ? override
    : DEFAULT_BASE_URLS[providerId];
}
