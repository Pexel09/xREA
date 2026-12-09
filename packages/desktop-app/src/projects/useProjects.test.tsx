// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createMemoryStorage } from '../llm/consent';
import { createLocalProjectRegistry } from './localProjectRegistry';
import { computeCloneRisk } from './projectRegistry';
import type { ProjectRegistryTransport } from './projectRegistryClient';
import { useProjects } from './useProjects';
import type { ProjectWatchTransport } from './projectWatch';
import type { ProjectFingerprint } from './projectWatch';

const FINGERPRINT: ProjectFingerprint = {
  exists: true,
  isDirectory: true,
  fileCount: 2,
  totalBytes: 20,
  newestMtimeMs: 1,
  digest: 'new-digest',
  truncated: false,
};

interface FakeWatch extends ProjectWatchTransport {
  trigger: () => void;
  watchedRoot: string | null;
}

function createFakeWatch(
  existing: string[],
  fingerprint: ProjectFingerprint | null = null,
): FakeWatch {
  let onChanged: (() => void) | null = null;
  const watch: FakeWatch = {
    dataSource: 'native',
    watchedRoot: null,
    async pathIsDirectory(path) {
      return existing.includes(path);
    },
    async fingerprint() {
      return fingerprint;
    },
    async watch(root, changed) {
      watch.watchedRoot = root;
      onChanged = changed;
      return () => {
        onChanged = null;
      };
    },
    async unwatch() {
      watch.watchedRoot = null;
      onChanged = null;
    },
    async reveal() {},
    trigger() {
      onChanged?.();
    },
  };
  return watch;
}

const RISKY = computeCloneRisk({
  findings: [{ file: 'src/a.ts', riskTier: 'critical' }],
  protectedFiles: [],
  shieldActive: false,
});

const SAFE = computeCloneRisk({
  findings: [{ file: 'src/a.ts', riskTier: 'critical' }],
  protectedFiles: ['src/a.ts'],
  shieldActive: true,
});

describe('useProjects', () => {
  it('loads the registry and flags a missing folder without dropping it', async () => {
    const registry = createLocalProjectRegistry(createMemoryStorage());
    const present = await registry.addProject('C:\\Work\\App');
    const gone = await registry.addProject('C:\\Work\\Gone');
    await registry.markOpened(present.id, '2030-01-01T00:00:00.000Z');
    const watch = createFakeWatch(['C:\\Work\\App']);

    const { result } = renderHook(() => useProjects(registry, watch));

    await waitFor(() => expect(result.current.projects).toHaveLength(2));
    await waitFor(() => expect(result.current.activeProject?.id).toBe(present.id));
    expect(
      result.current.projects.find((project) => project.id === gone.id)
        ?.pathStatus,
    ).toBe('missing');
    expect((await registry.listProjects())[1]?.pathStatus).toBe('missing');
  });

  it('marks a project stale when the fingerprint moved since its last scan', async () => {
    const registry = createLocalProjectRegistry(createMemoryStorage());
    const project = await registry.addProject('C:\\Work\\App');
    await registry.recordScore({
      projectId: project.id,
      result: RISKY,
      trigger: 'scan',
      recordedAt: '2026-12-08T10:00:00.000Z',
    });
    await registry.setScanFingerprint(project.id, 'old-digest');
    const watch = createFakeWatch(['C:\\Work\\App'], FINGERPRINT);

    const { result } = renderHook(() => useProjects(registry, watch));

    await waitFor(() =>
      expect(result.current.staleProjectIds.has(project.id)).toBe(true),
    );

    await act(async () => {
      await result.current.recordScanScore(project.id, SAFE, 'new-digest');
    });

    expect(result.current.staleProjectIds.has(project.id)).toBe(false);
    expect(
      result.current.projects.find((entry) => entry.id === project.id)
        ?.lastRiskScore,
    ).toBe(0);
  });

  it('marks stale on a watcher event but never rescans by itself', async () => {
    const registry = createLocalProjectRegistry(createMemoryStorage());
    const project = await registry.addProject('C:\\Work\\App');
    const watch = createFakeWatch(['C:\\Work\\App']);

    const { result } = renderHook(() => useProjects(registry, watch));
    await waitFor(() => expect(watch.watchedRoot).toBe('C:\\Work\\App'));

    act(() => {
      watch.trigger();
    });

    expect(result.current.staleProjectIds.has(project.id)).toBe(true);
    // No scan was started: the registry still has no score for the project.
    expect(await registry.listScores(project.id)).toEqual([]);
  });

  it('adds, switches, and removes projects', async () => {
    const registry = createLocalProjectRegistry(createMemoryStorage());
    const watch = createFakeWatch(['C:\\Work\\A', 'C:\\Work\\B']);
    const { result } = renderHook(() => useProjects(registry, watch));

    await act(async () => {
      await result.current.addProject('C:\\Work\\A');
    });
    await waitFor(() => expect(result.current.projects).toHaveLength(1));

    let secondId = 0;
    await act(async () => {
      const record = await result.current.addProject('C:\\Work\\B');
      secondId = record?.id ?? 0;
    });
    await waitFor(() => expect(result.current.activeProject?.id).toBe(secondId));

    const firstId = result.current.projects.find(
      (project) => project.id !== secondId,
    )?.id;
    act(() => {
      result.current.selectProject(firstId!);
    });
    await waitFor(() => expect(result.current.activeProject?.id).toBe(firstId));

    await act(async () => {
      await result.current.removeProject(firstId!);
    });
    await waitFor(() => expect(result.current.projects).toHaveLength(1));
    await waitFor(() => expect(result.current.activeProject?.id).toBe(secondId));
  });

  it('marks a project stale when its fingerprint walk is truncated', async () => {
    const registry = createLocalProjectRegistry(createMemoryStorage());
    const project = await registry.addProject('C:\\Work\\App');
    await registry.recordScore({
      projectId: project.id,
      result: RISKY,
      trigger: 'scan',
      recordedAt: '2026-12-08T10:00:00.000Z',
    });
    await registry.setScanFingerprint(project.id, 'new-digest');
    const watch = createFakeWatch(['C:\\Work\\App'], {
      ...FINGERPRINT,
      truncated: true,
    });

    const { result } = renderHook(() => useProjects(registry, watch));

    await waitFor(() =>
      expect(result.current.staleProjectIds.has(project.id)).toBe(true),
    );
  });

  it('keeps a score recorded while the history read is in flight', async () => {
    const registry = createLocalProjectRegistry(createMemoryStorage());
    const project = await registry.addProject('C:\\Work\\App');
    let releaseRead!: () => void;
    const readGate = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    let reads = 0;
    const slowRegistry: ProjectRegistryTransport = {
      ...registry,
      async listScores(projectId, limit) {
        reads += 1;
        if (reads === 1) {
          // Simulate a snapshot taken before the score is recorded.
          await readGate;
          return [];
        }
        return registry.listScores(projectId, limit);
      },
    };
    const watch = createFakeWatch(['C:\\Work\\App']);

    const { result } = renderHook(() => useProjects(slowRegistry, watch));
    await waitFor(() => expect(reads).toBe(1));

    await act(async () => {
      await result.current.recordScanScore(project.id, SAFE, 'new-digest');
    });
    releaseRead();

    await waitFor(() => expect(result.current.activeScores).toHaveLength(1));
    expect(result.current.activeScores[0]?.score).toBe(SAFE.score);
  });

  it('creates, toggles, renames, and deletes groups without deleting projects', async () => {
    const registry = createLocalProjectRegistry(createMemoryStorage());
    const project = await registry.addProject('C:\\Work\\App');
    const watch = createFakeWatch(['C:\\Work\\App']);
    const { result } = renderHook(() => useProjects(registry, watch));
    await waitFor(() => expect(result.current.projects).toHaveLength(1));

    let groupId = 0;
    await act(async () => {
      const group = await result.current.createGroup('Work');
      groupId = group?.id ?? 0;
    });
    await waitFor(() => expect(result.current.groups).toHaveLength(1));

    await act(async () => {
      await result.current.arrangeProjects([{ id: project.id, groupId }]);
    });
    expect(
      result.current.projects.find((entry) => entry.id === project.id)?.groupId,
    ).toBe(groupId);

    await act(async () => {
      await result.current.toggleGroup(groupId);
    });
    expect(result.current.groups[0]?.collapsed).toBe(true);

    await act(async () => {
      await result.current.renameGroup(groupId, 'Day job');
    });
    expect(result.current.groups[0]?.name).toBe('Day job');

    await act(async () => {
      await result.current.deleteGroup(groupId);
    });
    expect(result.current.groups).toEqual([]);
    expect(
      result.current.projects.find((entry) => entry.id === project.id)?.groupId,
    ).toBeNull();
  });

  it('does not let an older failed group toggle undo a newer one', async () => {
    const registry = createLocalProjectRegistry(createMemoryStorage());
    const watch = createFakeWatch([]);
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let toggleCalls = 0;
    const racyRegistry: ProjectRegistryTransport = {
      ...registry,
      async setGroupCollapsed(id, collapsed) {
        toggleCalls += 1;
        if (toggleCalls === 1) {
          await firstGate;
          throw new Error('the older toggle failed');
        }
        await registry.setGroupCollapsed(id, collapsed);
      },
    };
    const { result } = renderHook(() => useProjects(racyRegistry, watch));
    let groupId = 0;
    await act(async () => {
      groupId = (await result.current.createGroup('Work'))?.id ?? 0;
    });

    let first!: Promise<void>;
    let second!: Promise<void>;
    act(() => {
      // Both calls read collapsed=false before the first render commits.
      first = result.current.toggleGroup(groupId);
      second = result.current.toggleGroup(groupId);
    });
    await act(async () => {
      releaseFirst();
      await Promise.allSettled([first, second]);
    });

    // The newer successful toggle owns the state; the older failure is mute.
    expect(result.current.groups[0]?.collapsed).toBe(true);
    expect(result.current.error).toBeNull();
  });

  it('keeps a group created while an older registry snapshot is loading', async () => {
    const registry = createLocalProjectRegistry(createMemoryStorage());
    await registry.addProject('C:\\Work\\App');
    const watch = createFakeWatch(['C:\\Work\\App']);
    let releaseGroups!: () => void;
    const groupGate = new Promise<void>((resolve) => {
      releaseGroups = resolve;
    });
    let groupReads = 0;
    const slowRegistry: ProjectRegistryTransport = {
      ...registry,
      async listGroups() {
        groupReads += 1;
        if (groupReads === 1) {
          await groupGate;
          return [];
        }
        return registry.listGroups();
      },
    };
    const { result } = renderHook(() => useProjects(slowRegistry, watch));

    await act(async () => {
      await result.current.createGroup('New');
    });
    await act(async () => {
      releaseGroups();
    });

    await waitFor(() => expect(result.current.projects).toHaveLength(1));
    expect(result.current.groups.map((group) => group.name)).toEqual(['New']);
  });

  it('preserves stored groups and a group created during a slow load', async () => {
    const registry = createLocalProjectRegistry(createMemoryStorage());
    const stored = await registry.createGroup('Stored');
    await registry.addProject('C:\\Work\\App');
    const watch = createFakeWatch(['C:\\Work\\App']);
    let releaseGroups!: () => void;
    const groupGate = new Promise<void>((resolve) => {
      releaseGroups = resolve;
    });
    let groupReads = 0;
    const slowRegistry: ProjectRegistryTransport = {
      ...registry,
      async listGroups() {
        groupReads += 1;
        if (groupReads === 1) {
          await groupGate;
          return [stored];
        }
        return registry.listGroups();
      },
    };
    const { result } = renderHook(() => useProjects(slowRegistry, watch));

    await act(async () => {
      await result.current.createGroup('Concurrent');
    });
    await act(async () => {
      releaseGroups();
    });

    await waitFor(() => expect(result.current.projects).toHaveLength(1));
    expect(result.current.groups.map((group) => group.name)).toEqual([
      'Stored',
      'Concurrent',
    ]);
  });

  it('applies a completed group snapshot when a project mutation invalidates the load', async () => {
    const registry = createLocalProjectRegistry(createMemoryStorage());
    await registry.createGroup('Stored');
    await registry.addProject('C:\\Work\\App');

    let releasePathCheck!: () => void;
    const pathGate = new Promise<void>((resolve) => {
      releasePathCheck = resolve;
    });
    const watch = createFakeWatch(['C:\\Work\\App', 'C:\\Work\\New']);
    const originalPathIsDirectory = watch.pathIsDirectory.bind(watch);
    watch.pathIsDirectory = async (path) => {
      // Only the startup verification is held; the concurrent add must run.
      if (path === 'C:\\Work\\App') await pathGate;
      return originalPathIsDirectory(path);
    };

    const { result } = renderHook(() => useProjects(registry, watch));
    // Adding a project bumps the project-load sequence while the first load
    // is still verifying the directory.
    await act(async () => {
      await result.current.addProject('C:\\Work\\New');
    });
    await act(async () => {
      releasePathCheck();
    });

    await waitFor(() =>
      expect(result.current.groups.map((group) => group.name)).toEqual([
        'Stored',
      ]),
    );
    // The stale project rows are still discarded (the concurrent add is the
    // current state), but the completed group snapshot was not lost with them.
    expect(
      result.current.projects.map((project) => project.path).sort(),
    ).toEqual(['C:\\Work\\New']);
  });

  it('renames a project through the registry and keeps its path', async () => {
    const registry = createLocalProjectRegistry(createMemoryStorage());
    const project = await registry.addProject('C:\\Work\\App');
    const watch = createFakeWatch(['C:\\Work\\App']);
    const { result } = renderHook(() => useProjects(registry, watch));
    await waitFor(() => expect(result.current.projects).toHaveLength(1));

    await act(async () => {
      await result.current.renameProject(project.id, 'Client App');
    });

    const renamed = result.current.projects.find(
      (entry) => entry.id === project.id,
    );
    expect(renamed?.displayName).toBe('Client App');
    expect(renamed?.path).toBe('C:\\Work\\App');
  });

  it('reveals a project through the native shell transport', async () => {
    const registry = createLocalProjectRegistry(createMemoryStorage());
    await registry.addProject('C:\\Work\\App');
    const revealed: string[] = [];
    const watch = createFakeWatch(['C:\\Work\\App']);
    watch.reveal = async (path) => {
      revealed.push(path);
    };
    const { result } = renderHook(() => useProjects(registry, watch));
    await waitFor(() => expect(result.current.projects).toHaveLength(1));

    await act(async () => {
      await result.current.revealProject(result.current.projects[0]!.id);
    });
    expect(revealed).toEqual(['C:\\Work\\App']);
  });

  it('exposes the before/after of a protection score', async () => {
    const registry = createLocalProjectRegistry(createMemoryStorage());
    const project = await registry.addProject('C:\\Work\\App');
    const watch = createFakeWatch(['C:\\Work\\App']);
    const { result } = renderHook(() => useProjects(registry, watch));
    await waitFor(() => expect(result.current.activeProject?.id).toBe(project.id));

    await act(async () => {
      await result.current.recordProtectScore(project.id, SAFE, 65);
    });

    expect(result.current.lastProtectDelta).toMatchObject({
      projectId: project.id,
      before: 65,
      after: 0,
    });

    act(() => {
      result.current.dismissLastProtectDelta();
    });
    expect(result.current.lastProtectDelta).toBeNull();
  });
});
