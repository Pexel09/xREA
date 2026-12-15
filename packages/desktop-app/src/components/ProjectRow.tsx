import { useEffect, useRef, useState } from 'react';
import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
} from 'react';
import { Icon } from './Icon';
import { InlineNameInput } from './InlineNameInput';
import { riskBand } from '../projects/projectRegistry';
import type {
  ProjectGroupRecord,
  ProjectRecord,
} from '../projects/projectRegistry';

const BAND_DOT = {
  low: 'bg-light-secondary',
  moderate: 'bg-light-tertiary',
  high: 'bg-oxblood',
  critical: 'bg-light-error',
} as const;

function statusLabel(project: ProjectRecord, stale: boolean): string {
  if (project.pathStatus === 'missing') return 'Missing';
  if (stale) return 'Stale';
  return project.lastRiskScore === null ? 'New' : String(project.lastRiskScore);
}

export interface ProjectRowProps {
  project: ProjectRecord;
  active: boolean;
  stale: boolean;
  groups: readonly ProjectGroupRecord[];
  editing: boolean;
  menuOpen: boolean;
  dropPosition: 'before' | 'after' | null;
  onSelect: () => void;
  onStartRename: () => void;
  onSubmitRename: (name: string) => void;
  onCancelRename: () => void;
  onToggleMenu: () => void;
  onCloseMenu: () => void;
  onRemove: () => void;
  onReveal: () => void;
  onMove: (groupId: number | null) => void;
  /**
   * Starts mouse-based reordering. HTML5 drag events are unusable in the
   * packaged Windows app because Tauri's native file-drop handler (needed for
   * adding folders) intercepts them; plain mouse events are not affected.
   */
  onReorderMouseDown: (event: ReactMouseEvent) => void;
  /** Keyboard equivalent: moves the project within its current group. */
  onReorderKey: (direction: 'up' | 'down') => void;
}

/**
 * One project in the sidebar tree: switch, status, and the per-project menu
 * (rename, move to group, reveal, remove from list). Removal only drops the
 * registry row; the folder on disk is never deleted. Draggable for reorder.
 */
export function ProjectRow({
  project,
  active,
  stale,
  groups,
  editing,
  menuOpen,
  dropPosition,
  onSelect,
  onStartRename,
  onSubmitRename,
  onCancelRename,
  onToggleMenu,
  onCloseMenu,
  onRemove,
  onReveal,
  onMove,
  onReorderMouseDown,
  onReorderKey,
}: ProjectRowProps) {
  const missing = project.pathStatus === 'missing';
  const dot = missing
    ? 'bg-light-error'
    : stale
      ? 'bg-light-tertiary'
      : project.lastRiskScore === null
        ? 'bg-light-outline'
        : BAND_DOT[riskBand(project.lastRiskScore)];

  // Fixed coordinates keep the menu visible even when the sidebar tree is
  // scrollable; the parent closes it on scroll and resize.
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [menuPosition, setMenuPosition] = useState<
    ({ left: number; maxHeight: number } & ({ top: number } | { bottom: number })) | null
  >(null);
  useEffect(() => {
    if (!menuOpen) {
      setMenuPosition(null);
      return;
    }
    const rect = triggerRef.current?.getBoundingClientRect();
    const viewportHeight = window.innerHeight;
    const spaceBelow = viewportHeight - (rect?.bottom ?? 0) - 8;
    const spaceAbove = (rect?.top ?? 0) - 8;
    const left = Math.max(8, (rect?.right ?? 0) - 208);
    // Flip above the trigger when below is tighter, and always cap the
    // height so every action stays reachable (the menu scrolls internally).
    setMenuPosition(
      spaceBelow >= 240 || spaceBelow >= spaceAbove
        ? { top: (rect?.bottom ?? 0) + 4, left, maxHeight: Math.max(96, spaceBelow) }
        : {
            bottom: viewportHeight - (rect?.top ?? 0) + 4,
            left,
            maxHeight: Math.max(96, spaceAbove),
          },
    );
  }, [menuOpen]);

  // Focus the first action as soon as the fixed-position menu exists.
  useEffect(() => {
    if (!menuOpen || menuPosition === null) return;
    menuRef.current
      ?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')
      ?.focus();
  }, [menuOpen, menuPosition]);

  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Tab') {
      // Actions are tabIndex -1, so the browser's default Tab already moves
      // focus outside the menu; remove the menu after that default action.
      setTimeout(onCloseMenu, 0);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      onCloseMenu();
      triggerRef.current?.focus();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const items = [
      ...(menuRef.current?.querySelectorAll<HTMLElement>(
        '[role="menuitem"]:not([disabled])',
      ) ?? []),
    ];
    if (items.length === 0) return;
    event.preventDefault();
    const index = items.indexOf(document.activeElement as HTMLElement);
    const delta = event.key === 'ArrowDown' ? 1 : -1;
    const next =
      index === -1 ? 0 : (index + delta + items.length) % items.length;
    items[next]?.focus();
  };

  return (
    <li
      data-project-row-id={project.id}
      className="group relative"
    >
      {dropPosition !== null && (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute inset-x-2 z-10 h-0.5 rounded-full bg-oxblood ${
            dropPosition === 'before' ? 'top-0' : 'bottom-0'
          }`}
        />
      )}

      {editing ? (
        <div className="px-gutter-xs py-gutter-xs">
          <InlineNameInput
            initialValue={project.displayName}
            label={`Rename ${project.displayName}`}
            onSubmit={onSubmitRename}
            onCancel={onCancelRename}
          />
        </div>
      ) : (
        <div className="relative">
          <button
            type="button"
            onClick={onSelect}
            aria-current={active ? 'true' : undefined}
            title={project.path}
            className={`project-item w-full px-gutter-sm py-gutter-xs rounded-sm flex items-center justify-between gap-gutter-sm text-left ${
              active
                ? 'bg-light-surface-container-highest border border-oxblood'
                : 'hover:bg-light-surface-container-high transition-colors duration-state-change'
            }`}
          >
            <span className="inline-flex items-center gap-gutter-sm min-w-0">
              <span
                aria-hidden="true"
                className={`w-2 h-2 rounded-full shrink-0 ${dot}`}
              />
              <span
                className={`font-body text-body-sm truncate ${
                  active
                    ? 'text-light-on-surface'
                    : 'text-light-on-surface-variant'
                }`}
              >
                {project.displayName}
              </span>
            </span>
            <span
              className={`shrink-0 font-mono text-mono-sm tabular-nums ${
                active ? 'text-oxblood' : 'text-light-secondary'
              }`}
            >
              {statusLabel(project, stale)}
            </span>
          </button>

          <div className="absolute top-1/2 right-1 flex -translate-y-1/2 items-center gap-0.5">
            <button
              type="button"
              aria-label={`Reorder ${project.displayName}`}
              title="Drag to reorder"
              onMouseDown={onReorderMouseDown}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') {
                  return;
                }
                event.preventDefault();
                onReorderKey(event.key === 'ArrowUp' ? 'up' : 'down');
              }}
              className="inline-flex cursor-grab touch-none items-center justify-center text-light-on-surface-variant hover:text-oxblood transition-colors duration-state-change active:cursor-grabbing md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100"
            >
              <Icon name="grip" size={12} />
            </button>
            <button
              ref={triggerRef}
              type="button"
              onClick={onToggleMenu}
              aria-label={`Project actions for ${project.displayName}`}
              aria-expanded={menuOpen}
              data-project-menu-trigger
              className="inline-flex size-6 items-center justify-center text-light-on-surface-variant hover:text-oxblood transition-colors duration-state-change md:opacity-0 md:group-hover:opacity-100 aria-expanded:opacity-100"
            >
              <Icon name="more" size={12} />
            </button>
          </div>

          {menuOpen && menuPosition !== null && (
            <div
              ref={menuRef}
              role="menu"
              aria-label={`Actions for ${project.displayName}`}
              data-project-menu="project"
              onKeyDown={handleMenuKeyDown}
              style={{
                position: 'fixed',
                left: menuPosition.left,
                maxHeight: menuPosition.maxHeight,
                ...('top' in menuPosition
                  ? { top: menuPosition.top }
                  : { bottom: menuPosition.bottom }),
              }}
              className="z-50 w-52 overflow-y-auto overscroll-contain bg-light-surface-container-lowest border border-light-outline rounded-sm p-gutter-xs min-w-[180px]"
            >
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                onClick={onStartRename}
                className="w-full text-left px-gutter-sm py-gutter-xs rounded-sm font-body text-body-sm text-light-on-surface hover:bg-light-surface-container-high disabled:opacity-40 disabled:pointer-events-none"
              >
                Rename
              </button>

              <p className="px-gutter-sm pt-gutter-sm pb-gutter-xs font-mono text-label-sm uppercase text-light-on-surface-variant">
                Move to
              </p>
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                disabled={project.groupId === null}
                onClick={() => onMove(null)}
                className="w-full text-left px-gutter-sm py-gutter-xs rounded-sm font-body text-body-sm text-light-on-surface hover:bg-light-surface-container-high disabled:opacity-40 disabled:pointer-events-none"
              >
                Ungrouped
              </button>
              {groups.map((group) => (
                <button
                  key={group.id}
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  disabled={project.groupId === group.id}
                  onClick={() => onMove(group.id)}
                  className="w-full text-left px-gutter-sm py-gutter-xs rounded-sm font-body text-body-sm text-light-on-surface hover:bg-light-surface-container-high disabled:opacity-40 disabled:pointer-events-none"
                >
                  {group.name}
                </button>
              ))}

              <div className="my-gutter-xs border-t border-light-outline-variant" />
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                onClick={onReveal}
                className="w-full text-left px-gutter-sm py-gutter-xs rounded-sm font-body text-body-sm text-light-on-surface hover:bg-light-surface-container-high disabled:opacity-40 disabled:pointer-events-none"
              >
                Reveal in Explorer
              </button>
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                onClick={onRemove}
                className="w-full text-left px-gutter-sm py-gutter-xs rounded-sm font-body text-body-sm text-light-error hover:bg-light-surface-container-high disabled:opacity-40 disabled:pointer-events-none"
              >
                Remove from list
              </button>
            </div>
          )}
        </div>
      )}
    </li>
  );
}
