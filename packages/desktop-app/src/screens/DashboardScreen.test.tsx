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
  lastScanLabel: null,
  selectedCount: 0,
  riskScore: null,
  riskTrend: [],
  protectionLabel: 'Unprotected',
  stale: false,
  projectPath: 'C:\\proj',
  projectMissing: false,
  onRescan: vi.fn(),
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
    expect(screen.getByText('No score yet')).toBeTruthy();
    expect(screen.getAllByText('—')).toHaveLength(5);
  });

  it('runs a scan from the primary action', () => {
    const onScanProject = vi.fn();
    render(<DashboardScreen {...baseProps} onScanProject={onScanProject} />);

    fireEvent.click(screen.getByRole('button', { name: 'Scan project' }));

    expect(onScanProject).toHaveBeenCalledTimes(1);
  });

  it('flags a missing project and disables scanning', () => {
    render(
      <DashboardScreen
        {...baseProps}
        projectMissing
        projectPath={'C:\\Gone'}
        onRelocateProject={vi.fn()}
        onRemoveProject={vi.fn()}
      />,
    );

    expect(screen.getByRole('alert').textContent).toContain('C:\\Gone');
    expect(screen.getByText(/is missing/)).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Scan project' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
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
        lastScanLabel="Today, 09:41"
        selectedCount={7}
        riskScore={42}
        riskTrend={[58, 42]}
        protectionLabel="Partial"
        lastProtectDelta={{ before: 58, after: 42 }}
      />,
    );

    expect(screen.getByText('At risk')).toBeTruthy();
    expect(screen.getByText('42')).toBeTruthy();
    expect(screen.getByText('Moderate risk')).toBeTruthy();
    expect(screen.getByText('58 → 42')).toBeTruthy();
    expect(screen.getByText('2 secrets would ship in the client bundle.')).toBeTruthy();
    expect(screen.getAllByText('Today, 09:41').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: 'Protect selected' }));
    expect(onProtect).toHaveBeenCalledTimes(1);
  });

  it('offers the add-project card only in the empty desktop state', () => {
    const onAddProject = vi.fn();
    const { rerender } = render(
      <DashboardScreen {...baseProps} onAddProject={onAddProject} />,
    );

    const addCard = screen.getByText('Add your first project');
    expect(addCard).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add project' }));
    expect(onAddProject).toHaveBeenCalledTimes(1);

    // Without the prop (browser preview / project selected) the card is gone.
    rerender(<DashboardScreen {...baseProps} />);
    expect(screen.queryByText('Add your first project')).toBeNull();
  });
});
