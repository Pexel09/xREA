// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createMockProtectTransport } from '../bridge/protectClient';
import { mockToFindingView } from '../results/findingView';
import { MOCK_FINDINGS } from '../mock/mockData';
import { ProtectScreen } from './ProtectScreen';

const FINDING_VIEWS = MOCK_FINDINGS.map(mockToFindingView);
const ALL_IDS = new Set(FINDING_VIEWS.map((finding) => finding.id));

function renderScreen(
  overrides: Partial<Parameters<typeof ProtectScreen>[0]> = {},
) {
  const props = {
    hasScanned: true,
    projectName: 'sample-web-app',
    previewRoot: null,
    findings: FINDING_VIEWS,
    selectedIds: ALL_IDS,
    protectTransport: createMockProtectTransport(),
    onRunScan: vi.fn(),
    onViewResults: vi.fn(),
    ...overrides,
  };
  return { props, ...render(<ProtectScreen {...props} />) };
}

describe('ProtectScreen', () => {
  it('shows an honest empty state before any scan', () => {
    const onRunScan = vi.fn();
    renderScreen({ hasScanned: false, findings: [], onRunScan });

    expect(screen.getByText(/Nothing to protect yet/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Run a scan' }));
    expect(onRunScan).toHaveBeenCalledTimes(1);
  });

  it('directs to Results when nothing is selected', () => {
    const onViewResults = vi.fn();
    renderScreen({ selectedIds: new Set<string>(), onViewResults });

    expect(screen.getByText(/No findings selected/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'View results' }));
    expect(onViewResults).toHaveBeenCalledTimes(1);
  });

  it('requires a config preview before protecting, then shows the outcome', async () => {
    renderScreen({ scoreChange: { before: 78, after: 14 } });

    const protectNow = () =>
      screen.getByRole('button', { name: 'Protect now' }) as HTMLButtonElement;
    expect(protectNow().disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Build config preview' }));
    await waitFor(() =>
      expect(screen.getAllByText(/features-billing/).length).toBeGreaterThan(0),
    );
    expect(screen.getByText(/New config/)).toBeTruthy();
    expect(protectNow().disabled).toBe(false);

    fireEvent.click(protectNow());

    await waitFor(() =>
      expect(screen.getByText('Protected')).toBeTruthy(),
    );
    expect(screen.getByText('mock-build-1')).toBeTruthy();
    expect(
      screen.getByRole('group', { name: 'Clone risk before 78, after 14' }),
    ).toBeTruthy();
    expect(
      screen.getByText('64 points lower after this protection pass.'),
    ).toBeTruthy();
  });
});
