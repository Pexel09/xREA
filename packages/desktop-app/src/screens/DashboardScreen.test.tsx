// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DashboardScreen } from './DashboardScreen';

const baseProps = {
  protection: 'not-scanned' as const,
  projectName: 'sample-web-app',
  dataSourceLabel: 'Mock preview (browser)',
  findingSentence: 'Not scanned yet. Run a scan to see what would ship.',
  stats: { filesScanned: null, secrets: 0, vulnerabilities: 0, logicFlags: null },
  lastScan: null,
  selectedCount: 0,
  onScanProject: vi.fn(),
  onViewResults: vi.fn(),
  onProtect: vi.fn(),
};

describe('DashboardScreen', () => {
  it('shows the Not Scanned status and an honest dash for unscanned files', () => {
    render(<DashboardScreen {...baseProps} />);

    expect(screen.getByRole('heading', { name: 'Overview' })).toBeTruthy();
    expect(screen.getByText('Not scanned')).toBeTruthy();
    expect(screen.getByText('Not scanned yet. Run a scan to see what would ship.')).toBeTruthy();
    expect(screen.getAllByText('—')).toHaveLength(4);
  });

  it('runs a scan from the primary action', () => {
    const onScanProject = vi.fn();
    render(<DashboardScreen {...baseProps} onScanProject={onScanProject} />);

    fireEvent.click(screen.getByRole('button', { name: 'Scan project' }));

    expect(onScanProject).toHaveBeenCalledTimes(1);
  });

  it('shows the at-risk finding sentence after a scan', () => {
    const onProtect = vi.fn();
    render(
      <DashboardScreen
        {...baseProps}
        onProtect={onProtect}
        protection="at-risk"
        findingSentence="2 secrets would ship in the client bundle."
        stats={{ filesScanned: 20, secrets: 2, vulnerabilities: 3, logicFlags: 2 }}
        lastScan={{
          whenLabel: 'Today, 09:41',
          durationLabel: '8 seconds',
          secrets: 2,
          vulnerabilities: 3,
          logicFlags: 2,
        }}
        selectedCount={7}
      />,
    );

    expect(screen.getByText('At risk')).toBeTruthy();
    expect(screen.getByText('2 secrets would ship in the client bundle.')).toBeTruthy();
    expect(screen.getByText('Today, 09:41')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Protect selected' }));
    expect(onProtect).toHaveBeenCalledTimes(1);
  });
});
