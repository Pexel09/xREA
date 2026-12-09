import { invoke } from '@tauri-apps/api/core';
import Database from '@tauri-apps/plugin-sql';
import { z } from 'zod';
import {
  normalizeProjectPath,
  projectDisplayName,
  projectGroupRecordSchema,
  projectPathKey,
  projectRecordSchema,
  protectionStatusFor,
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
 * SQLite implementation of the project registry through tauri-plugin-sql.
 * The schema is migrated by the Rust shell (`src-tauri/migrations/`); every
 * row read here is validated with Zod before it reaches UI state.
 */

const DATABASE_URL = 'sqlite:xrea.db';
const MAX_SCORES_PER_PROJECT = 200;

let databasePromise: Promise<Database> | null = null;

function database(): Promise<Database> {
  if (databasePromise === null) {
    databasePromise = Database.load(DATABASE_URL).catch((error: unknown) => {
      databasePromise = null;
      throw error;
    });
  }
  return databasePromise;
}

const projectRowSchema = z.object({
  id: z.number().int().positive(),
  group_id: z.number().int().positive().nullable(),
  path: z.string().min(1),
  display_name: z.string().min(1),
  added_at: z.string().min(1),
  last_opened_at: z.string().nullable(),
  last_scan_at: z.string().nullable(),
  last_risk_score: z.number().int().min(0).max(100).nullable(),
  protection_status: z.string(),
  shield_active: z.number().int(),
  last_scan_fingerprint: z.string().nullable(),
  path_status: z.string(),
  sort_order: z.number().int().nonnegative(),
});

const groupRowSchema = z.object({
  id: z.number().int().positive(),
  name: z.string().min(1),
  sort_order: z.number().int().nonnegative(),
  collapsed: z.number().int(),
  created_at: z.string().min(1),
});

const riskScoreRowSchema = z.object({
  id: z.number().int().positive(),
  project_id: z.number().int().positive(),
  score: z.number().int().min(0).max(100),
  score_before: z.number().int().min(0).max(100).nullable(),
  trigger: z.string(),
  recorded_at: z.string().min(1),
  findings_critical: z.number().int().nonnegative(),
  findings_high: z.number().int().nonnegative(),
  findings_medium: z.number().int().nonnegative(),
  findings_low: z.number().int().nonnegative(),
  sensitive_files: z.number().int().nonnegative(),
  unprotected_sensitive_files: z.number().int().nonnegative(),
  shield_active: z.number().int(),
});

function toProject(row: unknown): ProjectRecord {
  const parsed = projectRowSchema.parse(row);
  return projectRecordSchema.parse({
    id: parsed.id,
    groupId: parsed.group_id,
    path: parsed.path,
    displayName: parsed.display_name,
    addedAt: parsed.added_at,
    lastOpenedAt: parsed.last_opened_at,
    lastScanAt: parsed.last_scan_at,
    lastRiskScore: parsed.last_risk_score,
    protectionStatus: parsed.protection_status,
    shieldActive: parsed.shield_active === 1,
    lastScanFingerprint: parsed.last_scan_fingerprint,
    pathStatus: parsed.path_status,
    sortOrder: parsed.sort_order,
  });
}

function toGroup(row: unknown): ProjectGroupRecord {
  const parsed = groupRowSchema.parse(row);
  return projectGroupRecordSchema.parse({
    id: parsed.id,
    name: parsed.name,
    sortOrder: parsed.sort_order,
    collapsed: parsed.collapsed === 1,
    createdAt: parsed.created_at,
  });
}

function validName(name: string, what: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0) {
    throw new Error(`${what} cannot be empty.`);
  }
  return trimmed;
}

function toScore(row: unknown): RiskScoreRecord {
  const parsed = riskScoreRowSchema.parse(row);
  return riskScoreRecordSchema.parse({
    id: parsed.id,
    projectId: parsed.project_id,
    score: parsed.score,
    scoreBefore: parsed.score_before,
    trigger: parsed.trigger,
    recordedAt: parsed.recorded_at,
    findingsCritical: parsed.findings_critical,
    findingsHigh: parsed.findings_high,
    findingsMedium: parsed.findings_medium,
    findingsLow: parsed.findings_low,
    sensitiveFiles: parsed.sensitive_files,
    unprotectedSensitiveFiles: parsed.unprotected_sensitive_files,
    shieldActive: parsed.shield_active === 1,
  });
}

async function findProjectByPath(path: string): Promise<ProjectRecord | null> {
  const db = await database();
  const rows = await db.select<unknown[]>(
    'SELECT * FROM projects WHERE lower(path) = lower($1) LIMIT 1',
    [path],
  );
  const row = rows[0];
  return row === undefined ? null : toProject(row);
}

export function createSqliteProjectRegistry(): ProjectRegistryTransport {
  async function pruneScores(projectId: number): Promise<void> {
    const db = await database();
    await db.execute(
      `DELETE FROM risk_scores
       WHERE project_id = $1
         AND id NOT IN (
           SELECT id FROM risk_scores
           WHERE project_id = $1
           ORDER BY recorded_at DESC, id DESC
           LIMIT $2
         )`,
      [projectId, MAX_SCORES_PER_PROJECT],
    );
  }

  return {
    dataSource: 'sqlite',

    async listProjects() {
      const db = await database();
      // Ungrouped rows first (they render above groups), then tree order.
      const rows = await db.select<unknown[]>(
        `SELECT * FROM projects
         ORDER BY group_id IS NOT NULL, group_id, sort_order, id`,
      );
      return rows.map(toProject);
    },

    async addProject(path, displayName) {
      const normalized = normalizeProjectPath(path);
      if (normalized.length === 0) {
        throw new Error('Choose a project folder first.');
      }
      const db = await database();
      const existing = await findProjectByPath(normalized);
      const now = new Date().toISOString();
      if (existing !== null) {
        await db.execute('UPDATE projects SET last_opened_at = $1 WHERE id = $2', [
          now,
          existing.id,
        ]);
        return { ...existing, lastOpenedAt: now };
      }

      const name =
        displayName !== undefined && displayName.trim().length > 0
          ? displayName.trim()
          : projectDisplayName(normalized);
      const orderRows = await db.select<Array<{ next: number }>>(
        'SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM projects WHERE group_id IS NULL',
      );
      try {
        await db.execute(
          'INSERT INTO projects (path, display_name, added_at, last_opened_at, path_status, sort_order) VALUES ($1, $2, $3, $4, $5, $6)',
          [normalized, name, now, now, 'ok', orderRows[0]?.next ?? 0],
        );
      } catch (error) {
        // A case-variant of the same Windows path won the race: reuse it.
        const raced = await findProjectByPath(normalized);
        if (raced !== null) return raced;
        throw error;
      }
      const created = await findProjectByPath(normalized);
      if (created === null) {
        throw new Error('The project could not be registered.');
      }
      return created;
    },

    async removeProject(id) {
      const db = await database();
      // Foreign keys are per-connection in SQLite, so delete children here.
      await db.execute('DELETE FROM protected_files WHERE project_id = $1', [id]);
      await db.execute('DELETE FROM risk_scores WHERE project_id = $1', [id]);
      await db.execute('DELETE FROM projects WHERE id = $1', [id]);
    },

    async markOpened(id, at) {
      const db = await database();
      await db.execute('UPDATE projects SET last_opened_at = $1 WHERE id = $2', [
        at ?? new Date().toISOString(),
        id,
      ]);
    },

    async setPathStatus(id, status) {
      const db = await database();
      await db.execute('UPDATE projects SET path_status = $1 WHERE id = $2', [
        status,
        id,
      ]);
    },

    async relocateProject(id, path) {
      const normalized = normalizeProjectPath(path);
      const db = await database();
      const rows = await db.select<unknown[]>(
        'SELECT * FROM projects WHERE id = $1 LIMIT 1',
        [id],
      );
      const current = rows[0];
      if (current === undefined) {
        throw new Error('The project is no longer registered.');
      }
      const project = toProject(current);
      const clash = await findProjectByPath(normalized);
      if (clash !== null && clash.id !== id) {
        throw new Error('That folder is already in the project list.');
      }
      const nextName =
        project.displayName === projectDisplayName(project.path)
          ? projectDisplayName(normalized)
          : project.displayName;
      await db.execute(
        'UPDATE projects SET path = $1, display_name = $2, path_status = $3 WHERE id = $4',
        [normalized, nextName, 'ok', id],
      );
      return {
        ...project,
        path: normalized,
        displayName: nextName,
        pathStatus: 'ok',
      };
    },

    async recordScore(input: RecordScoreInput) {
      const db = await database();
      const projectRows = await db.select<unknown[]>(
        'SELECT * FROM projects WHERE id = $1 LIMIT 1',
        [input.projectId],
      );
      const projectRow = projectRows[0];
      if (projectRow === undefined) {
        throw new Error('The project is no longer registered.');
      }
      const recordedAt = input.recordedAt ?? new Date().toISOString();
      const result = input.result;
      // The insert and the project summary update must commit together;
      // the Rust command runs both in one transaction on one connection.
      const insertedId = await invoke<number>('record_project_score', {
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
        protectionStatus: protectionStatusFor(result),
      });

      const rows = await db.select<unknown[]>(
        'SELECT * FROM risk_scores WHERE id = $1 LIMIT 1',
        [insertedId],
      );
      const scoreRow = rows[0];
      if (scoreRow === undefined) {
        throw new Error('The risk score could not be saved.');
      }
      await pruneScores(input.projectId);
      return toScore(scoreRow);
    },

    async listScores(projectId, limit = 50) {
      const db = await database();
      const rows = await db.select<unknown[]>(
        'SELECT * FROM risk_scores WHERE project_id = $1 ORDER BY recorded_at DESC, id DESC LIMIT $2',
        [projectId, limit],
      );
      return rows.map(toScore);
    },

    async setProtectedFiles(projectId, files, buildId, at) {
      const db = await database();
      const timestamp = at ?? new Date().toISOString();
      for (const file of [...new Set(files)]) {
        await db.execute(
          `INSERT INTO protected_files (project_id, file, build_id, protected_at)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT(project_id, file) DO UPDATE SET
             build_id = excluded.build_id,
             protected_at = excluded.protected_at`,
          [projectId, file, buildId, timestamp],
        );
      }
    },

    async listProtectedFiles(projectId) {
      const db = await database();
      const rows = await db.select<Array<{ file: string }>>(
        'SELECT file FROM protected_files WHERE project_id = $1 ORDER BY file',
        [projectId],
      );
      return rows.map((row) => row.file);
    },

    async setScanFingerprint(projectId, fingerprint) {
      const db = await database();
      await db.execute(
        'UPDATE projects SET last_scan_fingerprint = $1 WHERE id = $2',
        [fingerprint, projectId],
      );
    },

    async renameProject(id, displayName) {
      const name = validName(displayName, 'Project name');
      const db = await database();
      const updated = await db.execute(
        'UPDATE projects SET display_name = $1 WHERE id = $2',
        [name, id],
      );
      if (updated.rowsAffected === 0) {
        throw new Error('The project is no longer registered.');
      }
      const rows = await db.select<unknown[]>(
        'SELECT * FROM projects WHERE id = $1 LIMIT 1',
        [id],
      );
      const row = rows[0];
      if (row === undefined) {
        throw new Error('The project is no longer registered.');
      }
      return toProject(row);
    },

    async listGroups() {
      const db = await database();
      const rows = await db.select<unknown[]>(
        'SELECT * FROM project_groups ORDER BY sort_order ASC, id ASC',
      );
      return rows.map(toGroup);
    },

    async createGroup(name) {
      const groupName = validName(name, 'Group name');
      const db = await database();
      const orderRows = await db.select<Array<{ next: number }>>(
        'SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM project_groups',
      );
      const result = await db.execute(
        'INSERT INTO project_groups (name, sort_order, collapsed, created_at) VALUES ($1, $2, 0, $3)',
        [groupName, orderRows[0]?.next ?? 0, new Date().toISOString()],
      );
      const rows = await db.select<unknown[]>(
        'SELECT * FROM project_groups WHERE id = $1 LIMIT 1',
        [result.lastInsertId],
      );
      const row = rows[0];
      if (row === undefined) {
        throw new Error('The group could not be created.');
      }
      return toGroup(row);
    },

    async renameGroup(id, name) {
      const groupName = validName(name, 'Group name');
      const db = await database();
      const updated = await db.execute(
        'UPDATE project_groups SET name = $1 WHERE id = $2',
        [groupName, id],
      );
      if (updated.rowsAffected === 0) {
        throw new Error('The group no longer exists.');
      }
    },

    async deleteGroup(id) {
      // Rust ungroups and deletes in one transaction on one connection, so
      // neither statement can survive the other's failure.
      await invoke('delete_project_group', { groupId: id });
    },

    async setGroupCollapsed(id, collapsed) {
      const db = await database();
      await db.execute(
        'UPDATE project_groups SET collapsed = $1 WHERE id = $2',
        [collapsed ? 1 : 0, id],
      );
    },

    async arrangeProjects(arrangement: readonly ProjectArrangement[]) {
      // One Rust transaction on one connection: all or nothing.
      await invoke('arrange_projects', {
        arrangement: arrangement.map((entry, index) => ({
          id: entry.id,
          groupId: entry.groupId,
          sortOrder: index,
        })),
      });
    },
  };
}
