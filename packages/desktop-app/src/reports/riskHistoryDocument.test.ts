import { describe, expect, it } from 'vitest';
import { buildRiskHistoryDocument } from './riskHistoryDocument';
import type { ProjectRecord, RiskScoreRecord } from '../projects/projectRegistry';

const project: ProjectRecord = {
  id: 7,
  groupId: null,
  sortOrder: 0,
  path: 'C:\\Work\\App',
  displayName: 'App',
  addedAt: '2026-12-08T08:00:00.000Z',
  lastOpenedAt: '2026-12-08T11:00:00.000Z',
  lastScanAt: '2026-12-08T10:00:00.000Z',
  lastRiskScore: 14,
  protectionStatus: 'protected',
  shieldActive: true,
  lastScanFingerprint: 'abc',
  pathStatus: 'ok',
};

function score(
  id: number,
  scoreValue: number,
  trigger: RiskScoreRecord['trigger'],
  recordedAt: string,
  scoreBefore: number | null = null,
): RiskScoreRecord {
  return {
    id,
    projectId: 7,
    score: scoreValue,
    scoreBefore,
    trigger,
    recordedAt,
    findingsCritical: 1,
    findingsHigh: 2,
    findingsMedium: 0,
    findingsLow: 1,
    sensitiveFiles: 3,
    unprotectedSensitiveFiles: trigger === 'scan' ? 3 : 0,
    shieldActive: trigger === 'protect',
  };
}

describe('buildRiskHistoryDocument', () => {
  it('summarizes the history and keeps before/after pairs', () => {
    const document = buildRiskHistoryDocument(
      project,
      [
        score(3, 14, 'protect', '2026-12-08T11:00:00.000Z', 78),
        score(2, 78, 'scan', '2026-12-08T10:00:00.000Z'),
        score(1, 60, 'scan', '2026-12-08T09:00:00.000Z'),
      ],
      new Date('2026-12-08T12:00:00.000Z'),
    );

    expect(document.schemaVersion).toBe(1);
    expect(document.generatedAt).toBe('2026-12-08T12:00:00.000Z');
    expect(document.project).toEqual({ id: 7, name: 'App', path: 'C:\\Work\\App' });
    expect(document.summary).toEqual({
      entries: 3,
      scans: 2,
      protections: 1,
      latestScore: 14,
      bestScore: 14,
      latestBeforeAfter: { before: 78, after: 14 },
      latestUnprotectedSensitiveFiles: 0,
      latestShieldActive: true,
    });
    expect(document.limitations[0]).toMatch(/not proof of safety/);
    expect(document.entries[0]?.delta).toBe(-64);
    expect(document.entries[1]?.delta).toBeNull();
    expect(document.entries[0]?.findings).toEqual({
      critical: 1,
      high: 2,
      medium: 0,
      low: 1,
    });
  });

  it('handles a project with no scores', () => {
    const document = buildRiskHistoryDocument(project, []);
    expect(document.summary.entries).toBe(0);
    expect(document.summary.latestScore).toBeNull();
    expect(document.summary.bestScore).toBeNull();
    expect(document.summary.latestBeforeAfter).toBeNull();
    expect(document.entries).toEqual([]);
  });
});
