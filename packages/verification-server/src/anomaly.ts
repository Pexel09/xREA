export type AnomalyAction = 'allow' | 'flag' | 'rate_limit';

export type AnomalyReason = 'report_volume' | 'reported_score' | 'signal_burst';

export interface AnomalyThresholds {
  /** Window used to count reports per build. */
  readonly windowMs: number;
  /** Reports within the window that begin to matter. */
  readonly volumeFlag: number;
  /** Reports within the window that trigger ingest rate limiting. */
  readonly volumeRateLimit: number;
  /** Client-reported score at which a report is flagged. */
  readonly scoreFlag: number;
  /** Signals in one report that count as a burst. */
  readonly signalBurst: number;
  /** Aggregate score at which the decision is at least `flag`. */
  readonly flagScore: number;
}

export const DEFAULT_ANOMALY_THRESHOLDS: AnomalyThresholds = {
  windowMs: 15 * 60_000,
  volumeFlag: 20,
  volumeRateLimit: 60,
  scoreFlag: 70,
  signalBurst: 20,
  flagScore: 40,
};

export interface AnomalyInput {
  /** Reports for this build already received inside the window. */
  readonly windowReportCount: number;
  readonly reportScore: number;
  readonly signalCount: number;
}

export interface AnomalyDecision {
  readonly score: number;
  readonly action: AnomalyAction;
  readonly reasons: readonly AnomalyReason[];
}

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

/**
 * Deterministic rule-based scorer. It consumes aggregate counts only; no raw
 * IPs, tokens, or report payloads are involved. Automatic revocation is not an
 * action here by design: the server records a decision and, at most, limits
 * report ingest.
 */
export function scoreReport(
  input: AnomalyInput,
  thresholds: AnomalyThresholds = DEFAULT_ANOMALY_THRESHOLDS,
): AnomalyDecision {
  const reasons: AnomalyReason[] = [];
  let score = 0;

  if (input.windowReportCount >= thresholds.volumeRateLimit) {
    score += 60;
    reasons.push('report_volume');
  } else if (input.windowReportCount >= thresholds.volumeFlag) {
    score += 30;
    reasons.push('report_volume');
  } else if (input.windowReportCount >= 5) {
    score += 10;
  }

  if (input.reportScore >= 90) {
    score += 40;
    reasons.push('reported_score');
  } else if (input.reportScore >= thresholds.scoreFlag) {
    score += 25;
    reasons.push('reported_score');
  } else if (input.reportScore >= 40) {
    score += 10;
  }

  if (input.signalCount >= thresholds.signalBurst) {
    score += 15;
    reasons.push('signal_burst');
  } else if (input.signalCount >= 10) {
    score += 5;
  }

  const bounded = clampScore(score);
  const action: AnomalyAction =
    input.windowReportCount >= thresholds.volumeRateLimit
      ? 'rate_limit'
      : bounded >= thresholds.flagScore
        ? 'flag'
        : 'allow';

  return { score: bounded, action, reasons };
}
