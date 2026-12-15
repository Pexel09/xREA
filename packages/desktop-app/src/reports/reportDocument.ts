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

/** SARIF 2.1.0 rendering of a report document, for GitHub code scanning. */
export function buildSarifDocument(document: ReportDocument): unknown {
  const levelOf = (tier: string | null): string =>
    tier === 'critical' || tier === 'high'
      ? 'error'
      : tier === 'medium'
        ? 'warning'
        : 'note';
  return {
    $schema:
      'https://raw.githubusercontent.com/oasis-tcs/sarif-spec/master/Schemata/sarif-schema-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'xREA',
            informationUri: 'https://github.com/Pexel09/xREA',
            version: '2.4.1',
            rules: [],
          },
        },
        results: document.findings.map((finding) => ({
          ruleId: finding.rule,
          level: levelOf(finding.riskTier ?? null),
          message: { text: finding.explanation },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: finding.file },
                region: {
                  startLine: finding.line,
                  startColumn: finding.column ?? 1,
                },
              },
            },
          ],
        })),
      },
    ],
  };
}

/** Markdown rendering of a report document, for pull requests and wikis. */
export function buildMarkdownDocument(document: ReportDocument): string {
  const lines = [
    `# xREA Audit Report — ${document.project.name}`,
    '',
    `- Kind: ${document.kind}`,
    `- Finished: ${document.finishedAt}`,
    `- Files scanned: ${document.summary.filesScanned ?? '—'}`,
    `- Secrets: ${document.summary.secrets} · Vulnerabilities: ${document.summary.vulnerabilities} · Logic flags: ${document.summary.logicFlags ?? '—'}`,
    '',
    '## Findings',
    '',
    ...(document.findings.length === 0
      ? ['No findings recorded in this run.']
      : document.findings.map(
          (finding) =>
            `- **${finding.riskTier ?? finding.severity}** ${finding.title} — \`${finding.file}:${finding.line}\``,
        )),
    '',
    ...(document.warnings.length > 0
      ? ['## Warnings', '', ...document.warnings.map((warning) => `- ${warning}`), '']
      : []),
    '## Limitations',
    '',
    ...document.limitations.map((limitation) => `- ${limitation}`),
    '',
  ];
  return lines.join('\n');
}

export function buildReportDocument(
  entry: RunHistoryEntry,
  manifest: ManifestSummary | null,
  generatedAt: Date = new Date(),
): ReportDocument {
  const warnings: string[] = [...(entry.warnings ?? [])];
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
