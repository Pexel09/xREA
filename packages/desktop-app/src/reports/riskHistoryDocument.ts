import type { ProjectRecord, RiskScoreRecord } from '../projects/projectRegistry';

/**
 * Exportable clone-risk history for one project: every stored score with
 * its trigger and factor counts, plus before/after pairs from protection
 * passes. Pure builder - the screen owns saving the file.
 */

export interface RiskHistoryEntry {
  recordedAt: string;
  trigger: RiskScoreRecord['trigger'];
  score: number;
  scoreBefore: number | null;
  delta: number | null;
  findings: {
    critical: number;
    high: number;
    medium: number;
    low: number;
  };
  sensitiveFiles: number;
  unprotectedSensitiveFiles: number;
  shieldActive: boolean;
}

export interface RiskHistoryDocument {
  schemaVersion: 1;
  generatedAt: string;
  project: { id: number; name: string; path: string };
  summary: {
    entries: number;
    scans: number;
    protections: number;
    latestScore: number | null;
    bestScore: number | null;
    latestBeforeAfter: { before: number; after: number } | null;
    /** What the latest recorded run still left exposed. */
    latestUnprotectedSensitiveFiles: number | null;
    latestShieldActive: boolean | null;
  };
  entries: RiskHistoryEntry[];
  /** Why the score is not a safety guarantee, stated in every export. */
  limitations: string[];
}

export function buildRiskHistoryDocument(
  project: ProjectRecord,
  scoresNewestFirst: readonly RiskScoreRecord[],
  generatedAt: Date = new Date(),
): RiskHistoryDocument {
  const entries: RiskHistoryEntry[] = scoresNewestFirst.map((score) => ({
    recordedAt: score.recordedAt,
    trigger: score.trigger,
    score: score.score,
    scoreBefore: score.scoreBefore,
    delta: score.scoreBefore === null ? null : score.score - score.scoreBefore,
    findings: {
      critical: score.findingsCritical,
      high: score.findingsHigh,
      medium: score.findingsMedium,
      low: score.findingsLow,
    },
    sensitiveFiles: score.sensitiveFiles,
    unprotectedSensitiveFiles: score.unprotectedSensitiveFiles,
    shieldActive: score.shieldActive,
  }));

  const latestScore = entries[0]?.score ?? null;
  const bestScore =
    entries.length === 0
      ? null
      : Math.min(...entries.map((entry) => entry.score));
  const latestBeforeAfter =
    entries.find(
      (entry) => entry.trigger === 'protect' && entry.scoreBefore !== null,
    ) ?? null;
  const latest = entries[0] ?? null;
  const limitations = [
    'A low score is not proof of safety: it reflects only the findings, protected files, and shield state recorded at that time.',
  ];
  if (latest !== null) {
    if (latest.unprotectedSensitiveFiles > 0) {
      limitations.push(
        `${latest.unprotectedSensitiveFiles} sensitive file(s) had no recorded protection in the latest run.`,
      );
    }
    if (!latest.shieldActive) {
      limitations.push(
        'The runtime shield was not active in the latest recorded run.',
      );
    }
    const unresolved =
      latest.findings.critical +
      latest.findings.high +
      latest.findings.medium +
      latest.findings.low;
    if (unresolved > 0) {
      limitations.push(
        `${unresolved} finding(s) were unresolved in the latest run.`,
      );
    }
  }

  return {
    schemaVersion: 1,
    generatedAt: generatedAt.toISOString(),
    project: {
      id: project.id,
      name: project.displayName,
      path: project.path,
    },
    summary: {
      entries: entries.length,
      scans: entries.filter((entry) => entry.trigger === 'scan').length,
      protections: entries.filter((entry) => entry.trigger === 'protect').length,
      latestScore,
      bestScore,
      latestBeforeAfter:
        latestBeforeAfter !== null && latestBeforeAfter.scoreBefore !== null
          ? {
              before: latestBeforeAfter.scoreBefore,
              after: latestBeforeAfter.score,
            }
          : null,
      latestUnprotectedSensitiveFiles:
        latest === null ? null : latest.unprotectedSensitiveFiles,
      latestShieldActive: latest === null ? null : latest.shieldActive,
    },
    entries,
    limitations,
  };
}
