import { describe, expect, it } from 'vitest';
import { createMemoryStorage } from '../llm/consent';
import {
  appendHistoryEntry,
  clearHistory,
  createRunId,
  loadHistory,
} from './runHistory';
import type { RunHistoryEntry } from './runHistory';

function entry(id: string): RunHistoryEntry {
  return {
    id,
    kind: 'scan',
    projectKey: 'C:\\proj',
    projectName: 'proj',
    startedAt: '2026-12-08T09:00:00.000Z',
    finishedAt: '2026-12-08T09:00:05.000Z',
    durationMs: 5000,
    summary: { filesScanned: 20, secrets: 1, vulnerabilities: 2, logicFlags: null },
    findings: [],
    protection: null,
    providerId: null,
    modelId: null,
    warnings: [],
  };
}

describe('run history', () => {
  it('appends newest-first and loads back', () => {
    const storage = createMemoryStorage();
    appendHistoryEntry(storage, entry('a'));
    appendHistoryEntry(storage, entry('b'));

    expect(loadHistory(storage).map((item) => item.id)).toEqual(['b', 'a']);
  });

  it('caps the stored history', () => {
    const storage = createMemoryStorage();
    for (let index = 0; index < 60; index += 1) {
      appendHistoryEntry(storage, entry(`id-${index}`));
    }

    const history = loadHistory(storage);
    expect(history).toHaveLength(50);
    expect(history[0]?.id).toBe('id-59');
  });

  it('drops malformed entries and clears on request', () => {
    const storage = createMemoryStorage();
    appendHistoryEntry(storage, entry('good'));
    storage.setItem(
      'xrea.run-history.v1',
      JSON.stringify([entry('also-good'), { nope: true }]),
    );
    appendHistoryEntry(storage, entry('new'));
    expect(loadHistory(storage).map((item) => item.id)).toEqual(['new', 'also-good']);

    clearHistory(storage);
    expect(loadHistory(storage)).toEqual([]);
  });

  it('creates unique ids', () => {
    expect(createRunId()).not.toBe(createRunId());
  });
});
