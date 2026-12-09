// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ProjectSwitcher } from './ProjectSwitcher';
import type { ProjectSwitcherProps } from './ProjectSwitcher';
import type {
  ProjectGroupRecord,
  ProjectRecord,
} from '../projects/projectRegistry';

const baseProject: ProjectRecord = {
  id: 1,
  groupId: null,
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
  sortOrder: 0,
};

const secondProject: ProjectRecord = {
  ...baseProject,
  id: 2,
  displayName: 'Beta',
  path: 'C:\\Work\\Beta',
  lastRiskScore: null,
  sortOrder: 1,
};

const workGroup: ProjectGroupRecord = {
  id: 10,
  name: 'Work',
  sortOrder: 0,
  collapsed: false,
  createdAt: '2026-12-08T08:00:00.000Z',
};

function renderSwitcher(
  overrides: Partial<ProjectSwitcherProps> = {},
): ProjectSwitcherProps {
  const props: ProjectSwitcherProps = {
    projects: [baseProject, secondProject],
    groups: [],
    activeProjectId: 1,
    staleProjectIds: new Set(),
    canAdd: true,
    onSelect: vi.fn(),
    onAdd: vi.fn(),
    onRemove: vi.fn(),
    onRename: vi.fn(),
    onReveal: vi.fn(),
    onArrange: vi.fn(),
    onCreateGroup: vi.fn(),
    onRenameGroup: vi.fn(),
    onDeleteGroup: vi.fn(),
    onToggleGroup: vi.fn(),
    ...overrides,
  };
  render(<ProjectSwitcher {...props} />);
  return props;
}

describe('ProjectSwitcher', () => {
  it('lists every project and marks the active one with its status', () => {
    renderSwitcher({ staleProjectIds: new Set([2]) });

    expect(screen.getByText('Alpha')).toBeTruthy();
    expect(screen.getByText('Beta')).toBeTruthy();
    expect(screen.getByText('18')).toBeTruthy();
    expect(screen.getByText('Stale')).toBeTruthy();
    expect(
      screen
        .getByRole('button', { name: /^Alpha/ })
        .getAttribute('aria-current'),
    ).toBe('true');
  });

  it('switches and adds through the provided handlers', () => {
    const props = renderSwitcher();

    fireEvent.click(screen.getByRole('button', { name: /^Alpha/ }));
    expect(props.onSelect).toHaveBeenCalledWith(1);

    fireEvent.click(screen.getByRole('button', { name: 'Add project' }));
    expect(props.onAdd).toHaveBeenCalledTimes(1);
  });

  it('disables Add outside the desktop app', () => {
    renderSwitcher({ canAdd: false });
    expect(
      (screen.getByRole('button', { name: 'Add project' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it('filters by project name and by group name', () => {
    renderSwitcher({
      projects: [{ ...baseProject, groupId: 10 }, secondProject],
      groups: [workGroup],
    });

    fireEvent.change(screen.getByLabelText('Filter projects'), {
      target: { value: 'beta' },
    });
    expect(screen.queryByText('Alpha')).toBeNull();
    expect(screen.getByText('Beta')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Filter projects'), {
      target: { value: 'work' },
    });
    expect(screen.getByText('Alpha')).toBeTruthy();
  });

  it('renders an empty group so it can still be managed', () => {
    renderSwitcher({ projects: [], groups: [workGroup] });

    expect(
      screen.getByRole('button', { name: 'Toggle group Work' }),
    ).toBeTruthy();
    expect(screen.queryByText(/No projects match/)).toBeNull();
  });

  it('keeps a menu open when its own trigger is pressed', () => {
    renderSwitcher();
    const trigger = screen.getByRole('button', {
      name: 'Project actions for Alpha',
    });

    fireEvent.click(trigger);
    expect(screen.getByRole('menuitem', { name: 'Rename' })).toBeTruthy();

    // The click-away listener must recognise the trigger's padding.
    fireEvent.pointerDown(trigger);
    expect(screen.getByRole('menuitem', { name: 'Rename' })).toBeTruthy();
  });

  it('moves focus through the project menu and restores it on Escape', () => {
    renderSwitcher();
    const trigger = screen.getByRole('button', {
      name: 'Project actions for Alpha',
    });

    fireEvent.click(trigger);
    const rename = screen.getByRole('menuitem', { name: 'Rename' });
    expect(document.activeElement).toBe(rename);

    fireEvent.keyDown(rename, { key: 'ArrowDown' });
    expect((document.activeElement as HTMLElement).textContent).toContain(
      'Reveal in Explorer',
    );

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });
    expect(screen.queryByRole('menuitem', { name: 'Rename' })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('closes the menu on Tab and keeps actions out of the tab order', async () => {
    renderSwitcher();
    fireEvent.click(
      screen.getByRole('button', { name: 'Project actions for Alpha' }),
    );
    const rename = screen.getByRole('menuitem', { name: 'Rename' });
    expect(rename.getAttribute('tabindex')).toBe('-1');

    // Tab is not prevented: the browser moves focus out before the menu closes.
    const notPrevented = fireEvent.keyDown(rename, { key: 'Tab' });
    expect(notPrevented).toBe(true);
    await waitFor(() =>
      expect(screen.queryByRole('menuitem', { name: 'Rename' })).toBeNull(),
    );
  });

  it('focuses the group menu and restores focus on Escape', () => {
    renderSwitcher({ groups: [workGroup] });
    const trigger = screen.getByRole('button', {
      name: 'Group actions for Work',
    });

    fireEvent.click(trigger);
    const rename = screen.getByRole('menuitem', { name: 'Rename group' });
    expect(document.activeElement).toBe(rename);

    fireEvent.keyDown(rename, { key: 'Escape' });
    expect(screen.queryByRole('menuitem', { name: 'Rename group' })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('hides group members when the group is collapsed and toggles it', () => {
    const props = renderSwitcher({
      projects: [{ ...baseProject, groupId: 10 }],
      groups: [{ ...workGroup, collapsed: true }],
    });

    expect(screen.queryByText('Alpha')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Toggle group Work' }));
    expect(props.onToggleGroup).toHaveBeenCalledWith(10);
  });

  it('renames a project from its menu without touching the path', () => {
    const props = renderSwitcher();

    fireEvent.click(
      screen.getByRole('button', { name: 'Project actions for Alpha' }),
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
    const input = screen.getByLabelText('Rename Alpha');
    fireEvent.change(input, { target: { value: 'Alpha Pro' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(props.onRename).toHaveBeenCalledWith(1, 'Alpha Pro');
  });

  it('moves a project into a group from its menu', () => {
    const props = renderSwitcher({ groups: [workGroup] });

    fireEvent.click(
      screen.getByRole('button', { name: 'Project actions for Alpha' }),
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Work' }));

    expect(props.onArrange).toHaveBeenCalledWith([
      { id: 2, groupId: null },
      { id: 1, groupId: 10 },
    ]);
  });

  it('creates a group inline', () => {
    const props = renderSwitcher();

    fireEvent.click(screen.getByRole('button', { name: '+ New group' }));
    const input = screen.getByLabelText('New group name');
    fireEvent.change(input, { target: { value: 'Clients' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(props.onCreateGroup).toHaveBeenCalledWith('Clients');
  });

  it('renames and deletes a group from its menu', () => {
    const props = renderSwitcher({
      projects: [{ ...baseProject, groupId: 10 }],
      groups: [workGroup],
    });

    fireEvent.click(
      screen.getByRole('button', { name: 'Group actions for Work' }),
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename group' }));
    const input = screen.getByLabelText('Rename group Work');
    fireEvent.change(input, { target: { value: 'Day job' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(props.onRenameGroup).toHaveBeenCalledWith(10, 'Day job');

    fireEvent.click(
      screen.getByRole('button', { name: 'Group actions for Work' }),
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete group' }));
    expect(props.onDeleteGroup).toHaveBeenCalledWith(10);
  });

  it('reveals and removes from the project menu', () => {
    const props = renderSwitcher();

    fireEvent.click(
      screen.getByRole('button', { name: 'Project actions for Alpha' }),
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reveal in Explorer' }));
    expect(props.onReveal).toHaveBeenCalledWith(1);

    fireEvent.click(
      screen.getByRole('button', { name: 'Project actions for Alpha' }),
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove from list' }));
    expect(props.onRemove).toHaveBeenCalledWith(1);
  });

  it('reorders with the keyboard from the reorder handle', () => {
    const props = renderSwitcher();

    fireEvent.keyDown(
      screen.getByRole('button', { name: 'Reorder Beta' }),
      { key: 'ArrowUp' },
    );

    expect(props.onArrange).toHaveBeenCalledWith([
      { id: 2, groupId: null },
      { id: 1, groupId: null },
    ]);
  });

  it('reorders projects by mouse drag', () => {
    const props = renderSwitcher();
    const betaRow = screen.getByText('Beta').closest('li');
    expect(betaRow).not.toBeNull();

    const original = document.elementFromPoint;
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => betaRow,
    });
    try {
      fireEvent.mouseDown(
        screen.getByRole('button', { name: 'Reorder Alpha' }),
        { button: 0 },
      );
      // The row rect is all zeros in jsdom, so a positive clientY is "after".
      fireEvent.mouseMove(window, { clientX: 10, clientY: 10 });
      fireEvent.mouseUp(window);
    } finally {
      Object.defineProperty(document, 'elementFromPoint', {
        configurable: true,
        value: original,
      });
    }

    expect(props.onArrange).toHaveBeenCalledWith([
      { id: 2, groupId: null },
      { id: 1, groupId: null },
    ]);
  });
});
