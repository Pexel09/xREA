// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { mockToFindingView } from '../results/findingView';
import { MOCK_FINDINGS } from '../mock/mockData';
import { ResultsScreen } from './ResultsScreen';

const FINDING_VIEWS = MOCK_FINDINGS.map(mockToFindingView);
const firstFinding = FINDING_VIEWS[0] as (typeof FINDING_VIEWS)[number];

describe('ResultsScreen', () => {
  it('expands a finding to show its explanation and location', () => {
    render(
      <ResultsScreen
        findings={FINDING_VIEWS}
        selectedIds={new Set(FINDING_VIEWS.map((f) => f.id))}
        hasScanned
        projectName="sample-web-app"
        toolsNote={null}
        onToggle={vi.fn()}
        onSelectAll={vi.fn()}
        onClearSelection={vi.fn()}
        onRunScan={vi.fn()}
      />,
    );

    const toggle = screen.getByRole('button', { name: new RegExp(firstFinding.title) });
    expect(screen.queryByText(firstFinding.explanation)).toBeNull();

    fireEvent.click(toggle);

    expect(screen.getByText(firstFinding.explanation)).toBeTruthy();
    expect(screen.getByText(new RegExp(`${firstFinding.file}:${firstFinding.line}`))).toBeTruthy();
  });

  it('reports checkbox toggles for the protection pass', () => {
    const onToggle = vi.fn();
    render(
      <ResultsScreen
        findings={FINDING_VIEWS}
        selectedIds={new Set<string>()}
        hasScanned
        projectName="sample-web-app"
        toolsNote={null}
        onToggle={onToggle}
        onSelectAll={vi.fn()}
        onClearSelection={vi.fn()}
        onRunScan={vi.fn()}
      />,
    );

    const checkbox = screen.getByLabelText(
      new RegExp(`Include in protection pass: ${firstFinding.title}`),
    );
    fireEvent.click(checkbox);

    expect(onToggle).toHaveBeenCalledWith(firstFinding.id);
  });

  it('shows an honest empty state before any scan', () => {
    const onRunScan = vi.fn();
    render(
      <ResultsScreen
        findings={[]}
        selectedIds={new Set<string>()}
        hasScanned={false}
        projectName="sample-web-app"
        toolsNote={null}
        onToggle={vi.fn()}
        onSelectAll={vi.fn()}
        onClearSelection={vi.fn()}
        onRunScan={onRunScan}
      />,
    );

    expect(screen.getByText(/No results yet/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Run a scan' }));
    expect(onRunScan).toHaveBeenCalledTimes(1);
  });
});
