import { z } from 'zod';
import type { ConsentStorage } from '../llm/consent';
import type { FindingView } from '../results/findingView';

/**
 * Persisted run history (scans, logic passes, protections) backing the
 * Reports screen and its exports. Stored locally only, capped newest-first.
 * Load validates every entry and drops malformed ones instead of trusting
 * whatever is in storage.
 */

export const runHistoryEntrySchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['scan', 'logic-pass', 'protect']),
  projectKey: z.string().min(1),
  projectName: z.string().min(1),
  startedAt: z.string().min(1),
  finishedAt: z.string().min(1),
  durationMs: z.number().int().nonnegative(),
  summary: z.object({
    filesScanned: z.number().int().nonnegative().nullable(),
    secrets: z.number().int().nonnegative(),
    vulnerabilities: z.number().int().nonnegative(),
    logicFlags: z.number().int().nonnegative().nullable(),
  }),
  findings: z.array(
    z.object({
      id: z.string().min(1),
      category: z.enum([
        'secret',
        'vulnerability',
        'logic',
        'dependency',
        'architecture',
        'invariant',
      ]),
      severity: z.enum(['critical', 'high', 'medium', 'low', 'info']),
      // Optional so entries written before the four-tier model still load.
      riskTier: z.enum(['critical', 'high', 'medium', 'low']).optional(),
      sourceLabel: z.string(),
      rule: z.string(),
      title: z.string(),
      explanation: z.string(),
      file: z.string().min(1),
      line: z.number().int().positive(),
      column: z.number().int().positive().nullable(),
      advisoryUrl: z.string().optional(),
      invariant: z.string().optional(),
    }),
  ),
  protection: z
    .object({
      buildId: z.string(),
      configFile: z.string(),
      backupFile: z.string().nullable(),
      manifestPath: z.string(),
      protectedFiles: z.array(z.string()),
    })
    .nullable(),
  providerId: z.string().nullable(),
  modelId: z.string().nullable(),
  // Scanner caveats carried over from the scan report (e.g. an OSV
  // incomplete-check warning), defaulted so older entries still load.
  warnings: z.array(z.string()).default([]),
});
export type RunHistoryEntry = z.infer<typeof runHistoryEntrySchema>;

export interface ProtectHistoryInfo {
  buildId: string;
  configFile: string;
  backupFile: string | null;
  manifestPath: string;
  protectedFiles: string[];
}

const STORAGE_KEY = 'xrea.run-history.v1';
const MAX_ENTRIES = 50;

export function createRunId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `run-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function loadHistory(storage: ConsentStorage): RunHistoryEntry[] {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (raw === null) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const entries: RunHistoryEntry[] = [];
    for (const item of parsed) {
      const result = runHistoryEntrySchema.safeParse(item);
      if (result.success) entries.push(result.data);
    }
    return entries;
  } catch {
    return [];
  }
}

export function appendHistoryEntry(
  storage: ConsentStorage,
  entry: RunHistoryEntry,
): RunHistoryEntry[] {
  const validated = runHistoryEntrySchema.parse(entry);
  const history = loadHistory(storage).filter((item) => item.id !== validated.id);
  const next = [validated, ...history].slice(0, MAX_ENTRIES);
  storage.setItem(STORAGE_KEY, JSON.stringify(next));
  return next;
}

export function clearHistory(storage: ConsentStorage): void {
  storage.removeItem(STORAGE_KEY);
}

export type { FindingView };
