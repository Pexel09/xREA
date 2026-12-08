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
