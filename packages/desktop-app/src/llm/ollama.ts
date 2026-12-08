import { z } from 'zod';
import { logicFindingSchema } from './logicFinding';
import type { LogicFinding } from './logicFinding';
import type { PreviewPayload } from './preview';

/**
 * Ollama (local) request building and response parsing.
 *
 * Nothing in the Phase 5 UI calls these yet — model calls switch on only
 * after the consent flow is approved. The builder is pure (tests inject a
 * fake fetch), so the exact bytes that would be sent are reviewable first.
 */

export const OLLAMA_DEFAULT_BASE_URL = 'http://localhost:11434';

export const LOGIC_SYSTEM_PROMPT = [
  'You review short excerpts from a web project that a scanner flagged.',
  'Look for logic that would be easy to clone from the client bundle:',
  'exposed business rules, pricing logic, auth/session logic, or other',
  'reproducible behaviour.',
  'Reply with ONLY a JSON object of the form',
  '{"findings":[{"file":"<path>","line":<number>,"summary":"<one or two sentences>","severity":"high"|"medium"|"low"}]}.',
  'Use only files and line numbers shown in the excerpts. If nothing is',
  'exposed, reply {"findings":[]}. Do not rewrite the code.',
].join(' ');

export interface OllamaChatRequest {
  model: string;
  stream: false;
  messages: Array<{ role: string; content: string }>;
}

export function renderPreviewText(payload: PreviewPayload): string {
  const sections: string[] = [];
  for (const file of payload.files) {
    sections.push(`File: ${file.file}`);
    for (const excerpt of file.excerpts) {
      for (const line of excerpt.lines) {
        sections.push(`${line.lineNumber} | ${line.text}`);
      }
      sections.push('');
    }
  }
  return sections.join('\n').trim();
}

export function buildOllamaChatRequest(input: {
  model: string;
  payload: PreviewPayload;
}): OllamaChatRequest {
  return {
    model: input.model,
    stream: false,
    messages: [
      { role: 'system', content: LOGIC_SYSTEM_PROMPT },
      { role: 'user', content: renderPreviewText(input.payload) },
    ],
  };
}

const ollamaResponseSchema = z.object({
  message: z.object({
    content: z.string(),
  }),
});

export function parseOllamaChatResponse(raw: unknown): string {
  const parsed = ollamaResponseSchema.parse(raw);
  return parsed.message.content.trim();
}

export { toLogicFindingView } from './logicFinding';

const logicFindingsResponseSchema = z.object({
  findings: z.array(
    z.object({
      file: z.string().min(1),
      line: z.number().int().positive(),
      summary: z.string().min(1),
      severity: z.string().optional(),
    }),
  ),
});

/**
 * Parses model output into validated logic findings. Output that is not
 * JSON (optionally fenced) throws. Entries pointing outside the approved
 * preview (unknown file, or a line that was not in any excerpt) are dropped
 * instead of trusted; unknown severities fall back to `medium`.
 */
export function parseLogicFindingsText(
  text: string,
  payload: PreviewPayload,
): LogicFinding[] {
  const unfenced = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  const parsed = logicFindingsResponseSchema.parse(JSON.parse(unfenced) as unknown);

  const allowedLinesByFile = new Map<string, Set<number>>();
  for (const file of payload.files) {
    const allowed = new Set<number>();
    for (const excerpt of file.excerpts) {
      for (const line of excerpt.lines) {
        allowed.add(line.lineNumber);
      }
    }
    allowedLinesByFile.set(file.file, allowed);
  }

  const results: LogicFinding[] = [];
  for (const entry of parsed.findings) {
    const allowed = allowedLinesByFile.get(entry.file);
    if (allowed === undefined || !allowed.has(entry.line)) {
      continue;
    }
    const severity =
      entry.severity === 'high' || entry.severity === 'low'
        ? entry.severity
        : 'medium';
    const candidate: LogicFinding = logicFindingSchema.parse({
      file: entry.file,
      line: entry.line,
      column: null,
      severity,
      summary: entry.summary,
    });
    results.push(candidate);
    if (results.length >= 20) break;
  }
  return results;
}

type FetchFn = (
  input: string,
  init?: { signal?: AbortSignal },
) => Promise<{ ok: boolean }>;

export async function checkOllamaReachable(
  fetchFn: FetchFn = (input, init) => fetch(input, init),
  baseUrl: string = OLLAMA_DEFAULT_BASE_URL,
): Promise<boolean> {
  try {
    const response = await fetchFn(`${baseUrl}/api/tags`, {
      signal: AbortSignal.timeout(3000),
    });
    return response.ok;
  } catch {
    return false;
  }
}
