import { useEffect, useRef } from 'react';
import { Icon } from './Icon';
import { PrimaryButton } from './PrimaryButton';

export interface AddProjectDialogProps {
  open: boolean;
  /** False in a plain browser preview: no native folder dialog exists. */
  canBrowse: boolean;
  onClose: () => void;
  onBrowse: () => void;
}

/**
 * Add-project card: drop a folder anywhere on the window, or pick it from
 * the machine with the native folder dialog. Projects stay on disk and are
 * scanned in place, so size is never a constraint.
 */
export function AddProjectDialog({
  open,
  canBrowse,
  onClose,
  onBrowse,
}: AddProjectDialogProps) {
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-parchment-ground/80 flex items-center justify-center p-gutter-lg"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Add a project"
        className="bg-light-surface-container-low border border-light-outline shadow-xl p-gutter-xl flex flex-col gap-gutter-md max-w-lg w-full"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-gutter-md">
          <div className="flex flex-col gap-gutter-xs">
            <h2 className="font-headline text-title-lg text-light-on-surface uppercase tracking-wider">
              Add a project
            </h2>
            <p className="font-body text-body-md text-light-on-surface-variant">
              Choose how to bring a project into the citadel.
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close add project dialog"
            className="shrink-0 inline-flex items-center justify-center rounded-sm text-light-on-surface-variant hover:text-light-on-surface transition-colors duration-state-change"
          >
            <Icon name="x" className="text-title-md" />
          </button>
        </div>

        <div className="border-2 border-dashed border-light-outline bg-light-surface-container-lowest/60 p-gutter-lg flex flex-col items-center gap-gutter-sm text-center">
          <Icon name="shield" className="text-headline-lg text-oxblood" />
          <p className="font-label text-label-lg text-light-on-surface uppercase">
            Drop a project folder
          </p>
          <p className="font-body text-body-sm text-light-on-surface-variant">
            Drag the folder anywhere over this window. It is added to your
            project list — nothing is scanned automatically.
          </p>
        </div>

        <div className="flex flex-col gap-gutter-sm">
          <PrimaryButton
            onClick={onBrowse}
            disabled={!canBrowse}
            ariaLabel="Browse folders"
          >
            <Icon name="plus" className="text-title-md" />
            Browse folders…
          </PrimaryButton>
          {!canBrowse && (
            <p className="font-body text-body-sm text-light-on-surface-variant text-center">
              The folder picker is only available in the xREA desktop app.
            </p>
          )}
        </div>

        <p className="font-body text-body-sm text-light-on-surface-variant border-t border-light-outline pt-gutter-sm">
          Projects are scanned in place on your disk. Nothing is copied or
          uploaded, so project size — even 10 GB or more — does not matter.
          All xREA tools work on any added project.
        </p>
      </div>
    </div>
  );
}
