import { describe, expect, it } from 'vitest';
import {
  arrangeProjectMove,
  buildProjectTree,
  reconcileGroups,
} from './projectTree';
import type { ProjectGroupRecord, ProjectRecord } from './projectRegistry';

function project(
  id: number,
  displayName: string,
  groupId: number | null,
  sortOrder: number,
): ProjectRecord {
  return {
    id,
    groupId,
    path: `C:\\Work\\${displayName}`,
    displayName,
    addedAt: '2026-12-08T08:00:00.000Z',
    lastOpenedAt: null,
    lastScanAt: null,
    lastRiskScore: null,
    protectionStatus: 'unprotected',
    shieldActive: false,
    lastScanFingerprint: null,
    pathStatus: 'ok',
    sortOrder,
  };
}

function group(id: number, name: string, sortOrder: number): ProjectGroupRecord {
  return {
    id,
    name,
    sortOrder,
    collapsed: false,
    createdAt: '2026-12-08T08:00:00.000Z',
  };
}

const GROUPS = [group(2, 'Work', 1), group(1, 'Clients', 0)];
const PROJECTS = [
  project(1, 'Loose', null, 1),
  project(2, 'Pinned', null, 0),
  project(3, 'Acme', 1, 0),
  project(4, 'Beta', 2, 0),
  project(5, 'Alpha', 2, 1),
];

describe('buildProjectTree', () => {
  it('pins ungrouped projects above groups sorted by sort_order', () => {
    const tree = buildProjectTree(GROUPS, PROJECTS);
    expect(tree.ungrouped.map((p) => p.displayName)).toEqual(['Pinned', 'Loose']);
    expect(tree.groups.map((section) => section.group.name)).toEqual([
      'Clients',
      'Work',
    ]);
    expect(tree.groups[1]?.projects.map((p) => p.displayName)).toEqual([
      'Beta',
      'Alpha',
    ]);
  });

  it('shows a project whose group was deleted as ungrouped', () => {
    const tree = buildProjectTree([], [project(9, 'Orphan', 42, 0)]);
    expect(tree.ungrouped.map((p) => p.displayName)).toEqual(['Orphan']);
    expect(tree.groups).toEqual([]);
  });

  it('filters by project name and keeps only matching members', () => {
    const tree = buildProjectTree(GROUPS, PROJECTS, 'alpha');
    expect(tree.ungrouped).toEqual([]);
    expect(tree.groups).toHaveLength(1);
    expect(tree.groups[0]?.group.name).toBe('Work');
    expect(tree.groups[0]?.projects.map((p) => p.displayName)).toEqual(['Alpha']);
  });

  it('filters by group name and keeps all of its projects', () => {
    const tree = buildProjectTree(GROUPS, PROJECTS, 'clients');
    expect(tree.groups).toHaveLength(1);
    expect(tree.groups[0]?.projects.map((p) => p.displayName)).toEqual(['Acme']);
  });

  it('matches project paths as well as display names', () => {
    const tree = buildProjectTree(GROUPS, PROJECTS, 'work\\beta');
    expect(tree.groups[0]?.projects.map((p) => p.displayName)).toEqual(['Beta']);
  });
});

describe('reconcileGroups', () => {
  it('keeps stored groups and newer local groups together', () => {
    const stored = group(1, 'Stored', 0);
    const created = group(2, 'Created', 1);
    expect(reconcileGroups([stored], [created], new Set())).toEqual([
      stored,
      created,
    ]);
  });

  it('prefers local edits and never resurrects a deleted group', () => {
    const stored = group(1, 'Old name', 0);
    const local = { ...stored, name: 'New name' };
    expect(reconcileGroups([stored], [local], new Set())[0]?.name).toBe(
      'New name',
    );
    expect(reconcileGroups([stored], [], new Set([1]))).toEqual([]);
  });
});

describe('arrangeProjectMove', () => {
  it('reorders within the same group', () => {
    const arrangement = arrangeProjectMove(GROUPS, PROJECTS, 5, 2, 0);
    expect(arrangement).toEqual([
      { id: 2, groupId: null },
      { id: 1, groupId: null },
      { id: 3, groupId: 1 },
      { id: 5, groupId: 2 },
      { id: 4, groupId: 2 },
    ]);
  });

  it('moves across groups at the requested index', () => {
    const arrangement = arrangeProjectMove(GROUPS, PROJECTS, 1, 1, 1);
    expect(arrangement).toContainEqual({ id: 1, groupId: 1 });
    const clients = arrangement.filter((entry) => entry.groupId === 1);
    expect(clients.map((entry) => entry.id)).toEqual([3, 1]);
  });

  it('clamps an out-of-range index to the end', () => {
    const arrangement = arrangeProjectMove(GROUPS, PROJECTS, 3, null, 99);
    const ungrouped = arrangement.filter((entry) => entry.groupId === null);
    expect(ungrouped.map((entry) => entry.id)).toEqual([2, 1, 3]);
  });

  it('returns nothing for an unknown project', () => {
    expect(arrangeProjectMove(GROUPS, PROJECTS, 999, null, 0)).toEqual([]);
  });
});
