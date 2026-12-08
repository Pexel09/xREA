export interface StaleBadgeProps {
  onRescan?: () => void;
}

/**
 * Files changed since the last scan. It never rescans on its own: the
 * button is the explicit "rescan now" decision, and without a handler the
 * badge is a plain status pill.
 */
export function StaleBadge({ onRescan }: StaleBadgeProps) {
  const className =
    'inline-flex items-center gap-1.5 rounded-full bg-warningdim px-2.5 py-1 text-xs font-medium whitespace-nowrap text-warning';
  if (onRescan === undefined) {
    return <span className={className}>Stale</span>;
  }
  return (
    <button
      type="button"
      onClick={onRescan}
      className={`${className} transition-colors hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-warning`}
    >
      Stale — rescan?
    </button>
  );
}
