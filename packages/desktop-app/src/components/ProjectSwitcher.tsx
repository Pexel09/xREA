import { Icon } from './Icon';
import { riskBand } from '../projects/projectRegistry';
import type { ProjectRecord } from '../projects/projectRegistry';

const BAND_DOT = {
  low: 'bg-positive',
  moderate: 'bg-notice',
  high: 'bg-warning',
  critical: 'bg-negative',
} as const;

export interface ProjectSwitcherProps {
  projects: readonly ProjectRecord[];
  activeProjectId: number | null;
  staleProjectIds: ReadonlySet<number>;
  canAdd: boolean;
  onSelect: (id: number) => void;
  onAdd: () => void;
  onRemove: (id: number) => void;
}

function statusLabel(
  project: ProjectRecord,
  stale: boolean,
): string {
  if (project.pathStatus === 'missing') return 'Missing';
  if (stale) return 'Stale';
  return project.lastRiskScore === null ? 'New' : String(project.lastRiskScore);
}

/**
 * Every registered project, not just the open one: the active row is the
 * workspace, the others switch to it. Missing and stale projects stay
 * visible and labelled instead of disappearing or erroring.
 */
export function ProjectSwitcher({
  projects,
  activeProjectId,
  staleProjectIds,
  canAdd,
  onSelect,
  onAdd,
  onRemove,
}: ProjectSwitcherProps) {
  return (
    <section aria-labelledby="projects-heading" className="px-3 pb-2">
      <div className="flex items-center justify-between px-3 pt-3 pb-1.5">
        <h2 id="projects-heading" className="text-xs text-faint">
          Projects
        </h2>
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
          className="inline-flex size-6 items-center justify-center rounded-full text-faint transition-colors hover:bg-raised hover:text-white disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-white"
        >
          <Icon name="plus" size={14} />
        </button>
      </div>

      {projects.length === 0 ? (
        <p className="px-3 py-2 text-xs leading-5 text-muted">
          No projects yet. Add a folder to start.
        </p>
      ) : (
        <ul className="flex gap-1 overflow-x-auto md:block md:max-h-52 md:space-y-0.5 md:overflow-y-auto">
          {projects.map((project) => {
            const active = project.id === activeProjectId;
            const stale = staleProjectIds.has(project.id);
            const missing = project.pathStatus === 'missing';
            const dot =
              missing
                ? 'bg-negative'
                : stale
                  ? 'bg-warning'
                  : project.lastRiskScore === null
                    ? 'bg-faint'
                    : BAND_DOT[riskBand(project.lastRiskScore)];
            return (
              <li key={project.id} className="group relative shrink-0 md:shrink">
                <button
                  type="button"
                  onClick={() => onSelect(project.id)}
                  aria-current={active ? 'true' : undefined}
                  title={project.path}
                  className={`flex w-full min-w-44 items-center gap-2 rounded-lg py-2 pr-8 pl-3 text-left text-sm transition-colors md:min-w-0 ${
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
                {active && (
                  <button
                    type="button"
                    onClick={() => onRemove(project.id)}
                    aria-label={`Remove ${project.displayName}`}
                    className="absolute top-1/2 right-1 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded-full text-faint opacity-0 transition-opacity group-hover:opacity-100 hover:bg-ground hover:text-negative focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-white"
                  >
                    <Icon name="x" size={12} />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
