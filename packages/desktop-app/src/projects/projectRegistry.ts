import { z } from 'zod';
import { countFindingTiers } from '../results/findingView';
import type { FindingTierCounts, RiskTier } from '../results/findingView';

/**
 * Project registry model: persisted project records, clone-risk history,
 * and the pure score computation every scan/protect pass shares.
 *
 * The score is 0-100, lower is safer, and every point is attributable:
 * unresolved findings (max 60), sensitive files still unprotected (max 25),
 * and runtime shield/integrity not active (15).
 */

export const protectionStatusSchema = z.enum([
  'unprotected',
  'partial',
  'protected',
]);
export type ProtectionStatus = z.infer<typeof protectionStatusSchema>;

export const pathStatusSchema = z.enum(['ok', 'missing']);
export type PathStatus = z.infer<typeof pathStatusSchema>;

export const projectGroupRecordSchema = z.object({
  id: z.number().int().positive(),
  name: z.string().min(1),
  sortOrder: z.number().int().nonnegative(),
  /** Sidebar collapse state, persisted per group in SQLite. */
  collapsed: z.boolean(),
  createdAt: z.string().min(1),
});
export type ProjectGroupRecord = z.infer<typeof projectGroupRecordSchema>;

export const projectRecordSchema = z.object({
  id: z.number().int().positive(),
  /** Null means the project sits at the top level, above every group. */
  groupId: z.number().int().positive().nullable().default(null),
  path: z.string().min(1),
  displayName: z.string().min(1),
  addedAt: z.string().min(1),
  lastOpenedAt: z.string().nullable(),
  lastScanAt: z.string().nullable(),
  lastRiskScore: z.number().int().min(0).max(100).nullable(),
  protectionStatus: protectionStatusSchema,
  shieldActive: z.boolean(),
  lastScanFingerprint: z.string().nullable(),
  pathStatus: pathStatusSchema,
  sortOrder: z.number().int().nonnegative().default(0),
});
export type ProjectRecord = z.infer<typeof projectRecordSchema>;

export const riskTriggerSchema = z.enum(['scan', 'protect']);
export type RiskTrigger = z.infer<typeof riskTriggerSchema>;

export const riskScoreRecordSchema = z.object({
  id: z.number().int().positive(),
  projectId: z.number().int().positive(),
  score: z.number().int().min(0).max(100),
  scoreBefore: z.number().int().min(0).max(100).nullable(),
  trigger: riskTriggerSchema,
  recordedAt: z.string().min(1),
  findingsCritical: z.number().int().nonnegative(),
  findingsHigh: z.number().int().nonnegative(),
  findingsMedium: z.number().int().nonnegative(),
  findingsLow: z.number().int().nonnegative(),
  sensitiveFiles: z.number().int().nonnegative(),
  unprotectedSensitiveFiles: z.number().int().nonnegative(),
  shieldActive: z.boolean(),
});
export type RiskScoreRecord = z.infer<typeof riskScoreRecordSchema>;

export const FINDING_WEIGHTS: Record<RiskTier, number> = {
  critical: 25,
  high: 12,
  medium: 5,
  low: 1,
};
export const FINDINGS_CAP = 60;
export const SENSITIVE_FILES_WEIGHT = 25;
export const SHIELD_WEIGHT = 15;

export interface CloneRiskInput {
  findings: readonly { file: string; riskTier: RiskTier }[];
  protectedFiles: readonly string[];
  shieldActive: boolean;
}

export interface CloneRiskResult {
  score: number;
  findings: FindingTierCounts;
  unresolvedFindings: FindingTierCounts;
  sensitiveFiles: number;
  unprotectedSensitiveFiles: number;
  shieldActive: boolean;
  findingsPoints: number;
  sensitiveFilesPoints: number;
  shieldPoints: number;
}

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

/** Windows paths are case-insensitive; finding files are root-relative POSIX. */
export function normalizeProjectFilePath(file: string): string {
  return file.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
}

export function computeCloneRisk(input: CloneRiskInput): CloneRiskResult {
  const protectedSet = new Set(
    input.protectedFiles.map(normalizeProjectFilePath),
  );
  const sensitiveSet = new Set(
    input.findings.map((finding) => normalizeProjectFilePath(finding.file)),
  );
  const unprotectedSensitive = [...sensitiveSet].filter(
    (file) => !protectedSet.has(file),
  );
  const unresolved = input.findings.filter(
    (finding) => !protectedSet.has(normalizeProjectFilePath(finding.file)),
  );

  const findings = countFindingTiers(input.findings);
  const unresolvedFindings = countFindingTiers(unresolved);

  const findingsPoints = Math.min(
    FINDINGS_CAP,
    unresolvedFindings.critical * FINDING_WEIGHTS.critical +
      unresolvedFindings.high * FINDING_WEIGHTS.high +
      unresolvedFindings.medium * FINDING_WEIGHTS.medium +
      unresolvedFindings.low * FINDING_WEIGHTS.low,
  );
  const sensitiveFilesPoints =
    sensitiveSet.size === 0
      ? 0
      : Math.round(
          SENSITIVE_FILES_WEIGHT *
            (unprotectedSensitive.length / sensitiveSet.size),
        );
  const shieldPoints = input.shieldActive ? 0 : SHIELD_WEIGHT;

  return {
    score: clampScore(findingsPoints + sensitiveFilesPoints + shieldPoints),
    findings,
    unresolvedFindings,
    sensitiveFiles: sensitiveSet.size,
    unprotectedSensitiveFiles: unprotectedSensitive.length,
    shieldActive: input.shieldActive,
    findingsPoints,
    sensitiveFilesPoints,
    shieldPoints,
  };
}

export type RiskBand = 'low' | 'moderate' | 'high' | 'critical';

export const RISK_BAND_LABELS: Record<RiskBand, string> = {
  low: 'Low risk',
  moderate: 'Moderate risk',
  high: 'High risk',
  critical: 'Critical risk',
};

export function riskBand(score: number): RiskBand {
  if (score <= 24) return 'low';
  if (score <= 49) return 'moderate';
  if (score <= 74) return 'high';
  return 'critical';
}

export function riskBandTone(
  band: RiskBand,
): 'positive' | 'notice' | 'warning' | 'negative' {
  if (band === 'low') return 'positive';
  if (band === 'moderate') return 'notice';
  if (band === 'high') return 'warning';
  return 'negative';
}

/** Stored protection state after a score, derived from the same numbers. */
export function protectionStatusFor(result: CloneRiskResult): ProtectionStatus {
  if (result.sensitiveFiles === 0) {
    return result.shieldActive ? 'protected' : 'unprotected';
  }
  if (result.unprotectedSensitiveFiles === 0) return 'protected';
  if (result.unprotectedSensitiveFiles < result.sensitiveFiles) return 'partial';
  return result.shieldActive ? 'partial' : 'unprotected';
}

/** Trims trailing separators while preserving a drive root (`C:\`). */
export function normalizeProjectPath(path: string): string {
  const trimmed = path.trim();
  const withoutTrailing = trimmed.replace(/[\\/]+$/, '');
  return /^[A-Za-z]:$/.test(withoutTrailing)
    ? `${withoutTrailing}\\`
    : withoutTrailing.length > 0
      ? withoutTrailing
      : trimmed;
}

/** Case-insensitive identity for deduplicating Windows paths. */
export function projectPathKey(path: string): string {
  return normalizeProjectPath(path).toLowerCase();
}

export function projectDisplayName(path: string): string {
  const normalizedPath = normalizeProjectPath(path);
  if (/^[A-Za-z]:\\$/.test(normalizedPath)) return normalizedPath;
  const normalized = normalizedPath.replace(/\\/g, '/');
  const last = normalized.split('/').filter(Boolean).pop();
  return last !== undefined && last.length > 0 ? last : normalizedPath;
}
