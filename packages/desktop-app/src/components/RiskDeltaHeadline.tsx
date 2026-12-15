export interface RiskDeltaHeadlineProps {
  before: number;
  after: number;
}

/**
 * The payoff moment after a Protect pass: the exact score change on the
 * dark plate. Rendered as a block so it can sit at the top of the
 * protection outcome.
 */
export function RiskDeltaHeadline({ before, after }: RiskDeltaHeadlineProps) {
  const dropped = before - after;
  const sentence =
    dropped > 0
      ? `${dropped} points lower after this protection pass.`
      : dropped === 0
        ? 'No score change from this protection pass.'
        : `${Math.abs(dropped)} points higher: more files are still exposed.`;

  return (
    <div
      className="bg-dark-surface border border-light-outline p-gutter-md flex flex-col gap-gutter-xs"
      role="group"
      aria-label={`Clone risk before ${before}, after ${after}`}
    >
      <p className="font-mono text-label-sm uppercase text-dark-tertiary">
        Clone risk
      </p>
      <p className="flex flex-wrap items-baseline gap-gutter-sm">
        <span className="font-headline text-headline-lg text-dark-on-surface tabular-nums">
          {before}
        </span>
        <span
          aria-hidden="true"
          className="font-headline text-title-md text-dark-tertiary"
        >
          →
        </span>
        <span className="font-headline text-headline-lg text-dark-on-surface tabular-nums">
          {after}
        </span>
      </p>
      <p className="font-body text-body-sm text-dark-on-surface-variant">
        {sentence}
      </p>
    </div>
  );
}
