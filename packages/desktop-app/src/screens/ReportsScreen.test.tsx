// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createMockReportTransport } from '../bridge/reportClient';
import type { RunHistoryEntry } from '../history/runHistory';
import { createMemoryStorage } from '../llm/consent';
import { createLocalProjectRegistry } from '../projects/localProjectRegistry';
import { computeCloneRisk } from '../projects/projectRegistry';
import type { ProjectRecord } from '../projects/projectRegistry';
import { ReportsScreen } from './ReportsScreen';

const project: ProjectRecord = {
  id: 1,
  groupId: null,
  sortOrder: 0,
  path: 'C:\\proj',
  displayName: 'proj',
  addedAt: '2026-12-08T08:00:00.000Z',
  lastOpenedAt: '2026-12-08T08:00:00.000Z',
  lastScanAt: '2026-12-08T09:00:00.000Z',
  lastRiskScore: 42,
  protectionStatus: 'partial',
  shieldActive: false,
  lastScanFingerprint: null,
  pathStatus: 'ok',
};
const projectRegistry = createLocalProjectRegistry(createMemoryStorage());

const protectEntry: RunHistoryEntry = {
  id: 'run-protect-1',
  kind: 'protect',
  projectKey: 'C:\\proj',
  projectName: 'proj',
  startedAt: '2026-12-08T09:00:00.000Z',
  finishedAt: '2026-12-08T09:00:05.000Z',
  durationMs: 5000,
  summary: { filesScanned: null, secrets: 1, vulnerabilities: 0, logicFlags: null },
  findings: [],
  protection: {
    buildId: '0123456789abcdef',
    configFile: 'shield.config.ts',
    backupFile: null,
    manifestPath: 'C:\\proj\\.xrea\\builds\\0123456789abcdef\\manifest.json',
    protectedFiles: ['src/config.ts'],
  },
  providerId: null,
  modelId: null,
  warnings: [],
};

describe('ReportsScreen', () => {
  it('shows an honest empty state', () => {
    render(
      <ReportsScreen
        history={[]}
        projects={[project]}
        projectRegistry={projectRegistry}
        reportTransport={createMockReportTransport()}
        onClearHistory={vi.fn()}
      />,
    );

    expect(screen.getByText(/No runs yet/)).toBeTruthy();
  });

  it('exports a report containing the build id and file hashes', async () => {
    const saveTextFile = vi.fn().mockResolvedValue('report.json');
    const transport = {
      ...createMockReportTransport(),
      saveTextFile,
    };
    render(
      <ReportsScreen
        history={[protectEntry]}
        projects={[project]}
        projectRegistry={projectRegistry}
        reportTransport={transport}
        onClearHistory={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Export' }));

    await waitFor(() => expect(saveTextFile).toHaveBeenCalled());
    const content = (saveTextFile.mock.calls[0] as unknown[])[1] as string;
    expect(content).toContain('0123456789abcdef');
    expect(content).toContain('mocksha256');
    expect(await screen.findByText(/Report saved to report\.json/)).toBeTruthy();
  });

  it('exports a project clone-risk history', async () => {
    const registry = createLocalProjectRegistry(createMemoryStorage());
    const added = await registry.addProject('C:\\proj');
    await registry.recordScore({
      projectId: added.id,
      result: computeCloneRisk({
        findings: [{ file: 'src/config.ts', riskTier: 'critical' }],
        protectedFiles: [],
        shieldActive: false,
      }),
      trigger: 'scan',
      recordedAt: '2026-12-08T10:00:00.000Z',
    });

    const saveTextFile = vi.fn().mockResolvedValue('risk.json');
    const transport = { ...createMockReportTransport(), saveTextFile };
    render(
      <ReportsScreen
        history={[]}
        projects={[added]}
        projectRegistry={registry}
        reportTransport={transport}
        onClearHistory={vi.fn()}
      />,
    );

    await screen.findByText(/1 critical/);
    fireEvent.click(screen.getByRole('button', { name: 'Export risk history' }));

    await waitFor(() => expect(saveTextFile).toHaveBeenCalled());
    const content = (saveTextFile.mock.calls[0] as unknown[])[1] as string;
    expect(content).toContain('"name": "proj"');
    expect(content).toContain('"latestScore": 65');
    expect(content).toContain('"trigger": "scan"');
  });
});
