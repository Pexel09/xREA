import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Icon } from './Icon';
import { InlineNameInput } from './InlineNameInput';
import type { ProjectGroupRecord } from '../projects/projectRegistry';

export interface ProjectGroupHeaderProps {
  group: ProjectGroupRecord;
  projectCount: number;
  editing: boolean;
  menuOpen: boolean;
  dropActive: boolean;
  /** Rendered state: true during search even when the group is collapsed. */
  expanded: boolean;
  onToggle: () => void;
  onStartRename: () => void;
  onSubmitRename: (name: string) => void;
  onCancelRename: () => void;
  onToggleMenu: () => void;
  onCloseMenu: () => void;
  onDelete: () => void;
}

/**
 * A collapsible group header: name, member count, rename/delete menu, and a
 * drop target that moves a dragged project into the group.
 */
export function ProjectGroupHeader({
  group,
  projectCount,
  editing,
  menuOpen,
  dropActive,
  expanded,
  onToggle,
  onStartRename,
  onSubmitRename,
  onCancelRename,
  onToggleMenu,
  onCloseMenu,
  onDelete,
}: ProjectGroupHeaderProps) {
  // Same fixed-position menu strategy as the project row: a group near the
  // bottom of a scrollable tree must not clip its own menu.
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
    const left = Math.max(8, (rect?.right ?? 0) - 176);
    setMenuPosition(
      spaceBelow >= 160 || spaceBelow >= spaceAbove
        ? { top: (rect?.bottom ?? 0) + 4, left, maxHeight: Math.max(96, spaceBelow) }
        : {
            bottom: viewportHeight - (rect?.top ?? 0) + 4,
            left,
            maxHeight: Math.max(96, spaceAbove),
          },
    );
  }, [menuOpen]);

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
    <div
      className={`group relative rounded-sm transition-colors duration-state-change ${
        dropActive ? 'bg-light-surface-container-highest' : ''
      }`}
    >
      {editing ? (
        <div className="px-gutter-xs py-gutter-xs">
          <InlineNameInput
            initialValue={group.name}
            label={`Rename group ${group.name}`}
            onSubmit={onSubmitRename}
            onCancel={onCancelRename}
          />
        </div>
      ) : (
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onToggle}
            aria-label={`Toggle group ${group.name}`}
            aria-expanded={expanded}
            className="inline-flex items-center gap-gutter-xs font-body text-body-sm text-light-on-surface-variant hover:text-oxblood transition-colors duration-state-change flex-1 min-w-0 text-left"
          >
            <Icon
              name="chevronDown"
              size={12}
              className={`shrink-0 transition-transform ${
                expanded ? '' : '-rotate-90'
              }`}
            />
            <span className="truncate">{group.name}</span>
            <span className="shrink-0 tabular-nums font-mono text-mono-sm text-light-on-surface-variant">
              {projectCount}
            </span>
          </button>
          <button
            ref={triggerRef}
            type="button"
            onClick={onToggleMenu}
            aria-label={`Group actions for ${group.name}`}
            aria-expanded={menuOpen}
            data-project-menu-trigger
            className="inline-flex size-6 shrink-0 items-center justify-center text-light-on-surface-variant hover:text-oxblood transition-colors duration-state-change md:opacity-0 md:group-hover:opacity-100 aria-expanded:opacity-100"
          >
            <Icon name="more" size={12} />
          </button>
        </div>
      )}

      {menuOpen && menuPosition !== null && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={`Actions for group ${group.name}`}
          data-project-menu="group"
          onKeyDown={handleMenuKeyDown}
          style={{
            position: 'fixed',
            left: menuPosition.left,
            maxHeight: menuPosition.maxHeight,
            ...('top' in menuPosition
              ? { top: menuPosition.top }
              : { bottom: menuPosition.bottom }),
          }}
          className="z-50 w-44 overflow-y-auto overscroll-contain bg-light-surface-container-lowest border border-light-outline rounded-sm p-gutter-xs min-w-[180px]"
        >
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            onClick={onStartRename}
            className="w-full text-left px-gutter-sm py-gutter-xs rounded-sm font-body text-body-sm text-light-on-surface hover:bg-light-surface-container-high disabled:opacity-40 disabled:pointer-events-none"
          >
            Rename group
          </button>
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            onClick={onDelete}
            className="w-full text-left px-gutter-sm py-gutter-xs rounded-sm font-body text-body-sm text-light-error hover:bg-light-surface-container-high disabled:opacity-40 disabled:pointer-events-none"
          >
            Delete group
          </button>
        </div>
      )}
    </div>
  );
}
