import type { RiskTier } from '../results/findingView';

const LABELS: Record<RiskTier, string> = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

const STYLES: Record<RiskTier, string> = {
  critical:
    'bg-light-error-container text-light-on-error-container border-light-error',
  high: 'bg-light-surface-container-highest text-oxblood border-oxblood',
  medium:
    'bg-light-surface-container-highest text-light-on-surface border-light-outline',
  low: 'bg-light-surface-container-lowest text-light-on-surface-variant border-light-outline-variant',
};

export interface SeverityBadgeProps {
  tier: RiskTier;
}

/** Four-tier severity pill: critical, high, medium, low. */
export function SeverityBadge({ tier }: SeverityBadgeProps) {
  return (
    <span
      className={`px-gutter-sm py-gutter-xs rounded-sm border font-mono text-label-sm uppercase ${STYLES[tier]}`}
    >
      {LABELS[tier]}
    </span>
  );
}
