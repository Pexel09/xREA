export type ProtectionStatus = 'protected' | 'at-risk' | 'not-scanned';

const LABELS: Record<ProtectionStatus, string> = {
  protected: 'Protected',
  'at-risk': 'At risk',
  'not-scanned': 'Not scanned',
};

const STYLES: Record<ProtectionStatus, string> = {
  protected: 'bg-positivedim text-positive',
  'at-risk': 'bg-warningdim text-warning',
  'not-scanned': 'bg-raised text-muted',
};

const DOT_STYLES: Record<ProtectionStatus, string> = {
  protected: 'bg-positive',
  'at-risk': 'bg-warning',
  'not-scanned': 'bg-faint',
};

export interface StatusBadgeProps {
  status: ProtectionStatus;
}

/** Protection state as one pale-tint pill with a status dot. */
export function StatusBadge({ status }: StatusBadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap ${STYLES[status]}`}
    >
      <span aria-hidden="true" className={`size-1.5 rounded-full ${DOT_STYLES[status]}`} />
      {LABELS[status]}
    </span>
  );
}
