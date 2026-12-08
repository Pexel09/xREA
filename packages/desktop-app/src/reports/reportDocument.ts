import type { RunHistoryEntry } from '../history/runHistory';

/**
 * Exportable report document: one history entry plus, when available, the
 * protect build's file-hash manifest. Pure builder — the screen owns
 * reading the manifest and saving the file.
 */

export interface ManifestSummary {
  assets: Array<{ fileName: string; sha256: string }>;
}

export interface ReportDocument {
  schemaVersion: 1;
  generatedAt: string;
  kind: RunHistoryEntry['kind'];
  project: { name: string; key: string };
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  summary: RunHistoryEntry['summary'];
  providerId: string | null;
  modelId: string | null;
  findings: RunHistoryEntry['findings'];
  protection: RunHistoryEntry['protection'];
  fileHashes: Array<{ fileName: string; sha256: string }>;
  warnings: string[];
}

export function buildReportDocument(
  entry: RunHistoryEntry,
  manifest: ManifestSummary | null,
  generatedAt: Date = new Date(),
): ReportDocument {
  const warnings: string[] = [];
  if (entry.protection !== null && manifest === null) {
    warnings.push('Manifest file could not be read; file hashes omitted.');
  }

  return {
    schemaVersion: 1,
    generatedAt: generatedAt.toISOString(),
    kind: entry.kind,
    project: { name: entry.projectName, key: entry.projectKey },
    startedAt: entry.startedAt,
    finishedAt: entry.finishedAt,
    durationMs: entry.durationMs,
    summary: entry.summary,
    providerId: entry.providerId,
    modelId: entry.modelId,
    findings: entry.findings,
    protection: entry.protection,
    fileHashes: manifest?.assets ?? [],
    warnings,
  };
}
