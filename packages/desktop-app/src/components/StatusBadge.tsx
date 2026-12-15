export type ProtectionStatus = 'protected' | 'at-risk' | 'not-scanned';

const LABELS: Record<ProtectionStatus, string> = {
  protected: 'Protected',
  'at-risk': 'At risk',
  'not-scanned': 'Not scanned',
};

const STYLES: Record<ProtectionStatus, string> = {
  protected:
    'bg-light-secondary-container text-light-on-secondary-container border-light-secondary',
  'at-risk':
    'bg-light-error-container text-light-on-error-container border-light-error',
  'not-scanned':
    'bg-light-surface-container-highest text-light-on-surface-variant border-light-outline',
};

const DOT_STYLES: Record<ProtectionStatus, string> = {
  protected: 'bg-light-secondary',
  'at-risk': 'bg-light-error',
  'not-scanned': 'bg-light-outline',
};

export interface StatusBadgeProps {
  status: ProtectionStatus;
}

/** Protection state as one pale-tint pill with a status dot. */
export function StatusBadge({ status }: StatusBadgeProps) {
  return (
    <span
      role="status"
      className={`inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-full border ${STYLES[status]}`}
    >
      <span
        aria-hidden="true"
        className={`w-1.5 h-1.5 rounded-full ${DOT_STYLES[status]}`}
      />
      <span className="font-mono text-label-sm uppercase">
        {LABELS[status]}
      </span>
    </span>
  );
}
