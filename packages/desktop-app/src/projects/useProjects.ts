import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { protectionStatusFor } from './projectRegistry';
import type {
  CloneRiskResult,
  ProjectGroupRecord,
  ProjectRecord,
  RiskScoreRecord,
} from './projectRegistry';
import type {
  ProjectArrangement,
  ProjectRegistryTransport,
  RecordScoreInput,
} from './projectRegistryClient';
import type { ProjectWatchTransport } from './projectWatch';
import { reconcileGroups } from './projectTree';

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
  groups: ProjectGroupRecord[];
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
  /** Display name only: never renames the folder on disk. */
  renameProject: (id: number, displayName: string) => Promise<ProjectRecord | null>;
  revealProject: (id: number) => Promise<void>;
  arrangeProjects: (arrangement: readonly ProjectArrangement[]) => Promise<void>;
  createGroup: (name: string) => Promise<ProjectGroupRecord | null>;
  renameGroup: (id: number, name: string) => Promise<void>;
  deleteGroup: (id: number) => Promise<void>;
  toggleGroup: (id: number) => Promise<void>;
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
  const [groups, setGroups] = useState<ProjectGroupRecord[]>([]);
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
  // Group mutations bump the epoch so an in-flight load cannot apply an
  // older group snapshot over a newer create/rename/delete/toggle.
  const groupEpochRef = useRef(0);
  // Independent sequence for group reads: a project mutation invalidates the
  // project rows, not a group snapshot that already arrived.
  const groupLoadSeqRef = useRef(0);
  // Serialized per-group toggle writes plus the last value storage confirmed,
  // so a failed write restores that value and not another pending guess.
  const groupToggleChainRef = useRef(new Map<number, Promise<void>>());
  const confirmedCollapsedRef = useRef(new Map<number, boolean>());
  const groupsRef = useRef<ProjectGroupRecord[]>([]);
  groupsRef.current = groups;
  // Groups removed locally: a stale snapshot must not resurrect them.
  const deletedGroupIdsRef = useRef(new Set<number>());
  const loadProjects = useCallback(async (): Promise<boolean> => {
    const seq = ++loadSeqRef.current;
    const groupSeq = ++groupLoadSeqRef.current;
    const groupEpoch = groupEpochRef.current;
    try {
      const [list, groupList] = await Promise.all([
        registry.listProjects(),
        registry.listGroups(),
      ]);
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
      // Groups are independent of project-row verification: apply a completed
      // group snapshot even when a project mutation invalidated the rows,
      // unless a newer group read superseded it.
      if (groupSeq === groupLoadSeqRef.current) {
        if (groupEpoch === groupEpochRef.current) {
          setGroups(groupList);
        } else {
          // A group changed while the snapshot was in flight: merge instead
          // of discarding stored groups or overwriting the newer change.
          setGroups((previous) =>
            reconcileGroups(groupList, previous, deletedGroupIdsRef.current),
          );
        }
      }
      if (seq !== loadSeqRef.current) return false;
      setProjects(verified);
      setActiveId((previous) =>
        previous !== null && verified.some((project) => project.id === previous)
          ? previous
          : (verified[0]?.id ?? null),
      );
      setError(null);
      return true;
    } catch (loadError) {
      if (seq === loadSeqRef.current) setError(errorMessage(loadError));
      return false;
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

  const renameProject = useCallback(
    async (id: number, displayName: string) => {
      try {
        const record = await registry.renameProject(id, displayName);
        // A project list read started before this write must not overwrite it.
        loadSeqRef.current += 1;
        // Only the name changed here: keep concurrent group/order/scan
        // updates that the returned row would otherwise overwrite.
        setProjects((previous) =>
          previous.map((project) =>
            project.id === id
              ? { ...project, displayName: record.displayName }
              : project,
          ),
        );
        setError(null);
        return record;
      } catch (renameError) {
        setError(errorMessage(renameError));
        return null;
      }
    },
    [registry],
  );

  const revealProject = useCallback(
    async (id: number) => {
      const project = projects.find((entry) => entry.id === id);
      if (project === undefined) return;
      try {
        await watch.reveal(project.path);
      } catch (revealError) {
        setError(errorMessage(revealError));
      }
    },
    [projects, watch],
  );

  const arrangeProjects = useCallback(
    async (arrangement: readonly ProjectArrangement[]) => {
      // Discard loads already in flight, then apply the optimistic order.
      loadSeqRef.current += 1;
      const positions = new Map(
        arrangement.map((entry, index) => [entry.id, { ...entry, index }]),
      );
      setProjects((previous) =>
        previous.map((project) => {
          const entry = positions.get(project.id);
          return entry === undefined
            ? project
            : { ...project, groupId: entry.groupId, sortOrder: entry.index };
        }),
      );
      try {
        await registry.arrangeProjects(arrangement);
        // Reads started during the write may still carry the old order.
        loadSeqRef.current += 1;
        // A load that completed mid-write may already have restored stale
        // group/order fields, so re-apply the committed arrangement.
        setProjects((previous) =>
          previous.map((project) => {
            const entry = positions.get(project.id);
            return entry === undefined
              ? project
              : {
                  ...project,
                  groupId: entry.groupId,
                  sortOrder: entry.index,
                };
          }),
        );
        setError(null);
      } catch (arrangeError) {
        const message = errorMessage(arrangeError);
        setError(message);
        // The optimistic tree may now be wrong: re-read the registry. A
        // successful reload clears the error itself, so restore the original
        // persistence error; a failed reload keeps its own error instead.
        const reloaded = await loadProjects();
        if (reloaded) setError(message);
      }
    },
    [registry, loadProjects],
  );

  const createGroup = useCallback(
    async (name: string) => {
      try {
        const group = await registry.createGroup(name);
        groupEpochRef.current += 1;
        setGroups((previous) =>
          // A concurrent load may already have the same id: replace it.
          [...previous.filter((entry) => entry.id !== group.id), group].sort(
            (a, b) => a.sortOrder - b.sortOrder || a.id - b.id,
          ),
        );
        setError(null);
        return group;
      } catch (groupError) {
        setError(errorMessage(groupError));
        return null;
      }
    },
    [registry],
  );

  const renameGroup = useCallback(
    async (id: number, name: string) => {
      try {
        await registry.renameGroup(id, name);
        groupEpochRef.current += 1;
        setGroups((previous) =>
          previous.map((group) => (group.id === id ? { ...group, name } : group)),
        );
        setError(null);
      } catch (groupError) {
        setError(errorMessage(groupError));
      }
    },
    [registry],
  );

  const deleteGroup = useCallback(
    async (id: number) => {
      deletedGroupIdsRef.current.add(id);
      try {
        await registry.deleteGroup(id);
        loadSeqRef.current += 1;
        groupEpochRef.current += 1;
        setGroups((previous) => previous.filter((group) => group.id !== id));
        setProjects((previous) =>
          previous.map((project) =>
            project.groupId === id ? { ...project, groupId: null } : project,
          ),
        );
        setError(null);
        // If the startup load was still in flight it was just invalidated;
        // start a replacement instead of losing the only snapshot.
        await loadProjects();
      } catch (groupError) {
        // The group still exists: allow a later snapshot to show it again.
        deletedGroupIdsRef.current.delete(id);
        setError(errorMessage(groupError));
      }
    },
    [registry, loadProjects],
  );

  const toggleGroup = useCallback(
    (id: number): Promise<void> => {
      // One write per group at a time: the next toggle starts only after the
      // previous one settled, so it reads the confirmed value.
      const previous = groupToggleChainRef.current.get(id) ?? Promise.resolve();
      const run = previous
        .catch(() => {})
        .then(async () => {
          const confirmed =
            confirmedCollapsedRef.current.get(id) ??
            groupsRef.current.find((entry) => entry.id === id)?.collapsed ??
            false;
          const collapsed = !confirmed;
          groupEpochRef.current += 1;
          setGroups((entries) =>
            entries.map((entry) =>
              entry.id === id ? { ...entry, collapsed } : entry,
            ),
          );
          try {
            await registry.setGroupCollapsed(id, collapsed);
            confirmedCollapsedRef.current.set(id, collapsed);
            // Invalidate loads started before the write committed and make
            // the displayed value the confirmed one.
            groupEpochRef.current += 1;
            setGroups((entries) =>
              entries.map((entry) =>
                entry.id === id ? { ...entry, collapsed } : entry,
              ),
            );
            setError(null);
          } catch (groupError) {
            // Restore what storage still has, never another pending guess.
            let restored = confirmed;
            try {
              const fresh = await registry.listGroups();
              const stored = fresh.find((entry) => entry.id === id);
              if (stored !== undefined) restored = stored.collapsed;
            } catch {
              // Keep the confirmed value if storage cannot be read.
            }
            confirmedCollapsedRef.current.set(id, restored);
            // The re-read is authoritative: older load snapshots must not
            // overwrite it either.
            groupEpochRef.current += 1;
            setGroups((entries) =>
              entries.map((entry) =>
                entry.id === id ? { ...entry, collapsed: restored } : entry,
              ),
            );
            setError(errorMessage(groupError));
          }
        });
      groupToggleChainRef.current.set(id, run);
      return run;
    },
    [registry],
  );

  return {
    projects,
    groups,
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
    renameProject,
    revealProject,
    arrangeProjects,
    createGroup,
    renameGroup,
    deleteGroup,
    toggleGroup,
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
