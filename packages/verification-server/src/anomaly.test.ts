import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ANOMALY_THRESHOLDS,
  scoreReport,
  type AnomalyInput,
} from './anomaly.js';

function input(overrides: Partial<AnomalyInput> = {}): AnomalyInput {
  return {
    windowReportCount: 0,
    reportScore: 0,
    signalCount: 0,
    ...overrides,
  };
}

describe('scoreReport', () => {
  it('allows a quiet, low-signal report', () => {
    expect(scoreReport(input())).toEqual({
      score: 0,
      action: 'allow',
      reasons: [],
    });
  });

  it('applies graded score and signal contributions', () => {
    expect(scoreReport(input({ reportScore: 45, signalCount: 10 }))).toEqual({
      score: 15,
      action: 'allow',
      reasons: [],
    });
  });

  it('flags high reported scores and signal bursts', () => {
    expect(scoreReport(input({ reportScore: 70, signalCount: 20 }))).toEqual({
      score: 40,
      action: 'flag',
      reasons: ['reported_score', 'signal_burst'],
    });
    expect(scoreReport(input({ reportScore: 90 }))).toMatchObject({
      score: 40,
      action: 'flag',
      reasons: ['reported_score'],
    });
  });

  it('flags sustained report volume before rate limiting it', () => {
    const flagged = scoreReport(input({ windowReportCount: 20 }));

    expect(flagged).toMatchObject({
      score: 30,
      action: 'allow',
      reasons: ['report_volume'],
    });

    const combined = scoreReport(input({ windowReportCount: 20, reportScore: 70 }));

    expect(combined).toMatchObject({
      score: 55,
      action: 'flag',
      reasons: ['report_volume', 'reported_score'],
    });
  });

  it('rate-limits once the window volume crosses the hard threshold', () => {
    const decision = scoreReport(
      input({ windowReportCount: 60, reportScore: 95, signalCount: 25 }),
    );

    expect(decision.action).toBe('rate_limit');
    expect(decision.score).toBe(100);
    expect(decision.reasons).toEqual([
      'report_volume',
      'reported_score',
      'signal_burst',
    ]);
  });

  it('clamps scores to 0..100', () => {
    expect(scoreReport(input({ windowReportCount: 500, reportScore: 500 })).score).toBe(
      100,
    );
    expect(scoreReport(input({ windowReportCount: -10, reportScore: -10 })).score).toBe(0);
  });

  it('accepts explicit thresholds and exposes documented defaults', () => {
    expect(DEFAULT_ANOMALY_THRESHOLDS).toEqual({
      windowMs: 15 * 60_000,
      volumeFlag: 20,
      volumeRateLimit: 60,
      scoreFlag: 70,
      signalBurst: 20,
      flagScore: 40,
    });

    expect(
      scoreReport(input({ windowReportCount: 2 }), {
        ...DEFAULT_ANOMALY_THRESHOLDS,
        volumeFlag: 2,
        flagScore: 30,
      }),
    ).toEqual({ score: 30, action: 'flag', reasons: ['report_volume'] });
  });
});
