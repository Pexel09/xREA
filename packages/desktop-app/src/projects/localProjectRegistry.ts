import { z } from 'zod';
import type { ConsentStorage } from '../llm/consent';
import {
  projectDisplayName,
  projectPathKey,
  projectRecordSchema,
  protectionStatusFor,
  normalizeProjectPath,
  riskScoreRecordSchema,
} from './projectRegistry';
import type { ProjectRecord, RiskScoreRecord } from './projectRegistry';
import type {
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

const localStateSchema = z.object({
  schemaVersion: z.literal(1),
  projects: z.array(projectRecordSchema),
  scores: z.array(riskScoreRecordSchema),
  protectedFiles: z.array(protectedFileSchema),
});
type LocalState = z.infer<typeof localStateSchema>;

function emptyState(): LocalState {
  return { schemaVersion: 1, projects: [], scores: [], protectedFiles: [] };
}

function loadState(storage: ConsentStorage): LocalState {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (raw === null) return emptyState();
    const parsed = localStateSchema.safeParse(JSON.parse(raw) as unknown);
    return parsed.success ? parsed.data : emptyState();
  } catch {
    return emptyState();
  }
}

function saveState(storage: ConsentStorage, state: LocalState): void {
  storage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function nextId(items: readonly { id: number }[]): number {
  return items.reduce((max, item) => Math.max(max, item.id), 0) + 1;
}

function recentStamp(project: ProjectRecord): string {
  return project.lastOpenedAt ?? project.addedAt;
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
      return [...loadState(storage).projects].sort((a, b) =>
        recentStamp(a) < recentStamp(b) ? 1 : recentStamp(a) > recentStamp(b) ? -1 : b.id - a.id,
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
  };
}
