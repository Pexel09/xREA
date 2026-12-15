import { z } from 'zod';
import type { LlmProviderId } from './providers';

/**
 * Per-project LLM consent records.
 *
 * A record exists only after an explicit, in-UI opt-in for one project,
 * provider and model. It contains no secrets — just where consent was
 * given, to whom, and when. Storage is a tiny localStorage-shaped adapter
 * (WebView2 local storage in the desktop app; in-memory fallback where
 * storage is unavailable). Revoking deletes the project's record.
 */

export const consentRecordSchema = z.object({
  projectKey: z.string().min(1),
  providerId: z.enum(['ollama', 'openrouter', 'anthropic', 'openai']),
  modelId: z.string().min(1),
  scope: z.literal('flagged-excerpts-only'),
  consentedAt: z.string().min(1),
});
export type ConsentRecord = z.infer<typeof consentRecordSchema>;

export interface ConsentInput {
  projectKey: string;
  providerId: LlmProviderId;
  modelId: string;
}

export interface ConsentStorage {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

const STORAGE_KEY = 'xrea.llm-consents.v1';

export function createMemoryStorage(): ConsentStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

export function defaultConsentStorage(): ConsentStorage {
  try {
    const storage = window.localStorage;
    const probeKey = 'xrea.storage-probe';
    storage.setItem(probeKey, '1');
    storage.removeItem(probeKey);
    return storage;
  } catch {
    return createMemoryStorage();
  }
}

type ConsentMap = Record<string, ConsentRecord>;

function readMap(storage: ConsentStorage): ConsentMap {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (raw === null) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return {};
    return parsed as ConsentMap;
  } catch {
    return {};
  }
}

function writeMap(storage: ConsentStorage, map: ConsentMap): void {
  storage.setItem(STORAGE_KEY, JSON.stringify(map));
}

export function parseConsentRecord(value: unknown): ConsentRecord | null {
  const parsed = consentRecordSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function loadConsent(
  storage: ConsentStorage,
  projectKey: string,
): ConsentRecord | null {
  const record = readMap(storage)[projectKey];
  return parseConsentRecord(record);
}

export function saveConsent(
  storage: ConsentStorage,
  input: ConsentInput,
  now: Date = new Date(),
): ConsentRecord {
  const record: ConsentRecord = {
    projectKey: input.projectKey,
    providerId: input.providerId,
    modelId: input.modelId,
    scope: 'flagged-excerpts-only',
    consentedAt: now.toISOString(),
  };
  const map = readMap(storage);
  map[input.projectKey] = record;
  writeMap(storage, map);
  return record;
}

export function revokeConsent(storage: ConsentStorage, projectKey: string): void {
  const map = readMap(storage);
  delete map[projectKey];
  writeMap(storage, map);
}
