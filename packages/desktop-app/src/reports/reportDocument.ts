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
  /** Findings in this run not covered by its recorded protection pass. */
  stillUnprotected: Array<{
    file: string;
    title: string;
    riskTier: string | null;
  }>;
  /** What this report cannot claim, stated in every export. */
  limitations: string[];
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

  // Unknown coverage (no protection pass, or an entry written before the
  // field existed) is not the same as recorded zero coverage: only the
  // latter lets this report label every finding as unprotected.
  const recordedFiles = entry.protection?.protectedFiles;
  const coverageKnown = recordedFiles !== undefined;
  const protectedFiles = new Set(recordedFiles ?? []);
  const stillUnprotected = coverageKnown
    ? entry.findings
        .filter((finding) => !protectedFiles.has(finding.file))
        .map((finding) => ({
          file: finding.file,
          title: finding.title,
          riskTier: finding.riskTier ?? null,
        }))
    : [];
  const limitations = [
    'Obfuscation and the runtime shield raise the cost of reverse engineering; they do not make this code impossible to inspect or copy.',
  ];
  if (!coverageKnown) {
    limitations.push(
      'This run recorded no protection coverage, so the protection status of its findings cannot be established from this report.',
    );
  } else if (stillUnprotected.length > 0) {
    limitations.push(
      `${stillUnprotected.length} finding(s) are not covered by the recorded protection pass; see stillUnprotected.`,
    );
  }
  if (coverageKnown && recordedFiles.length === 0) {
    limitations.push('No protected files were recorded for this run.');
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
    stillUnprotected,
    limitations,
    warnings,
  };
}
