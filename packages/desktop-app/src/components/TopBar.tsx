import { StatusBadge } from './StatusBadge';
import type { ProtectionStatus } from './StatusBadge';

export interface TopBarProps {
  screenLabel: string;
  protection: ProtectionStatus;
  lastScanLabel: string | null;
  /** Optional Results-only toggle for the stitch empty-state preview. */
  onToggleResultsEmpty?: () => void;
  previewingEmpty?: boolean;
  onHome?: () => void;
}

/**
 * 64px ruled top bar carrying real state: the breadcrumb to the current
 * view, when the project was last scanned, and the live protection status.
 */
export function TopBar({
  screenLabel,
  protection,
  lastScanLabel,
  onToggleResultsEmpty,
  previewingEmpty = false,
  onHome,
}: TopBarProps) {
  return (
    <header className="px-gutter-lg py-gutter-md border-b border-light-outline bg-light-surface-container-low/95 flex flex-wrap items-center justify-between gap-gutter-md">
      <div className="flex items-center gap-gutter-sm">
        <a
          href="#overview"
          onClick={(event) => {
            if (onHome !== undefined) {
              event.preventDefault();
              onHome();
            }
          }}
          className="font-headline text-body-md text-light-on-surface-variant hover:text-oxblood transition-colors duration-state-change"
        >
          xREA
        </a>
        <span className="text-light-outline" aria-hidden="true">
          /
        </span>
        <span className="font-headline text-body-md text-light-on-surface">
          {screenLabel}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-gutter-md">
        <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
          Last scan {lastScanLabel ?? '—'}
        </span>

        <StatusBadge status={protection} />

        {onToggleResultsEmpty !== undefined && (
          <button
            type="button"
            onClick={onToggleResultsEmpty}
            className="px-gutter-sm py-gutter-xs rounded-sm border border-light-outline bg-light-surface-container-lowest text-light-on-surface-variant hover:text-light-on-surface hover:border-oxblood transition-colors duration-state-change"
          >
            <span className="font-mono text-label-sm uppercase">
              {previewingEmpty ? 'Show Live Findings' : 'Preview Empty State'}
            </span>
          </button>
        )}
      </div>
    </header>
  );
}
