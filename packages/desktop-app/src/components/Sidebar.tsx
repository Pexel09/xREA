import { BrandMark } from './BrandMark';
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
 * Parchment & Oxblood Citadel shell sidebar: brand shield, full project
 * registry, workspace navigation, and engine/watchtower footer.
 */
export function Sidebar({
  screen,
  projectName,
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
    <aside className="w-full lg:w-64 shrink-0 bg-light-surface-container/95 border-b lg:border-b-0 lg:border-r border-light-outline flex flex-col justify-between">
      <div className="flex flex-col">
        <a
          href="#overview"
          onClick={(event) => {
            event.preventDefault();
            onNavigate('overview');
          }}
          title="Back to xREA Citadel Landing Page"
          className="px-gutter-md py-gutter-md border-b border-light-outline flex items-center gap-gutter-sm hover:bg-light-surface-container-high transition-colors duration-state-change"
        >
          <BrandMark size={32} className="shrink-0" />
          <div className="flex flex-col">
            <span className="font-headline text-title-lg leading-none text-light-on-surface tracking-wider">
              xREA
            </span>
            <span className="font-mono text-mono-sm text-light-on-surface-variant">
              {projectName}
            </span>
          </div>
        </a>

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

        <nav
          aria-label="Workspace navigation"
          className="p-gutter-md flex flex-col gap-gutter-xs"
        >
          <span className="font-label text-label-sm uppercase text-oxblood pb-gutter-xs">
            Scan
          </span>
          <SidebarNavItem
            icon="dashboard"
            label="Overview"
            href="#overview"
            active={screen === 'overview'}
            onSelect={() => onNavigate('overview')}
          />
          <SidebarNavItem
            icon="radar"
            label="Scan project"
            href="#scan"
            active={screen === 'scan'}
            onSelect={() => onNavigate('scan')}
          />
          <SidebarNavItem
            icon="formatList"
            label="Results"
            href="#results"
            active={screen === 'results'}
            onSelect={() => onNavigate('results')}
          />
          <SidebarNavItem
            icon="visibility"
            label="Logic review"
            href="#logic"
            active={screen === 'logic'}
            onSelect={() => onNavigate('logic')}
          />
          <SidebarNavItem
            icon="shield"
            label="Protect"
            href="#protect"
            active={screen === 'protect'}
            onSelect={() => onNavigate('protect')}
          />
          <SidebarNavItem
            icon="barChart"
            label="Reports"
            href="#reports"
            active={screen === 'reports'}
            onSelect={() => onNavigate('reports')}
          />
          <SidebarNavItem
            icon="settings"
            label="Settings"
            href="#settings"
            active={screen === 'settings'}
            onSelect={() => onNavigate('settings')}
          />
        </nav>
      </div>

      <div className="p-gutter-md border-t border-light-outline-variant flex items-center justify-between gap-gutter-sm">
        <span className="font-mono text-mono-sm text-light-on-surface-variant">
          Engine v2.4.1
        </span>
        <span className="font-mono text-label-sm uppercase text-light-secondary">
          Watchtower Ready
        </span>
      </div>
    </aside>
  );
}
