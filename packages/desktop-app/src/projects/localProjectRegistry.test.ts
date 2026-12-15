import { describe, expect, it } from 'vitest';
import { createMemoryStorage } from '../llm/consent';
import { createLocalProjectRegistry } from './localProjectRegistry';
import { computeCloneRisk } from './projectRegistry';

const RISKY = computeCloneRisk({
  findings: [{ file: 'src/config.ts', riskTier: 'critical' }],
  protectedFiles: [],
  shieldActive: false,
});

const SAFE = computeCloneRisk({
  findings: [{ file: 'src/config.ts', riskTier: 'critical' }],
  protectedFiles: ['src/config.ts'],
  shieldActive: true,
});

describe('createLocalProjectRegistry', () => {
  it('adds a project once across Windows path casing and reports it', async () => {
    const registry = createLocalProjectRegistry(createMemoryStorage());
    const first = await registry.addProject('C:\\Work\\App');
    const second = await registry.addProject('c:\\work\\app\\');

    expect(second.id).toBe(first.id);
    expect(await registry.listProjects()).toHaveLength(1);
    expect(first.displayName).toBe('App');
  });

  it('keeps the explicit sidebar order when a project is opened', async () => {
    const registry = createLocalProjectRegistry(createMemoryStorage());
    const a = await registry.addProject('C:\\Work\\A');
    const b = await registry.addProject('C:\\Work\\B');
    await registry.markOpened(b.id, '2030-01-01T00:00:00.000Z');

    // Opening no longer reorders the tree: the user's order wins.
    const list = await registry.listProjects();
    expect(list[0]?.id).toBe(a.id);
    expect(list[1]?.id).toBe(b.id);
  });

  it('renames a project display name without touching its path', async () => {
    const registry = createLocalProjectRegistry(createMemoryStorage());
    const project = await registry.addProject('C:\\Work\\App');

    const renamed = await registry.renameProject(project.id, '  Client App  ');
    expect(renamed.displayName).toBe('Client App');
    expect(renamed.path).toBe('C:\\Work\\App');
    expect((await registry.listProjects())[0]?.displayName).toBe('Client App');

    await expect(registry.renameProject(project.id, '   ')).rejects.toThrow(
      /cannot be empty/,
    );
  });

  it('creates, renames, collapses, and deletes groups', async () => {
    const registry = createLocalProjectRegistry(createMemoryStorage());
    const project = await registry.addProject('C:\\Work\\App');
    const first = await registry.createGroup('Work');
    const second = await registry.createGroup('Clients');

    expect((await registry.listGroups()).map((group) => group.name)).toEqual([
      'Work',
      'Clients',
    ]);

    await registry.renameGroup(first.id, 'Day job');
    await registry.setGroupCollapsed(first.id, true);
    const groups = await registry.listGroups();
    expect(groups[0]?.name).toBe('Day job');
    expect(groups[0]?.collapsed).toBe(true);

    await registry.arrangeProjects([{ id: project.id, groupId: first.id }]);
    await registry.deleteGroup(first.id);

    expect((await registry.listGroups()).map((group) => group.id)).toEqual([
      second.id,
    ]);
    // The project survives, ungrouped; only the container is gone.
    expect((await registry.listProjects())[0]?.groupId).toBeNull();
  });

  it('never reuses a deleted group id', async () => {
    const registry = createLocalProjectRegistry(createMemoryStorage());
    const first = await registry.createGroup('First');
    await registry.deleteGroup(first.id);
    const second = await registry.createGroup('Second');

    expect(second.id).toBeGreaterThan(first.id);
  });

  it('does not persist a group id that no longer exists', async () => {
    const registry = createLocalProjectRegistry(createMemoryStorage());
    const project = await registry.addProject('C:\\Work\\App');

    await registry.arrangeProjects([{ id: project.id, groupId: 999 }]);

    expect((await registry.listProjects())[0]?.groupId).toBeNull();
  });

  it('orders projects by group order and then by explicit position', async () => {
    const registry = createLocalProjectRegistry(createMemoryStorage());
    const a = await registry.addProject('C:\\Work\\A');
    const b = await registry.addProject('C:\\Work\\B');
    const group = await registry.createGroup('Work');

    await registry.arrangeProjects([
      { id: b.id, groupId: group.id },
      { id: a.id, groupId: group.id },
    ]);

    const list = await registry.listProjects();
    expect(list.map((project) => project.id)).toEqual([b.id, a.id]);
    expect(list.every((project) => project.groupId === group.id)).toBe(true);
  });

  it('upgrades v1 browser-preview state in place', async () => {
    const storage = createMemoryStorage();
    storage.setItem(
      'xrea.project-registry.v1',
      JSON.stringify({
        schemaVersion: 1,
        projects: [
          {
            id: 1,
            path: 'C:\\Work\\Legacy',
            displayName: 'Legacy',
            addedAt: '2026-12-08T08:00:00.000Z',
            lastOpenedAt: null,
            lastScanAt: null,
            lastRiskScore: null,
            protectionStatus: 'unprotected',
            shieldActive: false,
            lastScanFingerprint: null,
            pathStatus: 'ok',
          },
        ],
        scores: [],
        protectedFiles: [],
      }),
    );

    const registry = createLocalProjectRegistry(storage);
    const projects = await registry.listProjects();
    expect(projects).toHaveLength(1);
    expect(projects[0]?.groupId).toBeNull();
    expect(projects[0]?.sortOrder).toBe(0);
    expect(await registry.listGroups()).toEqual([]);
  });

  it('records a scan score on the project row and keeps the history', async () => {
    const registry = createLocalProjectRegistry(createMemoryStorage());
    const project = await registry.addProject('C:\\Work\\App');
    const scanEntry = await registry.recordScore({
      projectId: project.id,
      result: RISKY,
      trigger: 'scan',
      recordedAt: '2026-12-08T10:00:00.000Z',
    });

    const afterScan = (await registry.listProjects())[0]!;
    expect(scanEntry.score).toBe(65);
    expect(afterScan.lastRiskScore).toBe(65);
    expect(afterScan.lastScanAt).toBe('2026-12-08T10:00:00.000Z');
    expect(afterScan.protectionStatus).toBe('unprotected');

    const protectEntry = await registry.recordScore({
      projectId: project.id,
      result: SAFE,
      trigger: 'protect',
      scoreBefore: scanEntry.score,
      recordedAt: '2026-12-08T10:05:00.000Z',
    });

    const afterProtect = (await registry.listProjects())[0]!;
    expect(protectEntry.score).toBe(0);
    expect(protectEntry.scoreBefore).toBe(65);
    expect(afterProtect.lastRiskScore).toBe(0);
    // A protection pass does not pretend a rescan happened.
    expect(afterProtect.lastScanAt).toBe('2026-12-08T10:00:00.000Z');
    expect(afterProtect.protectionStatus).toBe('protected');
    expect(afterProtect.shieldActive).toBe(true);

    const scores = await registry.listScores(project.id);
    expect(scores.map((entry) => entry.score)).toEqual([0, 65]);
  });

  it('rejects a score for an unknown project', async () => {
    const registry = createLocalProjectRegistry(createMemoryStorage());
    await expect(
      registry.recordScore({
        projectId: 99,
        result: RISKY,
        trigger: 'scan',
      }),
    ).rejects.toThrow(/no longer registered/);
  });

  it('cascades scores and protected files on removal', async () => {
    const registry = createLocalProjectRegistry(createMemoryStorage());
    const project = await registry.addProject('C:\\Work\\App');
    await registry.recordScore({
      projectId: project.id,
      result: RISKY,
      trigger: 'scan',
    });
    await registry.setProtectedFiles(project.id, ['src/a.ts'], 'build-1');

    await registry.removeProject(project.id);

    expect(await registry.listProjects()).toEqual([]);
    expect(await registry.listScores(project.id)).toEqual([]);
    expect(await registry.listProtectedFiles(project.id)).toEqual([]);
  });

  it('upserts protected files and keeps the newest build id', async () => {
    const registry = createLocalProjectRegistry(createMemoryStorage());
    const project = await registry.addProject('C:\\Work\\App');
    await registry.setProtectedFiles(
      project.id,
      ['src/b.ts', 'src/a.ts'],
      'build-1',
      '2026-12-08T10:00:00.000Z',
    );
    await registry.setProtectedFiles(
      project.id,
      ['src/a.ts'],
      'build-2',
      '2026-12-08T11:00:00.000Z',
    );

    expect(await registry.listProtectedFiles(project.id)).toEqual([
      'src/a.ts',
      'src/b.ts',
    ]);
  });

  it('relocates a missing project and refuses a duplicate target', async () => {
    const registry = createLocalProjectRegistry(createMemoryStorage());
    const first = await registry.addProject('C:\\Old\\App');
    const second = await registry.addProject('C:\\Work\\Other');

    const moved = await registry.relocateProject(first.id, 'D:\\New\\App');
    expect(moved.path).toBe('D:\\New\\App');
    expect(moved.displayName).toBe('App');
    expect(moved.pathStatus).toBe('ok');

    await expect(
      registry.relocateProject(first.id, second.path),
    ).rejects.toThrow(/already in the project list/);
  });

  it('flags a path missing without dropping the project', async () => {
    const registry = createLocalProjectRegistry(createMemoryStorage());
    const project = await registry.addProject('C:\\Work\\App');
    await registry.setPathStatus(project.id, 'missing');

    const list = await registry.listProjects();
    expect(list).toHaveLength(1);
    expect(list[0]?.pathStatus).toBe('missing');
  });

  it('persists across registry instances sharing storage', async () => {
    const storage = createMemoryStorage();
    const first = createLocalProjectRegistry(storage);
    await first.addProject('C:\\Work\\App');
    const second = createLocalProjectRegistry(storage);
    expect(await second.listProjects()).toHaveLength(1);
  });

  it('seeds one preview project for the browser demo', async () => {
    const registry = createLocalProjectRegistry(createMemoryStorage(), {
      seedPreview: true,
    });
    const projects = await registry.listProjects();
    expect(projects).toHaveLength(1);
    expect(projects[0]?.path).toBe('preview://sample-web-app');
    expect(projects[0]?.displayName).toBe('sample-web-app');
  });
});
