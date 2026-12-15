import { Icon } from './Icon';

export interface ProjectPathNoticeProps {
  projectName: string;
  path: string;
  onRelocate?: () => void;
  onRemove?: () => void;
}

/**
 * A registered project whose folder is gone: flagged in place, never a
 * crash. The user can point it at the moved folder or drop it.
 */
export function ProjectPathNotice({
  projectName,
  path,
  onRelocate,
  onRemove,
}: ProjectPathNoticeProps) {
  return (
    <section
      role="alert"
      className="p-gutter-md bg-light-error-container border border-light-error flex flex-col gap-gutter-md"
    >
      <p className="flex items-center gap-gutter-sm font-headline text-title-md text-light-on-error-container uppercase">
        <Icon name="alert" size={16} />
        {projectName} is missing
      </p>
      <p className="font-body text-body-sm text-light-on-surface-variant">
        The folder{' '}
        <span className="font-mono text-mono-sm break-all">{path}</span> no
        longer exists at this path. It may have been moved or deleted.
      </p>
      <div className="flex flex-wrap gap-gutter-sm">
        {onRelocate !== undefined && (
          <button
            type="button"
            onClick={onRelocate}
            className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded-sm border border-light-error bg-light-surface-container-lowest text-light-on-surface hover:border-oxblood transition-colors duration-state-change font-label text-label-md uppercase"
          >
            Locate folder…
          </button>
        )}
        {onRemove !== undefined && (
          <button
            type="button"
            onClick={onRemove}
            className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded-sm border border-light-error bg-light-surface-container-lowest text-light-error hover:bg-oxblood hover:text-light-on-primary transition-colors duration-state-change font-label text-label-md uppercase"
          >
            Remove project
          </button>
        )}
      </div>
    </section>
  );
}
