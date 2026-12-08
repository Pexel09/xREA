import { Icon } from './Icon';
import { SidebarNavItem } from './SidebarNavItem';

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
  onNavigate: (screen: ScreenName) => void;
}

/**
 * Ruled T-frame sidebar on the shared ground: product mark and project
 * scope at the top, screen destinations, then the not-yet-built ship steps
 * shown honestly as disabled. Folds to a horizontal bar on narrow windows.
 */
export function Sidebar({
  screen,
  projectName,
  findingsCount,
  footerNote,
  onNavigate,
}: SidebarProps) {
  return (
    <aside className="flex shrink-0 flex-col bg-ground md:h-screen md:w-60 md:border-r md:border-line md:sticky md:top-0">
      <div className="flex items-center gap-2.5 px-4 pt-4 pb-2 md:pt-5">
        <Icon name="mark" size={24} />
        <div className="min-w-0">
          <p className="text-[15px] leading-5 font-semibold">xREA</p>
          <p className="truncate text-xs text-faint">{projectName}</p>
        </div>
      </div>

      <nav aria-label="Screens" className="px-3 pb-3 md:flex-1 md:overflow-y-auto md:pb-4">
        <p className="hidden px-3 pt-3 pb-1.5 text-xs text-faint md:block">Scan</p>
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
