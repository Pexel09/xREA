import type { RiskTier } from '../results/findingView';

const LABELS: Record<RiskTier, string> = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

const STYLES: Record<RiskTier, string> = {
  critical: 'bg-negativedim text-negative',
  high: 'bg-warningdim text-warning',
  medium: 'bg-noticedim text-notice',
  low: 'bg-raised text-muted',
};

export interface SeverityBadgeProps {
  tier: RiskTier;
}

/** Four-tier severity pill: critical, high, medium, low. */
export function SeverityBadge({ tier }: SeverityBadgeProps) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] leading-4 font-medium whitespace-nowrap ${STYLES[tier]}`}
    >
      {LABELS[tier]}
    </span>
  );
}
