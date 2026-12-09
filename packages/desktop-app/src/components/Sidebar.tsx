import { Icon } from './Icon';
import { ProjectSwitcher } from './ProjectSwitcher';
import { SidebarNavItem } from './SidebarNavItem';
import type {
  ProjectGroupRecord,
  ProjectRecord,
} from '../projects/projectRegistry';
import type { ProjectArrangement } from '../projects/projectRegistryClient';

export type ScreenName =
  | 'overview'
  | 'scan'
  | 'results'
  | 'logic'
  | 'protect'
  | 'reports'
  | 'settings';

export interface SidebarProps {
  screen: ScreenName;
  projectName: string;
  findingsCount: number;
  footerNote: string;
  projects: readonly ProjectRecord[];
  groups: readonly ProjectGroupRecord[];
  activeProjectId: number | null;
  staleProjectIds: ReadonlySet<number>;
  canAddProject: boolean;
  onNavigate: (screen: ScreenName) => void;
  onSelectProject: (id: number) => void;
  onAddProject: () => void;
  onRemoveProject: (id: number) => void;
  onRenameProject: (id: number, name: string) => void;
  onRevealProject: (id: number) => void;
  onArrangeProjects: (arrangement: readonly ProjectArrangement[]) => void;
  onCreateGroup: (name: string) => void;
  onRenameGroup: (id: number, name: string) => void;
  onDeleteGroup: (id: number) => void;
  onToggleGroup: (id: number) => void;
}

/**
 * Ruled T-frame sidebar on the shared ground: product mark, the full
 * project registry (every added project, switchable), screen destinations,
 * then the data-source note. Folds to a horizontal bar on narrow windows.
 */
export function Sidebar({
  screen,
  projectName,
  findingsCount,
  footerNote,
  projects,
  groups,
  activeProjectId,
  staleProjectIds,
  canAddProject,
  onNavigate,
  onSelectProject,
  onAddProject,
  onRemoveProject,
  onRenameProject,
  onRevealProject,
  onArrangeProjects,
  onCreateGroup,
  onRenameGroup,
  onDeleteGroup,
  onToggleGroup,
}: SidebarProps) {
  return (
    <aside className="flex shrink-0 flex-col bg-ground md:sticky md:top-0 md:h-screen md:w-60 md:border-r md:border-line">
      <div className="flex items-center gap-2.5 px-4 pt-4 pb-2 md:pt-5">
        <Icon name="mark" size={24} />
        <div className="min-w-0">
          <p className="text-[15px] leading-5 font-semibold">xREA</p>
          <p className="truncate text-xs text-faint">{projectName}</p>
        </div>
      </div>

      <ProjectSwitcher
        projects={projects}
        groups={groups}
        activeProjectId={activeProjectId}
        staleProjectIds={staleProjectIds}
        canAdd={canAddProject}
        onSelect={onSelectProject}
        onAdd={onAddProject}
        onRemove={onRemoveProject}
        onRename={onRenameProject}
        onReveal={onRevealProject}
        onArrange={onArrangeProjects}
        onCreateGroup={onCreateGroup}
        onRenameGroup={onRenameGroup}
        onDeleteGroup={onDeleteGroup}
        onToggleGroup={onToggleGroup}
      />

      <nav aria-label="Screens" className="px-3 pb-3 md:flex-1 md:overflow-y-auto md:pb-4">
        <p className="hidden px-3 pt-2 pb-1.5 text-xs text-faint md:block">Scan</p>
        <div className="flex gap-1 overflow-x-auto md:flex-col md:overflow-visible">
          <SidebarNavItem
            icon="overview"
            label="Overview"
            active={screen === 'overview'}
            onSelect={() => onNavigate('overview')}
          />
          <SidebarNavItem
            icon="scan"
            label="Scan project"
            active={screen === 'scan'}
            onSelect={() => onNavigate('scan')}
          />
          <SidebarNavItem
            icon="results"
            label="Results"
            active={screen === 'results'}
            badgeCount={findingsCount}
            onSelect={() => onNavigate('results')}
          />
          <SidebarNavItem
            icon="eye"
            label="Logic review"
            active={screen === 'logic'}
            onSelect={() => onNavigate('logic')}
          />
          <SidebarNavItem
            icon="shieldCheck"
            label="Protect"
            active={screen === 'protect'}
            onSelect={() => onNavigate('protect')}
          />
          <SidebarNavItem
            icon="chart"
            label="Reports"
            active={screen === 'reports'}
            onSelect={() => onNavigate('reports')}
          />
          <SidebarNavItem
            icon="gear"
            label="Settings"
            active={screen === 'settings'}
            onSelect={() => onNavigate('settings')}
          />
        </div>
      </nav>

      <p className="hidden border-t border-line px-4 py-3 text-xs text-faint md:block">
        {footerNote}
      </p>
    </aside>
  );
}
