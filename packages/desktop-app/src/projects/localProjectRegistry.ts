import { z } from 'zod';
import type { ConsentStorage } from '../llm/consent';
import {
  projectDisplayName,
  projectGroupRecordSchema,
  projectPathKey,
  projectRecordSchema,
  protectionStatusFor,
  normalizeProjectPath,
  riskScoreRecordSchema,
} from './projectRegistry';
import type {
  ProjectGroupRecord,
  ProjectRecord,
  RiskScoreRecord,
} from './projectRegistry';
import type {
  ProjectArrangement,
  ProjectRegistryTransport,
  RecordScoreInput,
} from './projectRegistryClient';

/**
 * Browser-preview / test implementation of the project registry. Same
 * semantics as the SQLite store: case-insensitive path identity, cascading
 * child deletes, a denormalized project row kept in step with score history,
 * and per-project caps on retained scores.
 */

const STORAGE_KEY = 'xrea.project-registry.v1';
const MAX_SCORES_PER_PROJECT = 200;

const protectedFileSchema = z.object({
  projectId: z.number().int().positive(),
  file: z.string().min(1),
  buildId: z.string(),
  protectedAt: z.string().min(1),
});
type ProtectedFile = z.infer<typeof protectedFileSchema>;

// v1 had no groups; project records gain groupId/sortOrder through their
// Zod defaults, so old browser-preview data upgrades in place on read.
const storedStateSchema = z.object({
  schemaVersion: z.union([z.literal(1), z.literal(2)]),
  projects: z.array(projectRecordSchema),
  scores: z.array(riskScoreRecordSchema),
  protectedFiles: z.array(protectedFileSchema),
  groups: z.array(projectGroupRecordSchema).default([]),
  /** Monotonic: a deleted group's id is never handed out again. */
  nextGroupId: z.number().int().positive().optional(),
});

interface LocalState {
  schemaVersion: 2;
  projects: ProjectRecord[];
  scores: RiskScoreRecord[];
  protectedFiles: ProtectedFile[];
  groups: ProjectGroupRecord[];
  nextGroupId: number;
}

function emptyState(): LocalState {
  return {
    schemaVersion: 2,
    projects: [],
    scores: [],
    protectedFiles: [],
    groups: [],
    nextGroupId: 1,
  };
}

function loadState(storage: ConsentStorage): LocalState {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (raw === null) return emptyState();
    const parsed = storedStateSchema.safeParse(JSON.parse(raw) as unknown);
    if (!parsed.success) return emptyState();
    const groups = parsed.data.groups;
    return {
      ...parsed.data,
      schemaVersion: 2,
      // Older state has no counter: continue after the highest stored id.
      nextGroupId: Math.max(
        parsed.data.nextGroupId ?? 1,
        ...groups.map((group) => group.id + 1),
      ),
    };
  } catch {
    return emptyState();
  }
}

function nextSortOrder(items: readonly { sortOrder: number }[]): number {
  return items.reduce((max, item) => Math.max(max, item.sortOrder), -1) + 1;
}

function validName(name: string, what: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0) {
    throw new Error(`${what} cannot be empty.`);
  }
  return trimmed;
}

function saveState(storage: ConsentStorage, state: LocalState): void {
  storage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function nextId(items: readonly { id: number }[]): number {
  return items.reduce((max, item) => Math.max(max, item.id), 0) + 1;
}

function newestFirst(a: RiskScoreRecord, b: RiskScoreRecord): number {
  if (a.recordedAt !== b.recordedAt) return a.recordedAt < b.recordedAt ? 1 : -1;
  return b.id - a.id;
}

function capScores(state: LocalState, projectId: number): void {
  const scores = state.scores
    .filter((entry) => entry.projectId === projectId)
    .sort(newestFirst);
  if (scores.length <= MAX_SCORES_PER_PROJECT) return;
  const keep = new Set(
    scores.slice(0, MAX_SCORES_PER_PROJECT).map((entry) => entry.id),
  );
  state.scores = state.scores.filter(
    (entry) => entry.projectId !== projectId || keep.has(entry.id),
  );
}

export interface LocalProjectRegistryOptions {
  seedPreview?: boolean;
}

function seedPreviewProject(storage: ConsentStorage): void {
  const state = loadState(storage);
  if (state.projects.length > 0) return;
  const now = new Date().toISOString();
  state.projects.push(
    projectRecordSchema.parse({
      id: nextId(state.projects),
      path: 'preview://sample-web-app',
      displayName: 'sample-web-app',
      addedAt: now,
      lastOpenedAt: now,
      lastScanAt: null,
      lastRiskScore: null,
      protectionStatus: 'unprotected',
      shieldActive: false,
      lastScanFingerprint: null,
      pathStatus: 'ok',
    }),
  );
  saveState(storage, state);
}

export function createLocalProjectRegistry(
  storage: ConsentStorage,
  options: LocalProjectRegistryOptions = {},
): ProjectRegistryTransport {
  if (options.seedPreview === true) seedPreviewProject(storage);

  return {
    dataSource: 'local',

    async listProjects() {
      const state = loadState(storage);
      const groupOrder = new Map(
        state.groups.map((group) => [group.id, group.sortOrder]),
      );
      const rank = (project: ProjectRecord): number =>
        project.groupId === null
          ? -1
          : (groupOrder.get(project.groupId) ?? project.groupId);
      return [...state.projects].sort(
        (a, b) =>
          rank(a) - rank(b) ||
          a.sortOrder - b.sortOrder ||
          a.id - b.id,
      );
    },

    async addProject(path, displayName) {
      const normalized = normalizeProjectPath(path);
      if (normalized.length === 0) {
        throw new Error('Choose a project folder first.');
      }
      const state = loadState(storage);
      const key = projectPathKey(normalized);
      const existing = state.projects.find(
        (project) => projectPathKey(project.path) === key,
      );
      const now = new Date().toISOString();
      if (existing !== undefined) {
        existing.lastOpenedAt = now;
        saveState(storage, state);
        return existing;
      }
      const record = projectRecordSchema.parse({
        id: nextId(state.projects),
        groupId: null,
        path: normalized,
        displayName:
          displayName !== undefined && displayName.trim().length > 0
            ? displayName.trim()
            : projectDisplayName(normalized),
        addedAt: now,
        lastOpenedAt: now,
        lastScanAt: null,
        lastRiskScore: null,
        protectionStatus: 'unprotected',
        shieldActive: false,
        lastScanFingerprint: null,
        pathStatus: 'ok',
        sortOrder: nextSortOrder(
          state.projects.filter((project) => project.groupId === null),
        ),
      });
      state.projects.push(record);
      saveState(storage, state);
      return record;
    },

    async removeProject(id) {
      const state = loadState(storage);
      state.projects = state.projects.filter((project) => project.id !== id);
      state.scores = state.scores.filter((entry) => entry.projectId !== id);
      state.protectedFiles = state.protectedFiles.filter(
        (entry) => entry.projectId !== id,
      );
      saveState(storage, state);
    },

    async markOpened(id, at) {
      const state = loadState(storage);
      const project = state.projects.find((entry) => entry.id === id);
      if (project === undefined) return;
      project.lastOpenedAt = at ?? new Date().toISOString();
      saveState(storage, state);
    },

    async setPathStatus(id, status) {
      const state = loadState(storage);
      const project = state.projects.find((entry) => entry.id === id);
      if (project === undefined || project.pathStatus === status) return;
      project.pathStatus = status;
      saveState(storage, state);
    },

    async relocateProject(id, path) {
      const normalized = normalizeProjectPath(path);
      const state = loadState(storage);
      const project = state.projects.find((entry) => entry.id === id);
      if (project === undefined) {
        throw new Error('The project is no longer registered.');
      }
      const key = projectPathKey(normalized);
      const clash = state.projects.find(
        (entry) => entry.id !== id && projectPathKey(entry.path) === key,
      );
      if (clash !== undefined) {
        throw new Error('That folder is already in the project list.');
      }
      const wasDefaultName = project.displayName === projectDisplayName(project.path);
      project.path = normalized;
      project.pathStatus = 'ok';
      if (wasDefaultName) project.displayName = projectDisplayName(normalized);
      state.projects = state.projects.map((entry) =>
        entry.id === id ? project : entry,
      );
      saveState(storage, state);
      return project;
    },

    async recordScore(input: RecordScoreInput) {
      const state = loadState(storage);
      const project = state.projects.find(
        (entry) => entry.id === input.projectId,
      );
      if (project === undefined) {
        throw new Error('The project is no longer registered.');
      }
      const recordedAt = input.recordedAt ?? new Date().toISOString();
      const result = input.result;
      const entry = riskScoreRecordSchema.parse({
        id: nextId(state.scores),
        projectId: input.projectId,
        score: result.score,
        scoreBefore: input.scoreBefore ?? null,
        trigger: input.trigger,
        recordedAt,
        findingsCritical: result.findings.critical,
        findingsHigh: result.findings.high,
        findingsMedium: result.findings.medium,
        findingsLow: result.findings.low,
        sensitiveFiles: result.sensitiveFiles,
        unprotectedSensitiveFiles: result.unprotectedSensitiveFiles,
        shieldActive: result.shieldActive,
      });
      state.scores.push(entry);
      capScores(state, input.projectId);
      project.lastRiskScore = entry.score;
      if (input.trigger === 'scan') project.lastScanAt = recordedAt;
      project.protectionStatus = protectionStatusFor(result);
      project.shieldActive = result.shieldActive;
      saveState(storage, state);
      return entry;
    },

    async listScores(projectId, limit = 50) {
      return loadState(storage)
        .scores.filter((entry) => entry.projectId === projectId)
        .sort(newestFirst)
        .slice(0, limit);
    },

    async setProtectedFiles(projectId, files, buildId, at) {
      const state = loadState(storage);
      const timestamp = at ?? new Date().toISOString();
      const unique = [...new Set(files)];
      for (const file of unique) {
        const existing = state.protectedFiles.find(
          (entry) => entry.projectId === projectId && entry.file === file,
        );
        if (existing !== undefined) {
          existing.buildId = buildId;
          existing.protectedAt = timestamp;
        } else {
          state.protectedFiles.push({
            projectId,
            file,
            buildId,
            protectedAt: timestamp,
          });
        }
      }
      saveState(storage, state);
    },

    async listProtectedFiles(projectId) {
      return loadState(storage)
        .protectedFiles.filter((entry) => entry.projectId === projectId)
        .map((entry) => entry.file)
        .sort();
    },

    async setScanFingerprint(projectId, fingerprint) {
      const state = loadState(storage);
      const project = state.projects.find((entry) => entry.id === projectId);
      if (project === undefined) return;
      project.lastScanFingerprint = fingerprint;
      saveState(storage, state);
    },

    async renameProject(id, displayName) {
      const name = validName(displayName, 'Project name');
      const state = loadState(storage);
      const project = state.projects.find((entry) => entry.id === id);
      if (project === undefined) {
        throw new Error('The project is no longer registered.');
      }
      project.displayName = name;
      saveState(storage, state);
      return project;
    },

    async listGroups() {
      return [...loadState(storage).groups].sort(
        (a, b) => a.sortOrder - b.sortOrder || a.id - b.id,
      );
    },

    async createGroup(name) {
      const groupName = validName(name, 'Group name');
      const state = loadState(storage);
      const group = projectGroupRecordSchema.parse({
        id: state.nextGroupId,
        name: groupName,
        sortOrder: nextSortOrder(state.groups),
        collapsed: false,
        createdAt: new Date().toISOString(),
      });
      state.nextGroupId += 1;
      state.groups.push(group);
      saveState(storage, state);
      return group;
    },

    async renameGroup(id, name) {
      const groupName = validName(name, 'Group name');
      const state = loadState(storage);
      const group = state.groups.find((entry) => entry.id === id);
      if (group === undefined) {
        throw new Error('The group no longer exists.');
      }
      group.name = groupName;
      saveState(storage, state);
    },

    async deleteGroup(id) {
      const state = loadState(storage);
      for (const project of state.projects) {
        if (project.groupId === id) project.groupId = null;
      }
      state.groups = state.groups.filter((group) => group.id !== id);
      saveState(storage, state);
    },

    async setGroupCollapsed(id, collapsed) {
      const state = loadState(storage);
      const group = state.groups.find((entry) => entry.id === id);
      if (group === undefined) return;
      group.collapsed = collapsed;
      saveState(storage, state);
    },

    async arrangeProjects(arrangement: readonly ProjectArrangement[]) {
      const state = loadState(storage);
      const knownGroupIds = new Set(state.groups.map((group) => group.id));
      const byId = new Map(arrangement.map((entry, index) => [entry.id, { ...entry, index }]));
      for (const project of state.projects) {
        const entry = byId.get(project.id);
        if (entry === undefined) continue;
        // A stale arrangement can name an already-deleted group: keep the
        // project visible at the top level instead of persisting a dangling id.
        project.groupId =
          entry.groupId !== null && knownGroupIds.has(entry.groupId)
            ? entry.groupId
            : null;
        project.sortOrder = entry.index;
      }
      saveState(storage, state);
    },
  };
}
