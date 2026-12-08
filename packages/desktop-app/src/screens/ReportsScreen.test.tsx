// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createMockReportTransport } from '../bridge/reportClient';
import type { RunHistoryEntry } from '../history/runHistory';
import { ReportsScreen } from './ReportsScreen';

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
};

describe('ReportsScreen', () => {
  it('shows an honest empty state', () => {
    render(
      <ReportsScreen
        history={[]}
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
});
