import { hasTauriInternals } from '../bridge/appVersion';
import { defaultConsentStorage } from '../llm/consent';
import type { ConsentStorage } from '../llm/consent';
import { createLocalProjectRegistry } from './localProjectRegistry';
import { createSqliteProjectRegistry } from './sqliteProjectRegistry';
import type {
  CloneRiskResult,
  PathStatus,
  ProjectGroupRecord,
  ProjectRecord,
  RiskScoreRecord,
  RiskTrigger,
} from './projectRegistry';

/**
 * Project registry transport. Desktop reads/writes the local SQLite
 * database through tauri-plugin-sql; browser preview and tests use a
 * localStorage-backed implementation with identical semantics.
 */

export interface RecordScoreInput {
  projectId: number;
  result: CloneRiskResult;
  trigger: RiskTrigger;
  scoreBefore?: number | null;
  recordedAt?: string;
}

/** Group membership for one project in a drag-to-reorder arrangement. */
export interface ProjectArrangement {
  id: number;
  groupId: number | null;
}

export interface ProjectRegistryTransport {
  dataSource: 'sqlite' | 'local';
  listProjects: () => Promise<ProjectRecord[]>;
  addProject: (path: string, displayName?: string) => Promise<ProjectRecord>;
  removeProject: (id: number) => Promise<void>;
  markOpened: (id: number, at?: string) => Promise<void>;
  setPathStatus: (id: number, status: PathStatus) => Promise<void>;
  relocateProject: (id: number, path: string) => Promise<ProjectRecord>;
  /** Display-name only: the folder on disk is never renamed. */
  renameProject: (id: number, displayName: string) => Promise<ProjectRecord>;
  recordScore: (input: RecordScoreInput) => Promise<RiskScoreRecord>;
  listScores: (projectId: number, limit?: number) => Promise<RiskScoreRecord[]>;
  setProtectedFiles: (
    projectId: number,
    files: readonly string[],
    buildId: string,
    at?: string,
  ) => Promise<void>;
  listProtectedFiles: (projectId: number) => Promise<string[]>;
  setScanFingerprint: (
    projectId: number,
    fingerprint: string | null,
    at?: string,
  ) => Promise<void>;

  listGroups: () => Promise<ProjectGroupRecord[]>;
  createGroup: (name: string) => Promise<ProjectGroupRecord>;
  renameGroup: (id: number, name: string) => Promise<void>;
  /** Deletes the group only; its projects become ungrouped. */
  deleteGroup: (id: number) => Promise<void>;
  setGroupCollapsed: (id: number, collapsed: boolean) => Promise<void>;
  /** Persists group membership and order for the listed projects. */
  arrangeProjects: (arrangement: readonly ProjectArrangement[]) => Promise<void>;
}

export interface CreateProjectRegistryOptions {
  storage?: ConsentStorage;
  /** Browser preview shows one demo project so every screen stays reviewable. */
  seedPreview?: boolean;
}

export function createProjectRegistry(
  options: CreateProjectRegistryOptions = {},
): ProjectRegistryTransport {
  const inTauri =
    typeof window !== 'undefined' && hasTauriInternals(window);
  if (inTauri) return createSqliteProjectRegistry();
  return createLocalProjectRegistry(
    options.storage ?? defaultConsentStorage(),
    { seedPreview: options.seedPreview ?? false },
  );
}
