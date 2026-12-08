import type { FindingTone } from '../results/findingView';

const LABELS: Record<FindingTone, string> = {
  critical: 'Secret',
  warning: 'Vulnerability',
  notice: 'Logic flag',
};

const STYLES: Record<FindingTone, string> = {
  critical: 'bg-negativedim text-negative',
  warning: 'bg-warningdim text-warning',
  notice: 'bg-noticedim text-notice',
};

export interface SeverityBadgeProps {
  tone: FindingTone;
}

/** Category pill for a finding row: pale tint, hue text, one mark per row. */
export function SeverityBadge({ tone }: SeverityBadgeProps) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] leading-4 font-medium whitespace-nowrap ${STYLES[tone]}`}
    >
      {LABELS[tone]}
    </span>
  );
}
