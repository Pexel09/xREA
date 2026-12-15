import { Sparkline } from './Sparkline';
import { StaleBadge } from './StaleBadge';
import {
  RISK_BAND_LABELS,
  riskBand,
} from '../projects/projectRegistry';
import type { RiskBand } from '../projects/projectRegistry';

const BAND_TEXT: Record<RiskBand, string> = {
  low: 'text-light-secondary',
  moderate: 'text-light-on-surface',
  high: 'text-oxblood',
  critical: 'text-light-error',
};

const BAND_LABEL_TEXT: Record<RiskBand, string> = {
  low: 'text-light-secondary',
  moderate: 'text-light-on-surface-variant',
  high: 'text-light-error',
  critical: 'text-light-error',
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
  const tone = band === null ? 'text-light-on-surface-variant' : BAND_TEXT[band];
  const labelTone =
    band === null ? 'text-light-on-surface-variant' : BAND_LABEL_TEXT[band];
  const delta =
    score !== null && trend.length > 1
      ? score - (trend[trend.length - 2] ?? score)
      : null;

  return (
    <section
      aria-labelledby="clone-risk-heading"
      className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-md"
    >
      <div className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="min-w-0">
          <h2
            id="clone-risk-heading"
            className="font-headline text-title-md text-light-on-surface uppercase"
          >
            Clone risk
          </h2>
          <p className="mt-2 flex items-baseline gap-gutter-sm">
            <span
              className={`font-headline text-headline-lg tabular-nums ${tone}`}
            >
              {score === null ? '—' : score}
            </span>
            <span className="font-mono text-mono-sm text-light-on-surface-variant">
              / 100
            </span>
          </p>
          <p className={`mt-2 font-body text-body-sm ${labelTone}`}>
            {band === null ? 'No score yet' : RISK_BAND_LABELS[band]}
            {delta !== null && delta !== 0 && (
              <span className="ml-2 font-body text-body-sm text-light-on-surface-variant">
                {delta < 0 ? `${Math.abs(delta)} lower` : `${delta} higher`} than
                previous score
              </span>
            )}
          </p>
          <p className="mt-1 font-body text-body-sm text-light-on-surface-variant">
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
          <p className="mt-1 font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
            {trend.length === 0
              ? 'No scores yet'
              : trend.length === 1
                ? '1 score'
                : `${trend.length} scores`}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-gutter-md border-t border-light-outline-variant pt-gutter-sm font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
        <span>
          Last scan{' '}
          <span className="text-light-on-surface">
            {lastScanLabel ?? 'never'}
          </span>
        </span>
        <span>
          Protection{' '}
          <span className="text-light-on-surface">{protectionLabel}</span>
        </span>
        {lastProtectDelta !== null && (
          <span>
            Last protection{' '}
            <span className="text-light-on-surface tabular-nums">
              {lastProtectDelta.before} → {lastProtectDelta.after}
            </span>
          </span>
        )}
        {stale && <StaleBadge onRescan={onRescan} />}
      </div>
    </section>
  );
}
