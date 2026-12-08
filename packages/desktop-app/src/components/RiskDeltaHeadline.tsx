import { riskBand } from '../projects/projectRegistry';
import type { RiskBand } from '../projects/projectRegistry';

const BAND_TEXT: Record<RiskBand, string> = {
  low: 'text-positive',
  moderate: 'text-notice',
  high: 'text-warning',
  critical: 'text-negative',
};

export interface RiskDeltaHeadlineProps {
  before: number;
  after: number;
}

/**
 * The payoff moment after a Protect pass: the exact score change, with the
 * new score carrying the band colour. Rendered as a block so it can sit at
 * the top of the protection outcome.
 */
export function RiskDeltaHeadline({ before, after }: RiskDeltaHeadlineProps) {
  const dropped = before - after;
  const tone = BAND_TEXT[riskBand(after)];
  const sentence =
    dropped > 0
      ? `${dropped} points lower after this protection pass.`
      : dropped === 0
        ? 'No score change from this protection pass.'
        : `${Math.abs(dropped)} points higher: more files are still exposed.`;

  return (
    <div
      className="rounded-xl bg-ground px-5 py-4"
      role="group"
      aria-label={`Clone risk before ${before}, after ${after}`}
    >
      <p className="text-xs font-medium tracking-wider text-faint uppercase">
        Clone risk
      </p>
      <p className="mt-2 flex flex-wrap items-baseline gap-3 tabular-nums">
        <span className="text-3xl font-medium text-muted">{before}</span>
        <span aria-hidden="true" className="text-2xl text-faint">
          →
        </span>
        <span className={`text-5xl leading-none font-semibold ${tone}`}>
          {after}
        </span>
      </p>
      <p className="mt-2 text-sm text-muted">{sentence}</p>
    </div>
  );
}
