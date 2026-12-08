import { describe, expect, it } from 'vitest';
import { buildReportDocument } from './reportDocument';
import type { RunHistoryEntry } from '../history/runHistory';

const entry: RunHistoryEntry = {
  id: 'run-1',
  kind: 'protect',
  projectKey: 'C:\\proj',
  projectName: 'proj',
  startedAt: '2026-12-08T09:00:00.000Z',
  finishedAt: '2026-12-08T09:00:05.000Z',
  durationMs: 5000,
  summary: { filesScanned: null, secrets: 1, vulnerabilities: 0, logicFlags: null },
  findings: [
    {
      id: 'f1',
      category: 'secret',
      severity: 'critical',
      sourceLabel: 'gitleaks',
      rule: 'generic-api-key',
      title: 'Hardcoded API key',
      explanation: 'Hardcoded API key',
      file: 'src/config.ts',
      line: 6,
      column: 4,
    },
  ],
  protection: {
    buildId: '0123456789abcdef',
    configFile: 'shield.config.ts',
    backupFile: null,
    manifestPath: 'C:\\proj\\.xrea\\builds\\0123456789abcdef\\manifest.json',
    protectedFiles: ['src/config.ts'],
  },
  providerId: null,
  modelId: null,
};

describe('buildReportDocument', () => {
  it('includes findings, protection and manifest hashes', () => {
    const doc = buildReportDocument(entry, {
      assets: [{ fileName: 'assets/index-abc.js', sha256: 'beef' }],
    });

    expect(doc.kind).toBe('protect');
    expect(doc.findings).toHaveLength(1);
    expect(doc.protection?.buildId).toBe('0123456789abcdef');
    expect(doc.fileHashes).toEqual([
      { fileName: 'assets/index-abc.js', sha256: 'beef' },
    ]);
    expect(doc.warnings).toEqual([]);
  });

  it('warns when the manifest could not be read', () => {
    const doc = buildReportDocument(entry, null);

    expect(doc.fileHashes).toEqual([]);
    expect(doc.warnings).toHaveLength(1);
  });
});
