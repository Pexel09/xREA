// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ProjectSwitcher } from './ProjectSwitcher';
import type { ProjectRecord } from '../projects/projectRegistry';

const baseProject: ProjectRecord = {
  id: 1,
  path: 'C:\\Work\\Alpha',
  displayName: 'Alpha',
  addedAt: '2026-12-08T08:00:00.000Z',
  lastOpenedAt: '2026-12-08T09:00:00.000Z',
  lastScanAt: '2026-12-08T09:10:00.000Z',
  lastRiskScore: 18,
  protectionStatus: 'partial',
  shieldActive: false,
  lastScanFingerprint: null,
  pathStatus: 'ok',
};

describe('ProjectSwitcher', () => {
  it('lists every project and marks the active one', () => {
    render(
      <ProjectSwitcher
        projects={[baseProject, { ...baseProject, id: 2, displayName: 'Beta' }]}
        activeProjectId={1}
        staleProjectIds={new Set([2])}
        canAdd
        onSelect={vi.fn()}
        onAdd={vi.fn()}
        onRemove={vi.fn()}
      />,
    );

    expect(screen.getByText('Alpha')).toBeTruthy();
    expect(screen.getByText('Beta')).toBeTruthy();
    expect(screen.getByText('18')).toBeTruthy();
    expect(screen.getByText('Stale')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /^Alpha/ }).getAttribute('aria-current'),
    ).toBe('true');
  });

  it('switches, adds, and removes through the provided handlers', () => {
    const onSelect = vi.fn();
    const onAdd = vi.fn();
    const onRemove = vi.fn();
    render(
      <ProjectSwitcher
        projects={[baseProject]}
        activeProjectId={1}
        staleProjectIds={new Set()}
        canAdd
        onSelect={onSelect}
        onAdd={onAdd}
        onRemove={onRemove}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /^Alpha/ }));
    expect(onSelect).toHaveBeenCalledWith(1);

    fireEvent.click(screen.getByRole('button', { name: 'Add project' }));
    expect(onAdd).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Remove Alpha' }));
    expect(onRemove).toHaveBeenCalledWith(1);
  });

  it('labels a missing folder and disables Add outside the desktop app', () => {
    render(
      <ProjectSwitcher
        projects={[{ ...baseProject, pathStatus: 'missing' }]}
        activeProjectId={1}
        staleProjectIds={new Set()}
        canAdd={false}
        onSelect={vi.fn()}
        onAdd={vi.fn()}
        onRemove={vi.fn()}
      />,
    );

    expect(screen.getByText('Missing')).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Add project' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
});
