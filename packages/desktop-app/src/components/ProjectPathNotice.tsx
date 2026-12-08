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
      className="rounded-[20px] border border-warning/40 bg-warningdim px-5 py-4"
    >
      <p className="flex items-center gap-2 text-sm font-medium text-warning">
        <Icon name="alert" size={16} />
        {projectName} is missing
      </p>
      <p className="mt-1 text-sm leading-6 text-muted">
        The folder{' '}
        <span className="font-mono text-[13px] break-all">{path}</span> no
        longer exists at this path. It may have been moved or deleted.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {onRelocate !== undefined && (
          <button
            type="button"
            onClick={onRelocate}
            className="inline-flex h-8 items-center rounded-full border border-line px-3.5 text-sm text-muted transition-colors hover:border-faint hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            Locate folder…
          </button>
        )}
        {onRemove !== undefined && (
          <button
            type="button"
            onClick={onRemove}
            className="inline-flex h-8 items-center rounded-full border border-line px-3.5 text-sm text-muted transition-colors hover:border-faint hover:text-negative focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            Remove project
          </button>
        )}
      </div>
    </section>
  );
}
