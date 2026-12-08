import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { protectionStatusFor } from './projectRegistry';
import type {
  CloneRiskResult,
  ProjectRecord,
  RiskScoreRecord,
} from './projectRegistry';
import type {
  ProjectRegistryTransport,
  RecordScoreInput,
} from './projectRegistryClient';
import type { ProjectWatchTransport } from './projectWatch';

/**
 * Owns the project list, the active project, its score history, and the
 * stale flag. Paths are verified on launch (missing projects are flagged,
 * never fatal), the active project is watched natively, and nothing here
 * ever rescans on its own: a change only raises the stale flag.
 */

export interface LastProtectDelta {
  projectId: number;
  before: number;
  after: number;
  recordedAt: string;
}

export interface UseProjectsResult {
  projects: ProjectRecord[];
  activeProject: ProjectRecord | null;
  activeScores: RiskScoreRecord[];
  staleProjectIds: ReadonlySet<number>;
  lastProtectDelta: LastProtectDelta | null;
  loading: boolean;
  error: string | null;
  clearError: () => void;
  selectProject: (id: number) => void;
  addProject: (path: string, displayName?: string) => Promise<ProjectRecord | null>;
  removeProject: (id: number) => Promise<void>;
  relocateProject: (id: number, path: string) => Promise<ProjectRecord | null>;
  markStale: (id: number) => void;
  clearStale: (id: number) => void;
  /**
   * Records a scan score. `expectedStaleGeneration` is the value returned by
   * `staleGeneration` when the scan started: if the project was invalidated
   * since then the stale flag is preserved and no fingerprint is stored.
   */
  recordScanScore: (
    projectId: number,
    result: CloneRiskResult,
    fingerprint: string | null,
    expectedStaleGeneration?: number,
  ) => Promise<RiskScoreRecord | null>;
  /** Monotonic invalidation generation for a project. */
  staleGeneration: (projectId: number) => number;
  recordProtectScore: (
    projectId: number,
    result: CloneRiskResult,
    scoreBefore: number | null,
  ) => Promise<RiskScoreRecord | null>;
  listProtectedFiles: (projectId: number) => Promise<string[]>;
  saveProtectedFiles: (
    projectId: number,
    files: readonly string[],
    buildId: string,
  ) => Promise<void>;
  dismissLastProtectDelta: () => void;
}

function bumpGeneration(
  generations: Map<number, number>,
  id: number,
): void {
  generations.set(id, (generations.get(id) ?? 0) + 1);
}

function generationOf(
  generations: Map<number, number>,
  id: number,
): number {
  return generations.get(id) ?? 0;
}

/** Same order the registry uses for `ORDER BY recorded_at DESC, id DESC`. */
function newestFirst(a: RiskScoreRecord, b: RiskScoreRecord): number {
  if (a.recordedAt !== b.recordedAt) return a.recordedAt < b.recordedAt ? 1 : -1;
  return b.id - a.id;
}

function errorMessage(error: unknown): string {
  if (typeof error === 'string' && error.length > 0) return error;
  if (error instanceof Error && error.message.length > 0) return error.message;
  return 'The project registry could not be updated.';
}

export function useProjects(
  registry: ProjectRegistryTransport,
  watch: ProjectWatchTransport,
): UseProjectsResult {
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [scoresByProject, setScoresByProject] = useState<
    Record<number, RiskScoreRecord[]>
  >({});
  const [staleIds, setStaleIds] = useState<ReadonlySet<number>>(new Set());
  const [lastProtectDelta, setLastProtectDelta] =
    useState<LastProtectDelta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const activeProject = useMemo(
    () => projects.find((project) => project.id === activeId) ?? null,
    [projects, activeId],
  );
  const activeScores = activeId === null ? [] : (scoresByProject[activeId] ?? []);

  const activeRef = useRef<ProjectRecord | null>(null);
  activeRef.current = activeProject;

  const loadSeqRef = useRef(0);
  // Generations guard async results against newer state: a fingerprint check
  // or score-history read only applies to the baseline it started from.
  const staleGenerationRef = useRef(new Map<number, number>());
  const scoreGenerationRef = useRef(new Map<number, number>());
  const loadProjects = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    try {
      const list = await registry.listProjects();
      const verified = await Promise.all(
        list.map(async (project) => {
          const exists = await watch.pathIsDirectory(project.path);
          const pathStatus: 'ok' | 'missing' = exists ? 'ok' : 'missing';
          if (pathStatus !== project.pathStatus) {
            try {
              await registry.setPathStatus(project.id, pathStatus);
            } catch {
              // The verified state below is still the honest one to show.
            }
          }
          return { ...project, pathStatus };
        }),
      );
      if (seq !== loadSeqRef.current) return;
      setProjects(verified);
      setActiveId((previous) =>
        previous !== null && verified.some((project) => project.id === previous)
          ? previous
          : (verified[0]?.id ?? null),
      );
      setError(null);
    } catch (loadError) {
      if (seq === loadSeqRef.current) setError(errorMessage(loadError));
    } finally {
      // A mutation may have invalidated this load; the flag still belongs
      // to the initial read and must not stay stuck on.
      setLoading(false);
    }
  }, [registry, watch]);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  const markStale = useCallback((id: number) => {
    // Every invalidation is visible to scans started before it, so they
    // cannot clear the stale flag when persisting their score.
    bumpGeneration(staleGenerationRef.current, id);
    setStaleIds((previous) => {
      if (previous.has(id)) return previous;
      const next = new Set(previous);
      next.add(id);
      return next;
    });
  }, []);

  const clearStale = useCallback((id: number) => {
    setStaleIds((previous) => {
      if (!previous.has(id)) return previous;
      const next = new Set(previous);
      next.delete(id);
      return next;
    });
  }, []);

  // Watcher + restart-surviving stale check for the active project. Depends
  // only on identity/path/status; later project updates are read via the ref
  // so recording a score does not tear down and rebuild the OS watch.
  useEffect(() => {
    const project = activeRef.current;
    if (project === null) return;
    let disposed = false;
    let stop: (() => void) | null = null;
    const baselineGeneration = generationOf(
      staleGenerationRef.current,
      project.id,
    );

    void (async () => {
      try {
        await registry.markOpened(project.id);
      } catch {
        // Opening metadata is best-effort; the project stays usable.
      }
      if (disposed || project.pathStatus !== 'ok') return;

      if (project.lastScanAt !== null && project.lastScanFingerprint !== null) {
        const current = await watch.fingerprint(project.path);
        // Apply the check only to the baseline it started from: a scan may
        // have recorded a newer fingerprint (and cleared stale) meanwhile.
        const baselineCurrent =
          generationOf(staleGenerationRef.current, project.id) ===
          baselineGeneration;
        if (!disposed && baselineCurrent) {
          if (
            current !== null &&
            current.exists &&
            current.isDirectory &&
            !current.truncated
          ) {
            // Digests are comparable only when both snapshots are complete.
            if (current.digest !== project.lastScanFingerprint) {
              markStale(project.id);
            }
          } else {
            // A failed or truncated walk cannot prove the project is
            // current; surface it as stale instead of silently trusting it.
            markStale(project.id);
          }
        }
      }

      if (disposed) return;
      try {
        const stopWatching = await watch.watch(project.path, () => {
          if (!disposed) markStale(project.id);
        });
        // The effect may have been disposed while the native watcher was
        // being acquired; release it instead of leaking it.
        if (disposed) stopWatching();
        else stop = stopWatching;
      } catch {
        // A disappearing folder just loses its watch; the missing badge
        // from the launch check is what the user acts on.
      }
    })();

    return () => {
      disposed = true;
      stop?.();
      void watch.unwatch();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProject?.id, activeProject?.path, activeProject?.pathStatus, registry, watch, markStale]);

  // Keep a valid selection: after removal (or an empty start) the first
  // remaining project becomes active instead of a dangling id.
  useEffect(() => {
    if (projects.length === 0) {
      if (activeId !== null) setActiveId(null);
      return;
    }
    if (
      activeId === null ||
      !projects.some((project) => project.id === activeId)
    ) {
      setActiveId(projects[0]?.id ?? null);
    }
  }, [projects, activeId]);

  useEffect(() => {
    if (activeId === null) return;
    let cancelled = false;
    const generation = generationOf(scoreGenerationRef.current, activeId);
    void registry
      .listScores(activeId, 100)
      .then((scores) => {
        if (cancelled) return;
        setScoresByProject((previous) => {
          const stored = previous[activeId] ?? [];
          const generationChanged =
            generationOf(scoreGenerationRef.current, activeId) !== generation;
          if (!generationChanged) {
            return { ...previous, [activeId]: scores };
          }
          // A score was recorded while this read was in flight: merge the
          // stored history with the read instead of discarding either side.
          const byId = new Map<number, RiskScoreRecord>();
          for (const entry of [...stored, ...scores]) byId.set(entry.id, entry);
          return {
            ...previous,
            [activeId]: [...byId.values()].sort(newestFirst).slice(0, 100),
          };
        });
      })
      .catch(() => {
        // The sparkline stays empty rather than showing invented history.
      });
    return () => {
      cancelled = true;
    };
  }, [activeId, registry]);

  const recordScore = useCallback(
    async (input: RecordScoreInput): Promise<RiskScoreRecord | null> => {
      try {
        const entry = await registry.recordScore(input);
        // A project-list or score-history read that started before this
        // write must not overwrite it.
        loadSeqRef.current += 1;
        bumpGeneration(scoreGenerationRef.current, input.projectId);
        setScoresByProject((previous) => {
          const existing = previous[input.projectId] ?? [];
          return {
            ...previous,
            [input.projectId]: [
              entry,
              ...existing.filter((item) => item.id !== entry.id),
            ].slice(0, 100),
          };
        });
        setProjects((previous) =>
          previous.map((project) =>
            project.id === input.projectId
              ? {
                  ...project,
                  lastRiskScore: entry.score,
                  lastScanAt:
                    input.trigger === 'scan'
                      ? entry.recordedAt
                      : project.lastScanAt,
                  protectionStatus: protectionStatusFor(input.result),
                  shieldActive: input.result.shieldActive,
                }
              : project,
          ),
        );
        if (
          input.trigger === 'protect' &&
          input.scoreBefore !== null &&
          input.scoreBefore !== undefined
        ) {
          setLastProtectDelta({
            projectId: input.projectId,
            before: input.scoreBefore,
            after: entry.score,
            recordedAt: entry.recordedAt,
          });
        }
        return entry;
      } catch (recordError) {
        setError(errorMessage(recordError));
        return null;
      }
    },
    [registry],
  );

  const recordScanScore = useCallback(
    async (
      projectId: number,
      result: CloneRiskResult,
      fingerprint: string | null,
      expectedStaleGeneration?: number,
    ) => {
      const entry = await recordScore({
        projectId,
        result,
        trigger: 'scan',
        scoreBefore: null,
      });
      if (entry === null) return null;
      const generation = generationOf(staleGenerationRef.current, projectId);
      // A watcher event after this scan started means the findings may no
      // longer match the tree: keep the stale flag and do not record a
      // fingerprint that would make the mismatch look current.
      const invalidated =
        expectedStaleGeneration !== undefined &&
        generation !== expectedStaleGeneration;
      // Any pending fingerprint check started from the previous baseline
      // and must not mark this freshly scanned project stale.
      bumpGeneration(staleGenerationRef.current, projectId);
      if (invalidated) return entry;
      clearStale(projectId);
      if (fingerprint !== null) {
        try {
          await registry.setScanFingerprint(projectId, fingerprint);
          setProjects((previous) =>
            previous.map((project) =>
              project.id === projectId
                ? { ...project, lastScanFingerprint: fingerprint }
                : project,
            ),
          );
        } catch {
          // The next scan refreshes it; the score itself is already saved.
        }
      }
      return entry;
    },
    [recordScore, clearStale, registry],
  );

  const recordProtectScore = useCallback(
    async (
      projectId: number,
      result: CloneRiskResult,
      scoreBefore: number | null,
    ) => recordScore({ projectId, result, trigger: 'protect', scoreBefore }),
    [recordScore],
  );

  const addProject = useCallback(
    async (path: string, displayName?: string) => {
      try {
        const exists = await watch.pathIsDirectory(path);
        if (!exists) {
          setError('That path is not a readable folder. Pick it again.');
          return null;
        }
        const record = await registry.addProject(path, displayName);
        loadSeqRef.current += 1;
        setProjects((previous) => [
          record,
          ...previous.filter((project) => project.id !== record.id),
        ]);
        setActiveId(record.id);
        setError(null);
        return record;
      } catch (addError) {
        setError(errorMessage(addError));
        return null;
      }
    },
    [registry, watch],
  );

  const removeProject = useCallback(
    async (id: number) => {
      try {
        await registry.removeProject(id);
        loadSeqRef.current += 1;
        setProjects((previous) =>
          previous.filter((project) => project.id !== id),
        );
        setActiveId((current) => (current === id ? null : current));
        setScoresByProject((previous) => {
          const next = { ...previous };
          delete next[id];
          return next;
        });
        clearStale(id);
        setError(null);
      } catch (removeError) {
        setError(errorMessage(removeError));
      }
    },
    [registry, clearStale],
  );

  const relocateProject = useCallback(
    async (id: number, path: string) => {
      try {
        const exists = await watch.pathIsDirectory(path);
        if (!exists) {
          setError('That path is not a readable folder. Pick it again.');
          return null;
        }
        const record = await registry.relocateProject(id, path);
        loadSeqRef.current += 1;
        setProjects((previous) =>
          previous.map((project) => (project.id === id ? record : project)),
        );
        setError(null);
        return record;
      } catch (relocateError) {
        setError(errorMessage(relocateError));
        return null;
      }
    },
    [registry, watch],
  );

  return {
    projects,
    activeProject,
    activeScores,
    staleProjectIds: staleIds,
    lastProtectDelta,
    loading,
    error,
    clearError: () => setError(null),
    selectProject: setActiveId,
    addProject,
    removeProject,
    relocateProject,
    markStale,
    clearStale,
    staleGeneration: (projectId) =>
      generationOf(staleGenerationRef.current, projectId),
    recordScanScore,
    recordProtectScore,
    listProtectedFiles: (projectId) => registry.listProtectedFiles(projectId),
    saveProtectedFiles: (projectId, files, buildId) =>
      registry.setProtectedFiles(projectId, files, buildId),
    dismissLastProtectDelta: () => setLastProtectDelta(null),
  };
}
