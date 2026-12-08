import { Sparkline } from './Sparkline';
import { StaleBadge } from './StaleBadge';
import {
  RISK_BAND_LABELS,
  riskBand,
} from '../projects/projectRegistry';
import type { RiskBand } from '../projects/projectRegistry';

const BAND_TEXT: Record<RiskBand, string> = {
  low: 'text-positive',
  moderate: 'text-notice',
  high: 'text-warning',
  critical: 'text-negative',
};

export interface RiskScoreCardProps {
  score: number | null;
  /** Scores in chronological order for the sparkline. */
  trend: readonly number[];
  lastScanLabel: string | null;
  protectionLabel: string;
  stale: boolean;
  onRescan: () => void;
  lastProtectDelta?: { before: number; after: number } | null;
}

/**
 * Overview hero: the clone-risk score is the first thing read, with the
 * direction of travel beside it. A before/after from the last protection
 * pass is kept as a quiet caption so the current score stays the headline.
 */
export function RiskScoreCard({
  score,
  trend,
  lastScanLabel,
  protectionLabel,
  stale,
  onRescan,
  lastProtectDelta = null,
}: RiskScoreCardProps) {
  const band = score === null ? null : riskBand(score);
  const tone = band === null ? 'text-faint' : BAND_TEXT[band];
  const delta =
    score !== null && trend.length > 1
      ? score - (trend[trend.length - 2] ?? score)
      : null;

  return (
    <section
      aria-labelledby="clone-risk-heading"
      className="rounded-[20px] bg-panel p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h2
            id="clone-risk-heading"
            className="text-xs font-medium tracking-wider text-faint uppercase"
          >
            Clone risk
          </h2>
          <p className="mt-2 flex items-baseline gap-2">
            <span
              className={`text-5xl leading-none font-semibold tabular-nums ${tone}`}
            >
              {score === null ? '—' : score}
            </span>
            <span className="text-sm text-faint">/ 100</span>
          </p>
          <p className={`mt-2 text-sm font-medium ${tone}`}>
            {band === null ? 'No score yet' : RISK_BAND_LABELS[band]}
            {delta !== null && delta !== 0 && (
              <span className="ml-2 font-normal text-faint">
                {delta < 0 ? `${Math.abs(delta)} lower` : `${delta} higher`} than
                previous score
              </span>
            )}
          </p>
          <p className="mt-1 text-xs text-faint">
            Lower is safer. Computed from open findings, unprotected sensitive
            files, and the runtime shield.
          </p>
        </div>

        <div className="text-right">
          <Sparkline
            values={trend}
            className={tone}
            label="Clone-risk trend"
          />
          <p className="mt-1 text-xs text-faint tabular-nums">
            {trend.length === 0
              ? 'No scores yet'
              : trend.length === 1
                ? '1 score'
                : `${trend.length} scores`}
          </p>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line/60 pt-3 text-xs text-faint">
        <span>
          Last scan{' '}
          <span className="text-muted">{lastScanLabel ?? 'never'}</span>
        </span>
        <span>
          Protection <span className="text-muted">{protectionLabel}</span>
        </span>
        {lastProtectDelta !== null && (
          <span>
            Last protection{' '}
            <span className="text-muted tabular-nums">
              {lastProtectDelta.before} → {lastProtectDelta.after}
            </span>
          </span>
        )}
        {stale && <StaleBadge onRescan={onRescan} />}
      </div>
    </section>
  );
}
