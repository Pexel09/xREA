// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { mockToFindingView } from '../results/findingView';
import { MOCK_FILES, MOCK_FINDINGS } from '../mock/mockData';
import { ScanScreen } from './ScanScreen';

const baseProps = {
  phase: null,
  errorMessage: null,
  revealedFiles: [] as string[],
  totalFiles: MOCK_FILES.length,
  currentFile: null as string | null,
  findings: [] as ReturnType<typeof mockToFindingView>[],
  projectName: 'sample-web-app',
  onStart: vi.fn(),
  onCancel: vi.fn(),
  onViewResults: vi.fn(),
};

describe('ScanScreen', () => {
  it('offers Start scan before a run begins', () => {
    const onStart = vi.fn();
    render(<ScanScreen {...baseProps} status="idle" onStart={onStart} />);

    fireEvent.click(screen.getByRole('button', { name: 'Start scan' }));
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it('announces the file currently being scanned and offers cancel', () => {
    const onCancel = vi.fn();
    render(
      <ScanScreen
        {...baseProps}
        status="running"
        phase="files"
        revealedFiles={MOCK_FILES.slice(0, 3)}
        currentFile={MOCK_FILES[3] ?? null}
        onCancel={onCancel}
      />,
    );

    expect(screen.getByText(new RegExp(MOCK_FILES[2] ?? ''))).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'View results' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel scan' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('offers View results when the scan completes', () => {
    const onViewResults = vi.fn();
    render(
      <ScanScreen
        {...baseProps}
        status="done"
        revealedFiles={[...MOCK_FILES]}
        findings={MOCK_FINDINGS.map(mockToFindingView)}
        onViewResults={onViewResults}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'View results' }));
    expect(onViewResults).toHaveBeenCalledTimes(1);
  });

  it('shows the failure inside the panel with a retry action', () => {
    const onStart = vi.fn();
    render(
      <ScanScreen
        {...baseProps}
        status="error"
        errorMessage="Scan bridge not found. Run bun run build:bridge first."
        onStart={onStart}
      />,
    );

    expect(screen.getByText(/Scan bridge not found/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry scan' }));
    expect(onStart).toHaveBeenCalledTimes(1);
  });
});
