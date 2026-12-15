import type {
  ProjectGroupRecord,
  ProjectRecord,
} from './projectRegistry';
import type { ProjectArrangement } from './projectRegistryClient';

/**
 * Pure sidebar-tree helpers: grouping, search filtering, and the arrangement
 * persisted after a drag. No React and no storage, so the tree rules are
 * unit-testable on their own.
 */

export interface ProjectGroupSection {
  group: ProjectGroupRecord;
  projects: ProjectRecord[];
}

export interface ProjectTree {
  /** Projects without a group, pinned above every group. */
  ungrouped: ProjectRecord[];
  groups: ProjectGroupSection[];
}

function byProjectOrder(a: ProjectRecord, b: ProjectRecord): number {
  return a.sortOrder - b.sortOrder || a.id - b.id;
}

function byGroupOrder(a: ProjectGroupRecord, b: ProjectGroupRecord): number {
  return a.sortOrder - b.sortOrder || a.id - b.id;
}

function matches(text: string, query: string): boolean {
  return text.toLowerCase().includes(query);
}

/**
 * Builds the Group > Project tree. A project pointing at a deleted group is
 * shown ungrouped instead of disappearing. With a query, a matching group
 * keeps all of its projects; otherwise only matching projects are shown and
 * empty groups are dropped.
 */
export function buildProjectTree(
  groups: readonly ProjectGroupRecord[],
  projects: readonly ProjectRecord[],
  query = '',
): ProjectTree {
  const needle = query.trim().toLowerCase();
  const knownGroupIds = new Set(groups.map((group) => group.id));
  const ungrouped: ProjectRecord[] = [];
  const byGroup = new Map<number, ProjectRecord[]>();
  for (const group of groups) byGroup.set(group.id, []);

  for (const project of projects) {
    const groupId =
      project.groupId !== null && knownGroupIds.has(project.groupId)
        ? project.groupId
        : null;
    if (groupId === null) ungrouped.push(project);
    else byGroup.get(groupId)?.push(project);
  }

  const orderedGroups = [...groups].sort(byGroupOrder);
  const matchesProject = (project: ProjectRecord): boolean =>
    needle.length === 0 ||
    matches(project.displayName, needle) ||
    matches(project.path, needle);

  const filteredUngrouped = ungrouped.sort(byProjectOrder).filter(matchesProject);

  const sections: ProjectGroupSection[] = [];
  for (const group of orderedGroups) {
    const members = (byGroup.get(group.id) ?? []).sort(byProjectOrder);
    const groupMatches = needle.length === 0 || matches(group.name, needle);
    const visible = groupMatches ? members : members.filter(matchesProject);
    if (needle.length > 0 && !groupMatches && visible.length === 0) continue;
    sections.push({ group, projects: visible });
  }

  return { ungrouped: filteredUngrouped, groups: sections };
}

/**
 * Reconciles a registry snapshot with newer local group state when a group
 * mutation happened while the snapshot was in flight: local entries win,
 * snapshot-only entries are added, and locally deleted ids never come back.
 */
export function reconcileGroups(
  snapshot: readonly ProjectGroupRecord[],
  local: readonly ProjectGroupRecord[],
  deletedIds: ReadonlySet<number>,
): ProjectGroupRecord[] {
  const byId = new Map<number, ProjectGroupRecord>();
  for (const group of snapshot) byId.set(group.id, group);
  for (const group of local) byId.set(group.id, group);
  return [...byId.values()]
    .filter((group) => !deletedIds.has(group.id))
    .sort(byGroupOrder);
}

/**
 * Recomputes group membership and order after a drag: the moved project is
 * inserted at `targetIndex` in the target bucket (null = end) and every
 * project is returned in tree order so one call persists the whole result.
 */
export function arrangeProjectMove(
  groups: readonly ProjectGroupRecord[],
  projects: readonly ProjectRecord[],
  projectId: number,
  targetGroupId: number | null,
  targetIndex: number | null,
): ProjectArrangement[] {
  const knownGroupIds = new Set(groups.map((group) => group.id));
  const target =
    targetGroupId !== null && knownGroupIds.has(targetGroupId)
      ? targetGroupId
      : null;
  const orderedGroups = [...groups].sort(byGroupOrder);
  const buckets = new Map<number | null, ProjectRecord[]>();
  buckets.set(null, []);
  for (const group of orderedGroups) buckets.set(group.id, []);

  let moved: ProjectRecord | null = null;
  for (const project of projects) {
    if (project.id === projectId) {
      moved = project;
      continue;
    }
    const groupId =
      project.groupId !== null && knownGroupIds.has(project.groupId)
        ? project.groupId
        : null;
    buckets.get(groupId)?.push(project);
  }
  if (moved === null) return [];

  for (const bucket of buckets.values()) bucket.sort(byProjectOrder);
  const targetBucket = buckets.get(target) ?? [];
  const index =
    targetIndex === null ? targetBucket.length : Math.max(0, Math.min(targetIndex, targetBucket.length));
  targetBucket.splice(index, 0, moved);

  const arrangement: ProjectArrangement[] = [];
  for (const project of buckets.get(null) ?? []) {
    arrangement.push({ id: project.id, groupId: null });
  }
  for (const group of orderedGroups) {
    for (const project of buckets.get(group.id) ?? []) {
      arrangement.push({ id: project.id, groupId: group.id });
    }
  }
  return arrangement;
}
