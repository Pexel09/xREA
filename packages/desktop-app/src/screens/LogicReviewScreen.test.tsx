// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockLogicTransport } from '../bridge/logicClient';
import { createMockPreviewTransport } from '../bridge/previewClient';
import { mockToFindingView } from '../results/findingView';
import { MOCK_FINDINGS } from '../mock/mockData';
import { LogicReviewScreen } from './LogicReviewScreen';

const FINDING_VIEWS = MOCK_FINDINGS.map(mockToFindingView);

function renderScreen(overrides: Partial<Parameters<typeof LogicReviewScreen>[0]> = {}) {
  const props = {
    hasScanned: true,
    projectName: 'sample-web-app',
    projectKey: 'test-project-logic-review',
    previewRoot: null,
    findings: FINDING_VIEWS,
    previewTransport: createMockPreviewTransport(),
    logicTransport: createMockLogicTransport(),
    onLogicFindings: vi.fn(),
    onRunScan: vi.fn(),
    ...overrides,
  };
  return { props, ...render(<LogicReviewScreen {...props} />) };
}

describe('LogicReviewScreen', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('defaults to the local Ollama provider', () => {
    renderScreen();

    const ollama = screen.getByRole('radio', { name: /Ollama/ });
    expect(ollama.getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText(/never leave the machine/)).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Run logic pass' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it('requires an explicit checkbox before saving cloud consent', async () => {
    renderScreen();

    fireEvent.click(screen.getByRole('radio', { name: /OpenAI API/ }));

    const save = screen.getByRole('button', {
      name: 'Save consent for this project',
    }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText('Model'), {
      target: { value: 'gpt-example-model' },
    });
    fireEvent.click(
      screen.getByLabelText(/I understand flagged excerpts/),
    );

    const enabledSave = screen.getByRole('button', {
      name: 'Save consent for this project',
    }) as HTMLButtonElement;
    expect(enabledSave.disabled).toBe(false);

    fireEvent.click(enabledSave);

    expect(await screen.findByText('Saved for this project')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Revoke consent' })).toBeTruthy();
  });

  it('builds an exact preview with totals and redacted-free excerpts', async () => {
    renderScreen();

    fireEvent.click(screen.getByRole('button', { name: 'Build preview' }));

    await waitFor(() =>
      expect(screen.getByText(/return eval\(input\);/)).toBeTruthy(),
    );
    expect(screen.getByText(/tokens/)).toBeTruthy();
  });

  it('runs the local pass only after consent and preview, then reports findings', async () => {
    const onLogicFindings = vi.fn();
    renderScreen({ onLogicFindings });

    const runButton = () =>
      screen.getByRole('button', { name: 'Run logic pass' }) as HTMLButtonElement;

    expect(runButton().disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Build preview' }));
    await waitFor(() =>
      expect(screen.getByText(/return eval\(input\);/)).toBeTruthy(),
    );
    // Preview alone is not enough: consent is still missing.
    expect(runButton().disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Save for this project' }));
    expect(runButton().disabled).toBe(false);

    fireEvent.click(runButton());

    await waitFor(() =>
      expect(screen.getByText(/Trial length, discount stacking/)).toBeTruthy(),
    );
    expect(onLogicFindings).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ category: 'logic' }),
      ]),
      expect.objectContaining({ providerId: 'ollama' }),
    );
  });

  it('keeps cloud providers gated after consent, with the Phase 7 note', async () => {
    renderScreen();

    fireEvent.click(screen.getByRole('radio', { name: /OpenAI API/ }));
    fireEvent.change(screen.getByLabelText('Model'), {
      target: { value: 'gpt-example-model' },
    });
    fireEvent.click(screen.getByLabelText(/I understand flagged excerpts/));
    fireEvent.click(
      screen.getByRole('button', { name: 'Save consent for this project' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Build preview' }));
    await waitFor(() =>
      expect(screen.getByText(/return eval\(input\);/)).toBeTruthy(),
    );

    const run = screen.getByRole('button', {
      name: 'Run logic pass',
    }) as HTMLButtonElement;
    expect(run.disabled).toBe(true);
    expect(screen.getByText(/Add an API key for OpenAI API in Settings/)).toBeTruthy();
  });

  it('shows an honest empty state before any scan', () => {
    const onRunScan = vi.fn();
    renderScreen({ hasScanned: false, findings: [], onRunScan });

    expect(screen.getByText(/No scan to review yet/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Run a scan' }));
    expect(onRunScan).toHaveBeenCalledTimes(1);
  });
});
