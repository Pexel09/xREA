import Database from '@tauri-apps/plugin-sql';
import { z } from 'zod';
import { hasTauriInternals } from './appVersion';
import type { PreviewTransport } from './previewClient';
import {
  buildTemplateFixPrompt,
  findingSignature,
  hashText,
} from '../results/fixPrompt';
import type { FindingView } from '../results/findingView';

/**
 * Fix-prompt cache: generated prompts keyed by (finding signature, file
 * content hash) so a prompt is regenerated only when the underlying file
 * actually changes. Desktop persists in SQLite (`fix_prompts`, migration
 * 003); browser preview keeps an in-memory map for the session.
 *
 * The file hash is taken over the same excerpts the LLM preview would
 * show (secret lines already redacted there), read through the existing
 * preview transport — no new file-read path. For secret findings that
 * means rotating the secret value alone does not change the hash; the
 * prompt for a secret never contains the value, so nothing is stale.
 */

export type FixPromptGeneratedBy = 'template' | 'llm';

export interface FixPromptCacheEntry {
  findingId: string;
  promptText: string;
  generatedBy: FixPromptGeneratedBy;
  fileHash: string;
  createdAt: string;
}

export interface FixPromptStore {
  dataSource: 'sqlite' | 'memory';
  get: (findingId: string, fileHash: string) => Promise<string | null>;
  put: (entry: FixPromptCacheEntry) => Promise<void>;
}

export function createMemoryFixPromptStore(): FixPromptStore {
  const entries = new Map<string, string>();
  const keyOf = (findingId: string, fileHash: string) => `${findingId}|${fileHash}`;
  return {
    dataSource: 'memory',
    async get(findingId, fileHash) {
      return entries.get(keyOf(findingId, fileHash)) ?? null;
    },
    async put(entry) {
      entries.set(keyOf(entry.findingId, entry.fileHash), entry.promptText);
    },
  };
}

const DATABASE_URL = 'sqlite:xrea.db';

let databasePromise: Promise<Database> | null = null;

function database(): Promise<Database> {
  if (databasePromise === null) {
    databasePromise = Database.load(DATABASE_URL).catch((error: unknown) => {
      databasePromise = null;
      throw error;
    });
  }
  return databasePromise;
}

const promptRowSchema = z.object({
  prompt_text: z.string(),
});

export function createSqliteFixPromptStore(): FixPromptStore {
  return {
    dataSource: 'sqlite',
    async get(findingId, fileHash) {
      const db = await database();
      const rows = await db.select<unknown[]>(
        'SELECT prompt_text FROM fix_prompts WHERE finding_id = $1 AND file_hash = $2 LIMIT 1',
        [findingId, fileHash],
      );
      const row = rows[0];
      return row === undefined ? null : promptRowSchema.parse(row).prompt_text;
    },
    async put(entry) {
      const db = await database();
      await db.execute(
        `INSERT INTO fix_prompts (finding_id, prompt_text, generated_by, file_hash, created_at)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT(finding_id, file_hash) DO UPDATE SET
           prompt_text = excluded.prompt_text,
           generated_by = excluded.generated_by,
           created_at = excluded.created_at`,
        [
          entry.findingId,
          entry.promptText,
          entry.generatedBy,
          entry.fileHash,
          entry.createdAt,
        ],
      );
    },
  };
}

export function createFixPromptStore(): FixPromptStore {
  const inTauri =
    typeof window !== 'undefined' && hasTauriInternals(window);
  return inTauri ? createSqliteFixPromptStore() : createMemoryFixPromptStore();
}

export interface FixPromptSource {
  /**
   * Resolves the fix prompt for a finding: cached prompt when the file is
   * unchanged, freshly generated (and cached) otherwise. Templates for
   * known shapes; LLM generation (when wired and consented) only for
   * novel findings (logic, architecture, invariant violations).
   */
  getPromptFor: (finding: FindingView) => Promise<string | null>;
}

/** LLM fix-prompt generation for novel findings; errors propagate to the caller. */
export type LlmFixPromptGenerator = (input: {
  finding: FindingView;
  excerptText: string;
}) => Promise<string>;

export interface FixPromptSourceDeps {
  store: FixPromptStore;
  previewTransport: PreviewTransport;
  previewRoot: string | null;
  /**
   * Optional LLM generation for findings with no template. Callers must
   * only wire this under the same per-project consent + preview rules as
   * the logic pass; absence means novel findings resolve to null.
   */
  generateLlmPrompt?: LlmFixPromptGenerator;
}

async function previewContextFor(
  finding: FindingView,
  deps: FixPromptSourceDeps,
  signature: string,
): Promise<{ fileHash: string; excerptText: string }> {
  try {
    const payload = await deps.previewTransport.buildPreview(deps.previewRoot, [
      {
        file: finding.file,
        line: finding.line,
        column: finding.column,
        title: finding.title,
        category: finding.category,
      },
    ]);
    const lines = payload.files
      .flatMap((file) => file.excerpts)
      .flatMap((excerpt) => excerpt.lines);
    const excerptText = lines.map((line) => `${line.lineNumber} | ${line.text}`).join('\n');
    return {
      fileHash: excerptText === '' ? hashText(`empty:${signature}`) : hashText(excerptText),
      excerptText,
    };
  } catch {
    // Preview unavailable (file moved, preview not scanned): key the cache
    // by signature alone so repeat views still hit instead of regenerating.
    return { fileHash: hashText(`unavailable:${signature}`), excerptText: '' };
  }
}

/**
 * Resolution: template first — a non-null template is returned directly
 * without reading preview context or touching the cache. Only the LLM
 * path (novel findings) reads the preview and uses the cache, and the
 * cache holds LLM-generated text only.
 */
export async function resolveFixPrompt(
  finding: FindingView,
  deps: FixPromptSourceDeps,
): Promise<string | null> {
  const template = buildTemplateFixPrompt(finding);
  if (template !== null) return template;

  const signature = findingSignature(finding);
  const { fileHash, excerptText } = await previewContextFor(finding, deps, signature);
  const cached = await deps.store.get(signature, fileHash);
  if (cached !== null) return cached;

  if (deps.generateLlmPrompt === undefined) return null;
  // Excerpt transmission requires the preview: only text produced by
  // previewContextFor (the same redacted preview the logic pass shows)
  // may be sent to a model, under the caller's consent gate in App.
  // When the preview could not be built there is no excerpt to send.
  if (excerptText.trim() === '') return null;
  const generated = (await deps.generateLlmPrompt({ finding, excerptText })).trim();
  if (generated === '') return null;
  await deps.store.put({
    findingId: signature,
    promptText: generated,
    generatedBy: 'llm',
    fileHash,
    createdAt: new Date().toISOString(),
  });
  return generated;
}

export function createFixPromptSource(deps: FixPromptSourceDeps): FixPromptSource {
  return {
    getPromptFor: (finding) => resolveFixPrompt(finding, deps),
  };
}
