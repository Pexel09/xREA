import { useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { Icon } from './Icon';
import { InlineNameInput } from './InlineNameInput';
import { ProjectGroupHeader } from './ProjectGroupHeader';
import { ProjectRow } from './ProjectRow';
import {
  arrangeProjectMove,
  buildProjectTree,
} from '../projects/projectTree';
import type {
  ProjectGroupRecord,
  ProjectRecord,
} from '../projects/projectRegistry';
import type { ProjectArrangement } from '../projects/projectRegistryClient';

export interface ProjectSwitcherProps {
  projects: readonly ProjectRecord[];
  groups: readonly ProjectGroupRecord[];
  activeProjectId: number | null;
  staleProjectIds: ReadonlySet<number>;
  canAdd: boolean;
  onSelect: (id: number) => void;
  onAdd: () => void;
  onRemove: (id: number) => void;
  onRename: (id: number, name: string) => void;
  onReveal: (id: number) => void;
  onArrange: (arrangement: readonly ProjectArrangement[]) => void;
  onCreateGroup: (name: string) => void;
  onRenameGroup: (id: number, name: string) => void;
  onDeleteGroup: (id: number) => void;
  onToggleGroup: (id: number) => void;
}

type Editing =
  | { kind: 'project'; id: number }
  | { kind: 'group'; id: number }
  | { kind: 'new-group' }
  | null;

type OpenMenu =
  | { kind: 'project'; id: number }
  | { kind: 'group'; id: number }
  | null;

type DropTarget =
  | { kind: 'project'; id: number; position: 'before' | 'after' }
  | { kind: 'group'; id: number }
  | { kind: 'ungrouped' }
  | null;

/**
 * The full project tree: search, ungrouped projects pinned above collapsible
 * groups, per-project/group menus, and drag-to-reorder within or across
 * groups. Collapse state and ordering are persisted through the registry.
 */
export function ProjectSwitcher({
  projects,
  groups,
  activeProjectId,
  staleProjectIds,
  canAdd,
  onSelect,
  onAdd,
  onRemove,
  onRename,
  onReveal,
  onArrange,
  onCreateGroup,
  onRenameGroup,
  onDeleteGroup,
  onToggleGroup,
}: ProjectSwitcherProps) {
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<Editing>(null);
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget>(null);

  const tree = useMemo(
    () => buildProjectTree(groups, projects, query),
    [groups, projects, query],
  );


  useEffect(() => {
    if (openMenu === null) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (
        target.closest('[data-project-menu]') !== null ||
        target.closest('[data-project-menu-trigger]') !== null
      ) {
        return;
      }
      setOpenMenu(null);
    };
    // A fixed-position menu would drift away from its trigger on scroll,
    // but scrolling inside the menu itself must not close it.
    const closeOnScroll = (event: Event) => {
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest('[data-project-menu]') !== null
      ) {
        return;
      }
      setOpenMenu(null);
    };
    const closeMenu = () => setOpenMenu(null);
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('scroll', closeOnScroll, true);
    window.addEventListener('resize', closeMenu);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('scroll', closeOnScroll, true);
      window.removeEventListener('resize', closeMenu);
    };
  }, [openMenu]);

  const dropTargetRef = useRef<DropTarget>(null);
  dropTargetRef.current = dropTarget;

  const arrange = (
    dragged: number,
    targetGroupId: number | null,
    targetIndex: number | null,
  ) => {
    const arrangement = arrangeProjectMove(
      groups,
      projects,
      dragged,
      targetGroupId,
      targetIndex,
    );
    if (arrangement.length > 0) onArrange(arrangement);
  };

  const dropOnProject = (
    dragged: number,
    targetId: number,
    position: 'before' | 'after',
  ) => {
    const target = projects.find((project) => project.id === targetId);
    // Dropping a project onto itself must be a no-op, not "move to end".
    if (target === undefined || target.id === dragged) return;
    const groupId =
      target.groupId !== null &&
      groups.some((group) => group.id === target.groupId)
        ? target.groupId
        : null;
    // The index is computed after removing the dragged project, matching
    // arrangeProjectMove's own removal step. A project pointing at a deleted
    // group is treated as ungrouped, exactly as the tree renders it.
    const groupOf = (project: ProjectRecord): number | null =>
      project.groupId !== null &&
      groups.some((group) => group.id === project.groupId)
        ? project.groupId
        : null;
    const bucket = projects
      .filter(
        (project) => project.id !== dragged && groupOf(project) === groupId,
      )
      .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
    const targetIndex = bucket.findIndex((project) => project.id === targetId);
    arrange(
      dragged,
      groupId,
      targetIndex === -1
        ? null
        : targetIndex + (position === 'after' ? 1 : 0),
    );
  };

  /** Arrow-key reorder: one step within the project's current group. */
  const moveByKeyboard = (projectId: number, direction: 'up' | 'down') => {
    const project = projects.find((entry) => entry.id === projectId);
    if (project === undefined) return;
    const groupOf = (entry: ProjectRecord): number | null =>
      entry.groupId !== null &&
      groups.some((group) => group.id === entry.groupId)
        ? entry.groupId
        : null;
    const groupId = groupOf(project);
    const bucket = projects
      .filter((entry) => groupOf(entry) === groupId)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
    const index = bucket.findIndex((entry) => entry.id === projectId);
    if (index === -1) return;
    const insertIndex = direction === 'up' ? index - 1 : index + 1;
    if (insertIndex < 0 || insertIndex >= bucket.length) return;
    arrange(projectId, groupId, insertIndex);
  };

  /**
   * Mouse-based reorder. The packaged Windows app keeps Tauri's native
   * drag-drop handler (so folders can be dropped in to add projects), which
   * suppresses HTML5 drag events; plain mouse events are unaffected.
   */
  const startReorderDrag = (
    event: ReactMouseEvent,
    projectId: number,
  ) => {
    if (event.button !== 0) return;
    event.preventDefault();
    setOpenMenu(null);

    const move = (moveEvent: MouseEvent) => {
      const element =
        typeof document.elementFromPoint === 'function'
          ? document.elementFromPoint(moveEvent.clientX, moveEvent.clientY)
          : null;
      const closest = (selector: string): HTMLElement | null =>
        element instanceof Element
          ? element.closest<HTMLElement>(selector)
          : null;

      const row = closest('[data-project-row-id]');
      if (row !== null) {
        const id = Number(row.dataset.projectRowId);
        const rect = row.getBoundingClientRect();
        setDropTarget({
          kind: 'project',
          id,
          position:
            moveEvent.clientY < rect.top + rect.height / 2 ? 'before' : 'after',
        });
        return;
      }
      const group = closest('[data-group-drop-id]');
      if (group !== null) {
        setDropTarget({ kind: 'group', id: Number(group.dataset.groupDropId) });
        return;
      }
      setDropTarget(
        closest('[data-ungrouped-drop]') === null
          ? null
          : { kind: 'ungrouped' },
      );
    };

    const finish = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', finish);
      const target = dropTargetRef.current;
      setDropTarget(null);
      if (target === null) return;
      if (target.kind === 'project') {
        dropOnProject(projectId, target.id, target.position);
      } else if (target.kind === 'group') {
        arrange(projectId, target.id, null);
      } else {
        arrange(projectId, null, null);
      }
    };

    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', finish, { once: true });
  };

  return (
    <div className="p-gutter-md border-b border-light-outline-variant flex flex-col gap-gutter-sm">
      <div className="flex items-center justify-between">
        <span className="font-label text-label-sm uppercase text-oxblood">
          Projects
        </span>
        <button
          type="button"
          onClick={onAdd}
          disabled={!canAdd}
          aria-label="Add project"
          title={
            canAdd
              ? 'Add a project folder'
              : 'Adding projects is available in the desktop app'
          }
          data-project-menu-trigger
          className="w-6 h-6 rounded-sm inline-flex items-center justify-center text-light-on-surface-variant hover:text-light-on-surface hover:bg-light-surface-container-high transition-colors duration-state-change disabled:opacity-40"
        >
          <Icon name="plus" className="text-title-md" />
        </button>
      </div>

      <div className="relative">
        <input
          id="project-filter"
          type="text"
          aria-label="Filter projects"
          placeholder="Filter projects or groups"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="w-full px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container-lowest border border-light-outline text-body-sm text-light-on-surface placeholder:text-light-on-surface-variant focus:border-oxblood focus:outline-none focus-visible:ring-2 focus-visible:ring-oxblood"
        />
      </div>

      {projects.length === 0 && groups.length === 0 ? (
        <p className="font-body text-body-sm text-light-on-surface-variant px-gutter-sm py-gutter-xs">
          No projects yet. Add a folder to start.
        </p>
      ) : tree.ungrouped.length === 0 && tree.groups.length === 0 ? (
        <p className="font-body text-body-sm text-light-on-surface-variant px-gutter-sm py-gutter-xs">
          No projects match “{query.trim()}”.
        </p>
      ) : (
        <div className="md:max-h-72 md:overflow-y-auto">
          <div
            data-ungrouped-drop
            className={`rounded-sm ${
              dropTarget?.kind === 'ungrouped'
                ? 'bg-light-surface-container-highest'
                : ''
            }`}
          >
            {tree.groups.length > 0 && (
              <p className="font-mono text-label-sm uppercase text-light-on-surface-variant px-gutter-sm pt-gutter-sm">
                Ungrouped
              </p>
            )}
            <ul className="flex flex-col gap-gutter-xs">
              {tree.ungrouped.map((project) => (
                <ProjectRow
                  key={project.id}
                  project={project}
                  active={project.id === activeProjectId}
                  stale={staleProjectIds.has(project.id)}
                  groups={groups}
                  editing={
                    editing?.kind === 'project' && editing.id === project.id
                  }
                  menuOpen={
                    openMenu?.kind === 'project' && openMenu.id === project.id
                  }
                  dropPosition={
                    dropTarget?.kind === 'project' &&
                    dropTarget.id === project.id
                      ? dropTarget.position
                      : null
                  }
                  onSelect={() => onSelect(project.id)}
                  onStartRename={() => {
                    setOpenMenu(null);
                    setEditing({ kind: 'project', id: project.id });
                  }}
                  onSubmitRename={(name) => {
                    onRename(project.id, name);
                    setEditing(null);
                  }}
                  onCancelRename={() => setEditing(null)}
                  onToggleMenu={() =>
                    setOpenMenu((previous) =>
                      previous?.kind === 'project' && previous.id === project.id
                        ? null
                        : { kind: 'project', id: project.id },
                    )
                  }
                  onCloseMenu={() => setOpenMenu(null)}
                  onRemove={() => {
                    setOpenMenu(null);
                    onRemove(project.id);
                  }}
                  onReveal={() => {
                    setOpenMenu(null);
                    onReveal(project.id);
                  }}
                  onMove={(groupId) => {
                    setOpenMenu(null);
                    const arrangement = arrangeProjectMove(
                      groups,
                      projects,
                      project.id,
                      groupId,
                      null,
                    );
                    if (arrangement.length > 0) onArrange(arrangement);
                  }}
                  onReorderMouseDown={(event) =>
                    startReorderDrag(event, project.id)
                  }
                  onReorderKey={(direction) =>
                    moveByKeyboard(project.id, direction)
                  }
                />
              ))}
            </ul>
          </div>

          {tree.groups.map((section) => {
            const expanded =
              !section.group.collapsed || query.trim().length > 0;
            return (
              <div
                key={section.group.id}
                data-group-drop-id={section.group.id}
                className="mt-gutter-sm"
              >
                <ProjectGroupHeader
                  group={section.group}
                  projectCount={
                    projects.filter(
                      (project) => project.groupId === section.group.id,
                    ).length
                  }
                  editing={
                    editing?.kind === 'group' &&
                    editing.id === section.group.id
                  }
                  menuOpen={
                    openMenu?.kind === 'group' &&
                    openMenu.id === section.group.id
                  }
                  dropActive={
                    dropTarget?.kind === 'group' &&
                    dropTarget.id === section.group.id
                  }
                  expanded={expanded}
                  onToggle={() => onToggleGroup(section.group.id)}
                  onStartRename={() => {
                    setOpenMenu(null);
                    setEditing({ kind: 'group', id: section.group.id });
                  }}
                  onSubmitRename={(name) => {
                    onRenameGroup(section.group.id, name);
                    setEditing(null);
                  }}
                  onCancelRename={() => setEditing(null)}
                  onToggleMenu={() =>
                    setOpenMenu((previous) =>
                      previous?.kind === 'group' &&
                      previous.id === section.group.id
                        ? null
                        : { kind: 'group', id: section.group.id },
                    )
                  }
                  onCloseMenu={() => setOpenMenu(null)}
                  onDelete={() => {
                    setOpenMenu(null);
                    onDeleteGroup(section.group.id);
                  }}
                />
                {expanded && (
                  <ul className="flex flex-col gap-gutter-xs pl-gutter-sm">
                    {section.projects.map((project) => (
                      <ProjectRow
                        key={project.id}
                        project={project}
                        active={project.id === activeProjectId}
                        stale={staleProjectIds.has(project.id)}
                        groups={groups}
                        editing={
                          editing?.kind === 'project' &&
                          editing.id === project.id
                        }
                        menuOpen={
                          openMenu?.kind === 'project' &&
                          openMenu.id === project.id
                        }
                        dropPosition={
                          dropTarget?.kind === 'project' &&
                          dropTarget.id === project.id
                            ? dropTarget.position
                            : null
                        }
                        onSelect={() => onSelect(project.id)}
                        onStartRename={() => {
                          setOpenMenu(null);
                          setEditing({ kind: 'project', id: project.id });
                        }}
                        onSubmitRename={(name) => {
                          onRename(project.id, name);
                          setEditing(null);
                        }}
                        onCancelRename={() => setEditing(null)}
                        onToggleMenu={() =>
                          setOpenMenu((previous) =>
                            previous?.kind === 'project' &&
                            previous.id === project.id
                              ? null
                              : { kind: 'project', id: project.id },
                          )
                        }
                        onCloseMenu={() => setOpenMenu(null)}
                        onRemove={() => {
                          setOpenMenu(null);
                          onRemove(project.id);
                        }}
                        onReveal={() => {
                          setOpenMenu(null);
                          onReveal(project.id);
                        }}
                        onMove={(groupId) => {
                          setOpenMenu(null);
                          const arrangement = arrangeProjectMove(
                            groups,
                            projects,
                            project.id,
                            groupId,
                            null,
                          );
                          if (arrangement.length > 0) onArrange(arrangement);
                        }}
                        onReorderMouseDown={(event) =>
                          startReorderDrag(event, project.id)
                        }
                        onReorderKey={(direction) =>
                          moveByKeyboard(project.id, direction)
                        }
                      />
                    ))}
                    {section.projects.length === 0 && (
                      <li className="font-body text-body-sm text-light-on-surface-variant px-gutter-sm py-gutter-xs">
                        Drop a project here.
                      </li>
                    )}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      )}

      {editing?.kind === 'new-group' ? (
        <div className="mt-gutter-xs">
          <InlineNameInput
            initialValue=""
            label="New group name"
            placeholder="Group name"
            onSubmit={(name) => {
              onCreateGroup(name);
              setEditing(null);
            }}
            onCancel={() => setEditing(null)}
          />
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setEditing({ kind: 'new-group' })}
          aria-label="+ New group"
          className="mt-gutter-xs inline-flex items-center gap-gutter-xs text-light-on-surface-variant hover:text-oxblood transition-colors duration-state-change"
        >
          <Icon name="plus" className="text-body-md" />
          <span className="font-body text-body-sm">New group</span>
        </button>
      )}
    </div>
  );
}
