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
  low: 'bg-positive',
  moderate: 'bg-notice',
  high: 'bg-warning',
  critical: 'bg-negative',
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
    ? 'bg-negative'
    : stale
      ? 'bg-warning'
      : project.lastRiskScore === null
        ? 'bg-faint'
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
          className={`pointer-events-none absolute inset-x-2 z-10 h-0.5 rounded-full bg-positive ${
            dropPosition === 'before' ? 'top-0' : 'bottom-0'
          }`}
        />
      )}

      {editing ? (
        <div className="px-1 py-0.5">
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
            className={`flex w-full min-w-44 items-center gap-2 rounded-lg py-2 pr-14 pl-3 text-left text-sm transition-colors md:min-w-0 ${
              active
                ? 'bg-raised text-ink'
                : 'text-muted hover:bg-raised/60 hover:text-ink'
            }`}
          >
            <span
              aria-hidden="true"
              className={`size-1.5 shrink-0 rounded-full ${dot}`}
            />
            <span className="min-w-0 flex-1 truncate">
              {project.displayName}
            </span>
            <span
              className={`shrink-0 text-[11px] tabular-nums ${
                missing
                  ? 'text-negative'
                  : stale
                    ? 'text-warning'
                    : 'text-faint'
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
              className="inline-flex cursor-grab touch-none text-faint active:cursor-grabbing focus-visible:outline-2 focus-visible:outline-white md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100"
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
              className="inline-flex size-6 items-center justify-center rounded-full text-faint transition-opacity hover:bg-ground hover:text-white focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-white md:opacity-0 md:group-hover:opacity-100 aria-expanded:opacity-100"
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
              className="z-50 w-52 overflow-y-auto overscroll-contain rounded-lg border border-line bg-panel p-1 shadow-2xl"
            >
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                onClick={onStartRename}
                className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-sm text-muted hover:bg-raised hover:text-white focus-visible:outline-2 focus-visible:outline-white"
              >
                Rename
              </button>

              <p className="px-2 pt-2 pb-1 text-[11px] tracking-wide text-faint uppercase">
                Move to
              </p>
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                disabled={project.groupId === null}
                onClick={() => onMove(null)}
                className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-sm text-muted hover:bg-raised hover:text-white disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-white"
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
                  className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-sm text-muted hover:bg-raised hover:text-white disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-white"
                >
                  {group.name}
                </button>
              ))}

              <div className="my-1 border-t border-line" />
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                onClick={onReveal}
                className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-sm text-muted hover:bg-raised hover:text-white focus-visible:outline-2 focus-visible:outline-white"
              >
                Reveal in Explorer
              </button>
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                onClick={onRemove}
                className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-sm text-negative hover:bg-raised focus-visible:outline-2 focus-visible:outline-white"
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
