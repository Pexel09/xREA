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
    'px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container-highest text-oxblood border border-oxblood font-mono text-label-sm uppercase';
  if (onRescan === undefined) {
    return <span className={className}>Stale</span>;
  }
  return (
    <button type="button" onClick={onRescan} className={className}>
      Stale — rescan?
    </button>
  );
}
