import { StatusBadge } from './StatusBadge';
import type { ProtectionStatus } from './StatusBadge';

export interface TopBarProps {
  screenLabel: string;
  protection: ProtectionStatus;
  lastScanLabel: string | null;
}

/**
 * 64px ruled top bar carrying real state: where you are, when the project
 * was last scanned, and the protection status. Never blank filler.
 */
export function TopBar({ screenLabel, protection, lastScanLabel }: TopBarProps) {
  return (
    <header className="flex h-16 shrink-0 items-center gap-4 border-b border-line px-4 md:px-6">
      <p className="text-sm">
        <span className="text-faint">xREA</span>
        <span aria-hidden="true" className="mx-2 text-faint">
          /
        </span>
        <span className="font-medium">{screenLabel}</span>
      </p>
      <div className="ml-auto flex items-center gap-4">
        {lastScanLabel !== null && (
          <p className="hidden text-xs text-faint tabular-nums sm:block">
            Last scan {lastScanLabel}
          </p>
        )}
        <StatusBadge status={protection} />
      </div>
    </header>
  );
}
