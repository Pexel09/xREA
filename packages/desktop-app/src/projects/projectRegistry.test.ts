import { describe, expect, it } from 'vitest';
import {
  computeCloneRisk,
  normalizeProjectPath,
  projectDisplayName,
  projectPathKey,
  protectionStatusFor,
  riskBand,
} from './projectRegistry';
import type { RiskTier } from '../results/findingView';

const finding = (file: string, riskTier: RiskTier) => ({ file, riskTier });

describe('computeCloneRisk', () => {
  it('charges only the shield when there is nothing else to fix', () => {
    expect(
      computeCloneRisk({ findings: [], protectedFiles: [], shieldActive: false })
        .score,
    ).toBe(15);
    expect(
      computeCloneRisk({ findings: [], protectedFiles: [], shieldActive: true })
        .score,
    ).toBe(0);
  });

  it('weights a critical finding, its sensitive file, and the missing shield', () => {
    const result = computeCloneRisk({
      findings: [finding('src/config.ts', 'critical')],
      protectedFiles: [],
      shieldActive: false,
    });
    expect(result.score).toBe(65);
    expect(result.findingsPoints).toBe(25);
    expect(result.sensitiveFilesPoints).toBe(25);
    expect(result.shieldPoints).toBe(15);
    expect(result.unresolvedFindings.critical).toBe(1);
  });

  it('reaches zero when every sensitive file is protected and the shield is active', () => {
    const result = computeCloneRisk({
      findings: [finding('src/config.ts', 'critical')],
      protectedFiles: ['src/config.ts'],
      shieldActive: true,
    });
    expect(result.score).toBe(0);
    expect(result.unresolvedFindings.total).toBe(0);
    expect(result.unprotectedSensitiveFiles).toBe(0);
  });

  it('caps the findings component at 60', () => {
    const result = computeCloneRisk({
      findings: [
        finding('src/a.ts', 'critical'),
        finding('src/a.ts', 'critical'),
        finding('src/a.ts', 'critical'),
      ],
      protectedFiles: [],
      shieldActive: false,
    });
    expect(result.findingsPoints).toBe(60);
    expect(result.score).toBe(100);
  });

  it('weighs medium and low findings differently', () => {
    const medium = computeCloneRisk({
      findings: [finding('src/a.ts', 'medium')],
      protectedFiles: [],
      shieldActive: false,
    });
    const low = computeCloneRisk({
      findings: [finding('src/a.ts', 'low')],
      protectedFiles: [],
      shieldActive: false,
    });
    expect(medium.score).toBe(45);
    expect(low.score).toBe(41);
  });

  it('counts one sensitive file once even with several findings in it', () => {
    const result = computeCloneRisk({
      findings: [
        finding('src/a.ts', 'critical'),
        finding('src/a.ts', 'high'),
      ],
      protectedFiles: [],
      shieldActive: true,
    });
    expect(result.sensitiveFiles).toBe(1);
    expect(result.unprotectedSensitiveFiles).toBe(1);
    expect(result.sensitiveFilesPoints).toBe(25);
  });

  it('matches protected files case-insensitively across slash styles', () => {
    const result = computeCloneRisk({
      findings: [finding('src/Feature/Auth.ts', 'critical')],
      protectedFiles: ['SRC\\feature\\auth.ts'],
      shieldActive: true,
    });
    expect(result.score).toBe(0);
    expect(result.unprotectedSensitiveFiles).toBe(0);
  });

  it('never leaves the 0-100 range', () => {
    const result = computeCloneRisk({
      findings: Array.from({ length: 20 }, (_entry, index) =>
        finding(`src/f${index}.ts`, 'critical'),
      ),
      protectedFiles: [],
      shieldActive: false,
    });
    expect(result.score).toBe(100);
  });
});

describe('riskBand', () => {
  it('splits the score into four bands at their boundaries', () => {
    expect(riskBand(0)).toBe('low');
    expect(riskBand(24)).toBe('low');
    expect(riskBand(25)).toBe('moderate');
    expect(riskBand(49)).toBe('moderate');
    expect(riskBand(50)).toBe('high');
    expect(riskBand(74)).toBe('high');
    expect(riskBand(75)).toBe('critical');
    expect(riskBand(100)).toBe('critical');
  });
});

describe('protectionStatusFor', () => {
  it('derives the stored status from the same score inputs', () => {
    expect(
      protectionStatusFor(
        computeCloneRisk({ findings: [], protectedFiles: [], shieldActive: false }),
      ),
    ).toBe('unprotected');
    expect(
      protectionStatusFor(
        computeCloneRisk({ findings: [], protectedFiles: [], shieldActive: true }),
      ),
    ).toBe('protected');
    expect(
      protectionStatusFor(
        computeCloneRisk({
          findings: [finding('a.ts', 'critical'), finding('b.ts', 'high')],
          protectedFiles: ['a.ts'],
          shieldActive: true,
        }),
      ),
    ).toBe('partial');
    expect(
      protectionStatusFor(
        computeCloneRisk({
          findings: [finding('a.ts', 'critical')],
          protectedFiles: [],
          shieldActive: true,
        }),
      ),
    ).toBe('partial');
    expect(
      protectionStatusFor(
        computeCloneRisk({
          findings: [finding('a.ts', 'critical')],
          protectedFiles: [],
          shieldActive: false,
        }),
      ),
    ).toBe('unprotected');
  });
});

describe('path helpers', () => {
  it('normalizes trailing separators but keeps a drive root', () => {
    expect(normalizeProjectPath(' C:\\work\\app\\ ')).toBe('C:\\work\\app');
    expect(normalizeProjectPath('C:\\')).toBe('C:\\');
    expect(normalizeProjectPath('C:/work/app')).toBe('C:/work/app');
  });

  it('derives a display name from the last path segment', () => {
    expect(projectDisplayName('C:\\Users\\me\\my-app')).toBe('my-app');
    expect(projectDisplayName('C:\\Users\\me\\my-app\\')).toBe('my-app');
    expect(projectDisplayName('C:\\')).toBe('C:\\');
  });

  it('deduplicates Windows paths case-insensitively', () => {
    expect(projectPathKey('C:\\Work\\App')).toBe(projectPathKey('c:\\work\\app\\'));
  });
});
