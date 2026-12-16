import { readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import {
  buildAnthropicRequest,
  buildAnthropicRequestFor,
  buildOpenAiCompatibleRequest,
  buildOpenAiCompatibleRequestFor,
  extractAnthropicText,
  extractOpenAiText,
  providerBaseUrl,
} from '../llm/cloud.js';
import {
  buildOllamaChatRequest,
  buildOllamaChatRequestFor,
  parseLogicFindingsText,
  parseOllamaChatResponse,
} from '../llm/ollama.js';
import { buildPreview, previewPayloadSchema } from '../llm/preview.js';
import type { PreviewPayload } from '../llm/preview.js';
import { updateAgentGuidance } from './agentGuidance.js';
import {
  buildConfigPreview,
  ProtectError,
  runProtect,
} from './protect.js';
import { ScanInputError, scanProject } from './scan.js';
import type { ScanProgressEvent } from './scan.js';
import {
  createFetchOsvTransport,
  osvFindingsToItems,
  parseExactDependencies,
  runOsvPrePass,
  type OsvTransport,
} from './osvDeps.js';
import {
  scanReportSchema,
  sortItems,
  summarizeItems,
} from './reportModel.js';
import type { ScanReport } from './reportModel.js';
import { z } from 'zod';

/**
 * Desktop bridge entrypoint — compiled to a sidecar executable
 * (`bun run build:bridge`) and spawned by the Tauri shell.
 *
 * Protocol: NDJSON on stdout, one JSON object per line:
 *   { "type": "progress", "event": <ScanProgressEvent> }
 *   { "type": "result",   "report": <ScanReport> }
 *   { "type": "error",    "code": "...", "message": "..." }
 * Exit codes: 0 = all tools ok · 2 = partial scan · 1 = invalid input.
 *
 * Usage: xrea-bridge <project-directory>
 */

type BridgeMessage =
  | { type: 'progress'; event: ScanProgressEvent }
  | { type: 'result'; report: ScanReport }
  | { type: 'error'; code: string; message: string };

function writeLine(message: BridgeMessage): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

/**
 * Writes sanitized diagnostics for an unexpected failure to stderr. The
 * NDJSON stdout protocol keeps only the generic message, and the
 * diagnostic itself never carries values: Zod failures contribute issue
 * paths/codes only (their messages embed received input, which may
 * include file contents or API keys), and other errors contribute the
 * name plus stack frames without the message line.
 */
function writeDiagnostic(context: string, error: unknown): void {
  let detail: string;
  const issues =
    error !== null && typeof error === 'object' && 'issues' in error
      ? (error as { issues?: unknown }).issues
      : undefined;
  if (Array.isArray(issues)) {
    const name = String((error as { name?: unknown }).name ?? 'ZodError');
    detail = `${name} ${issues
      .map((issue) => {
        const record = issue as { path?: unknown; code?: unknown };
        const path = Array.isArray(record.path)
          ? record.path.map((segment) => String(segment)).join('.')
          : '';
        return `${path.length > 0 ? path : '<root>'}: ${String(record.code ?? 'invalid')}`;
      })
      .join(', ')}`;
  } else if (error instanceof Error) {
    const frames = (error.stack ?? '')
      .split('\n')
      .slice(1, 5)
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .join(' | ');
    detail = `${error.name}${frames.length > 0 ? ` ${frames}` : ''}`;
  } else {
    detail = 'UnknownError';
  }
  try {
    process.stderr.write(`xrea-bridge ${context}: ${detail}\n`);
  } catch {
    // Diagnostics must never break the stdout protocol.
  }
}

/**
 * Reads a preview target file only when its resolved (symlink-free) path
 * stays inside the project root; anything else is treated as unreadable.
 */
function readLinesInsideRoot(root: string, file: string): string[] | null {
  try {
    const resolvedRoot = resolve(root);
    const candidate = resolve(resolvedRoot, file);
    const rel = relative(resolvedRoot, candidate);
    if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
    const realRoot = realpathSync(resolvedRoot);
    const realCandidate = realpathSync(candidate);
    const realRel = relative(realRoot, realCandidate);
    if (realRel === '..' || realRel.startsWith(`..${sep}`) || isAbsolute(realRel)) {
      return null;
    }
    return readFileSync(realCandidate, 'utf8').split(/\r?\n/);
  } catch {
    return null;
  }
}

function readJsonIfExists(path: string): unknown | null {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as unknown;
  } catch {
    return null;
  }
}

/**
 * OSV dependency pre-pass for a scan root: exact versions from
 * package-lock.json / package.json pins against the public OSV API. Opt in
 * with XREA_OSV=1 so ordinary scans stay local and make no outbound requests.
 * When enabled it fails open — a warning is appended and the local report
 * stands.
 */
export function osvEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.XREA_OSV === '1';
}

export interface OsvBridgeOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly transport?: OsvTransport;
}

export async function withOsvFindings(
  report: ScanReport,
  root: string,
  options: OsvBridgeOptions = {},
): Promise<ScanReport> {
  if (!osvEnabled(options.env)) return report;
  try {
    const resolved = resolve(root);
    const deps = parseExactDependencies(
      readJsonIfExists(resolve(resolved, 'package.json')),
      readJsonIfExists(resolve(resolved, 'package-lock.json')),
    );
    if (deps.length === 0) return report;
    const { findings, warning } = await runOsvPrePass(
      deps,
      options.transport ?? createFetchOsvTransport(),
    );
    const warnings = warning === null ? report.warnings : [...report.warnings, warning];
    if (findings.length === 0) {
      return warnings === report.warnings ? report : { ...report, warnings };
    }
    const items = sortItems([...report.items, ...osvFindingsToItems(findings)]);
    return scanReportSchema.parse({
      ...report,
      items,
      warnings,
      summary: summarizeItems(items, report.summary.filesScanned),
    });
  } catch {
    return {
      ...report,
      warnings: [
        ...report.warnings,
        'Dependency CVE check (OSV) did not complete. The rest of the scan is unaffected.',
      ],
    };
  }
}

export async function runBridge(args: string[]): Promise<number> {
  const root = args[0] ?? '.';

  try {
    const scanned = await scanProject(root, {
      onProgress: (event) => writeLine({ type: 'progress', event }),
    });
    const report = await withOsvFindings(scanned, root);
    writeLine({ type: 'result', report });
    return report.tools.every((tool) => tool.status === 'ok') ? 0 : 2;
  } catch (error) {
    if (error instanceof ScanInputError) {
      writeLine({ type: 'error', code: error.code, message: error.message });
      return 1;
    }
    writeDiagnostic('scan', error);
    writeLine({
      type: 'error',
      code: 'scan_failed',
      message: 'The scan failed unexpectedly.',
    });
    return 1;
  }
}

const previewRequestSchema = z.object({
  items: z.array(
    z.object({
      file: z.string().min(1),
      line: z.number().int().positive(),
      column: z.number().int().positive().nullable(),
      title: z.string(),
      category: z.enum([
        'secret',
        'vulnerability',
        'logic',
        'dependency',
        'architecture',
        'invariant',
      ]),
    }),
  ),
});

/**
 * Preview mode: `xrea-bridge preview <root>` reads one JSON line
 * (`{ items: PreviewFindingInput[] }`) from stdin and writes one JSON line
 * (`{ type: 'preview', payload }`) to stdout. Local file reads only —
 * nothing is sent to any model.
 */
export async function runPreview(args: string[]): Promise<number> {
  const root = args[0] ?? '.';
  try {
    const text = readFileSync(0, 'utf8');
    const request = previewRequestSchema.parse(JSON.parse(text) as unknown);
    const payload: PreviewPayload = buildPreview(request.items, {
      getLines: (file) => readLinesInsideRoot(root, file),
    });
    process.stdout.write(`${JSON.stringify({ type: 'preview', payload })}\n`);
    return 0;
  } catch (error) {
    writeDiagnostic('preview', error);
    process.stdout.write(
      `${JSON.stringify({
        type: 'error',
        code: 'preview_failed',
        message: 'The preview could not be built.',
      })}\n`,
    );
    return 1;
  }
}

const logicRequestSchema = z.object({
  providerId: z.enum(['ollama', 'openrouter', 'anthropic', 'openai']).default('ollama'),
  model: z.string().min(1),
  apiKey: z.string().optional(),
  payload: previewPayloadSchema,
});
type LogicRequest = z.infer<typeof logicRequestSchema>;

function writeError(code: string, message: string): number {
  process.stdout.write(`${JSON.stringify({ type: 'error', code, message })}\n`);
  return 1;
}

type LogicFetchOutcome =
  | { ok: true; content: string }
  | { ok: false; code: string; message: string };

const PROVIDER_LABELS: Record<LogicRequest['providerId'], string> = {
  ollama: 'Ollama',
  openrouter: 'OpenRouter',
  anthropic: 'Anthropic',
  openai: 'OpenAI',
};

interface ProviderCallInput {
  providerId: LogicRequest['providerId'];
  model: string;
  apiKey?: string;
  makeBody: () => unknown;
}

/** One provider chat call shared by the logic pass and specialist agents. */
async function callProvider(input: ProviderCallInput): Promise<LogicFetchOutcome> {
  const { providerId, model } = input;
  const baseUrl = providerBaseUrl(providerId);
  const label = PROVIDER_LABELS[providerId];

  let url: string;
  let headers: Record<string, string>;

  if (providerId === 'ollama') {
    url = `${baseUrl}/api/chat`;
    headers = { 'content-type': 'application/json' };
  } else if (providerId === 'anthropic') {
    if (input.apiKey === undefined || input.apiKey.length === 0) {
      return {
        ok: false,
        code: 'api_key_missing',
        message: `No API key configured for ${label}. Add one in Settings.`,
      };
    }
    url = `${baseUrl}/v1/messages`;
    headers = {
      'content-type': 'application/json',
      'x-api-key': input.apiKey,
      'anthropic-version': '2023-06-01',
    };
  } else {
    if (input.apiKey === undefined || input.apiKey.length === 0) {
      return {
        ok: false,
        code: 'api_key_missing',
        message: `No API key configured for ${label}. Add one in Settings.`,
      };
    }
    url = `${baseUrl}/chat/completions`;
    headers = {
      'content-type': 'application/json',
      authorization: `Bearer ${input.apiKey}`,
    };
  }
  const body = input.makeBody();

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(180_000),
    });
  } catch {
    return providerId === 'ollama'
      ? {
          ok: false,
          code: 'ollama_unreachable',
          message: `Ollama is not reachable at ${baseUrl}. Start it with ollama serve, then try again.`,
        }
      : {
          ok: false,
          code: 'provider_unreachable',
          message: `Could not reach ${label} at ${baseUrl}. Check the connection and try again.`,
        };
  }

  if (!response.ok) {
    return {
      ok: false,
      code: providerId === 'ollama' ? 'ollama_http' : 'provider_http',
      message: `${label} responded with HTTP ${response.status}.`,
    };
  }

  try {
    const data: unknown = await response.json();
    const content =
      providerId === 'ollama'
        ? parseOllamaChatResponse(data)
        : providerId === 'anthropic'
          ? extractAnthropicText(data)
          : extractOpenAiText(data);
    return { ok: true, content };
  } catch {
    return {
      ok: false,
      code: 'logic_parse_failed',
      message: 'The model response could not be read.',
    };
  }
}

function fetchLogicContent(request: LogicRequest): Promise<LogicFetchOutcome> {
  const { providerId, model, payload } = request;
  return callProvider({
    providerId,
    model,
    apiKey: request.apiKey,
    makeBody: () =>
      providerId === 'ollama'
        ? buildOllamaChatRequest({ model, payload })
        : providerId === 'anthropic'
          ? buildAnthropicRequest({ model, payload })
          : buildOpenAiCompatibleRequest({ model, payload }),
  });
}

const agentRequestSchema = z.object({
  providerId: z.enum(['ollama', 'openrouter', 'anthropic', 'openai']).default('ollama'),
  model: z.string().min(1).max(200),
  apiKey: z.string().optional(),
  system: z.string().min(1).max(8000),
  userText: z.string().min(1).max(120000),
});

/**
 * Agent mode: `xrea-bridge agent` reads `{ providerId, model, apiKey?,
 * system, userText }` from stdin — caller-built prompts already gated by
 * the UI's consent + preview flow — makes one provider call with exactly
 * that text, and writes `{ type: 'agent-result', text }` or an error
 * line. The raw text is returned unvalidated; callers parse/ground it.
 */
export async function runAgent(): Promise<number> {
  let request: z.infer<typeof agentRequestSchema>;
  try {
    const text = readFileSync(0, 'utf8');
    request = agentRequestSchema.parse(JSON.parse(text) as unknown);
  } catch (error) {
    writeDiagnostic('agent request', error);
    return writeError('agent_request', 'The agent request could not be read.');
  }

  const { providerId, model, system, userText } = request;
  const fetched = await callProvider({
    providerId,
    model,
    apiKey: request.apiKey,
    makeBody: () =>
      providerId === 'ollama'
        ? buildOllamaChatRequestFor({ model, system, userText })
        : providerId === 'anthropic'
          ? buildAnthropicRequestFor({ model, system, userText })
          : buildOpenAiCompatibleRequestFor({ model, system, userText }),
  });
  if (!fetched.ok) {
    return writeError(fetched.code, fetched.message);
  }
  process.stdout.write(`${JSON.stringify({ type: 'agent-result', text: fetched.content })}\n`);
  return 0;
}

const AGENT_CONTEXT_MAX_CHARS = 32000;

function readContextFile(root: string, name: string): string | null {
  const lines = readLinesInsideRoot(root, name);
  if (lines === null) return null;
  return lines.join('\n').slice(0, AGENT_CONTEXT_MAX_CHARS);
}

/**
 * Context mode: `xrea-bridge context <root>` writes the project's
 * CLAUDE.md/AGENTS.md invariants (inside-root reads only, capped) as one
 * JSON line. Read-only — there is no write path in this mode.
 */
export async function runContext(args: string[]): Promise<number> {
  const root = args[0] ?? '.';
  process.stdout.write(
    `${JSON.stringify({
      type: 'context',
      claudeMd: readContextFile(root, 'CLAUDE.md'),
      agentsMd: readContextFile(root, 'AGENTS.md'),
    })}\n`,
  );
  return 0;
}

/**
 * Logic mode: `xrea-bridge logic` reads `{ providerId, model, apiKey?,
 * payload }` from stdin, makes one call to the selected provider with
 * exactly that approved preview text, and writes
 * `{ type: 'logic-result', findings }` (validated and filtered to the
 * preview) or an `{ type: 'error', code, message }` line. Base URLs
 * default per provider and can be overridden with XREA_*_BASE_URL env
 * vars (used by tests with local fake servers). The API key arrives from
 * the Rust shell (Credential Manager) and is only used for the request.
 */
export async function runLogic(): Promise<number> {
  let request: LogicRequest;
  try {
    const text = readFileSync(0, 'utf8');
    request = logicRequestSchema.parse(JSON.parse(text) as unknown);
  } catch (error) {
    writeDiagnostic('logic request', error);
    return writeError('logic_request', 'The logic request could not be read.');
  }

  const fetched = await fetchLogicContent(request);
  if (!fetched.ok) {
    return writeError(fetched.code, fetched.message);
  }

  try {
    const findings = parseLogicFindingsText(fetched.content, request.payload);
    process.stdout.write(`${JSON.stringify({ type: 'logic-result', findings })}\n`);
    return 0;
  } catch (error) {
    writeDiagnostic('logic parse', error);
    return writeError(
      'logic_parse_failed',
      'The model response was not usable JSON. Try a stronger model.',
    );
  }
}

const protectRequestSchema = z.object({
  findings: z.array(z.object({ file: z.string().min(1) })).min(1),
  preset: z.enum(['light', 'balanced', 'aggressive']).default('balanced'),
  previewToken: z.string().optional(),
});

function protectRequestFromStdin(): {
  files: string[];
  preset: 'light' | 'balanced' | 'aggressive';
  previewToken?: string;
} {
  const text = readFileSync(0, 'utf8');
  const request = protectRequestSchema.parse(JSON.parse(text) as unknown);
  return {
    files: request.findings.map((finding) => finding.file),
    preset: request.preset,
    previewToken: request.previewToken,
  };
}

/**
 * Config-preview mode: `xrea-bridge config-preview <root>` reads
 * `{ findings: [{file}] }` from stdin and writes the proposed
 * shield.config.ts text (no writes) as one JSON line.
 */
export async function runConfigPreview(args: string[]): Promise<number> {
  const root = args[0] ?? '.';
  try {
    const { files, preset } = protectRequestFromStdin();
    const preview = await buildConfigPreview(root, files, preset);
    process.stdout.write(
      `${JSON.stringify({ type: 'config-preview', preview })}\n`,
    );
    return 0;
  } catch (error) {
    if (error instanceof ProtectError) {
      return writeError(error.code, error.message);
    }
    writeDiagnostic('config-preview', error);
    return writeError('config_preview_failed', 'The config preview could not be built.');
  }
}

/**
 * Protect mode: `xrea-bridge protect <root>` reads `{ findings: [{file}] }`
 * from stdin, writes the merged shield.config.ts (with backup), runs the
 * shared CLI build, and writes `{ type: 'protect-result', result }`.
 */
export async function runProtectMode(args: string[]): Promise<number> {
  const root = args[0] ?? '.';
  try {
    const { files, preset, previewToken } = protectRequestFromStdin();
    const result = await runProtect(root, files, preset, previewToken);
    // The protection itself already succeeded; guidance problems are
    // reported alongside the outcome, never turned into a failed pass.
    let guidanceFile: string | null = null;
    let guidanceCreated = false;
    let guidanceWarning: string | null = null;
    if (result.protectedFiles.length === 0) {
      // Empty coverage usually means the build could not report which
      // modules it transformed. Do not replace an existing rules section
      // with "no files were recorded".
      guidanceWarning =
        'No protected files were recorded by this build, so the agent guidance file was left unchanged.';
    } else {
      try {
        const guidance = updateAgentGuidance(root, {
          // Only files the build actually covered, not everything requested.
          protectedFiles: result.protectedFiles,
          configFile: result.configFile,
          buildId: result.build.buildId,
        });
        guidanceFile = guidance.file;
        guidanceCreated = guidance.created;
        guidanceWarning = guidance.warning;
      } catch (error) {
        guidanceWarning = `The agent guidance file could not be updated: ${
          error instanceof Error ? error.message : 'unknown error'
        }`;
      }
    }
    process.stdout.write(
      `${JSON.stringify({
        type: 'protect-result',
        result: {
          ...result,
          guidanceFile,
          guidanceCreated,
          guidanceWarning,
        },
      })}\n`,
    );
    return 0;
  } catch (error) {
    if (error instanceof ProtectError) {
      return writeError(error.code, error.message);
    }
    writeDiagnostic('protect', error);
    return writeError('protect_failed', 'Protection failed unexpectedly.');
  }
}

/**
 * Main guard that works both under `bun run bridgeMain.ts` (dev) and inside
 * the Bun-compiled sidecar executable, where argv[1] is the binary path.
 */
const entryPoint = process.argv[1] ?? '';
const isMain =
  entryPoint.endsWith('bridgeMain.ts') ||
  entryPoint.endsWith('bridgeMain.js') ||
  entryPoint.toLowerCase().includes('xrea-bridge');

if (isMain) {
  process.exitCode =
    process.argv[2] === 'preview'
      ? await runPreview(process.argv.slice(3))
      : process.argv[2] === 'logic'
        ? await runLogic()
        : process.argv[2] === 'agent'
          ? await runAgent()
          : process.argv[2] === 'context'
            ? await runContext(process.argv.slice(3))
            : process.argv[2] === 'config-preview'
              ? await runConfigPreview(process.argv.slice(3))
              : process.argv[2] === 'protect'
                ? await runProtectMode(process.argv.slice(3))
                : await runBridge(process.argv.slice(2));
}
