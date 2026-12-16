// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AddProjectDialog } from './AddProjectDialog';

describe('AddProjectDialog', () => {
  it('renders the two add options when open', () => {
    render(
      <AddProjectDialog
        open
        canBrowse
        onClose={vi.fn()}
        onBrowse={vi.fn()}
      />,
    );
    expect(screen.getByText('Drop a project folder')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Browse folders' })).toBeTruthy();
  });

  it('renders nothing when closed', () => {
    const { container } = render(
      <AddProjectDialog
        open={false}
        canBrowse
        onClose={vi.fn()}
        onBrowse={vi.fn()}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('calls onBrowse from the browse button', () => {
    const onBrowse = vi.fn();
    render(
      <AddProjectDialog open canBrowse onClose={vi.fn()} onBrowse={onBrowse} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Browse folders' }));
    expect(onBrowse).toHaveBeenCalledTimes(1);
  });

  it('disables browse and explains why outside the desktop app', () => {
    render(
      <AddProjectDialog
        open
        canBrowse={false}
        onClose={vi.fn()}
        onBrowse={vi.fn()}
      />,
    );
    const browse = screen.getByRole('button', {
      name: 'Browse folders',
    }) as HTMLButtonElement;
    expect(browse.disabled).toBe(true);
    expect(
      screen.getByText(/folder picker is only available in the xREA desktop app/),
    ).toBeTruthy();
  });

  it('closes via the close button and backdrop click, not card clicks', () => {
    const onClose = vi.fn();
    const { container } = render(
      <AddProjectDialog open canBrowse onClose={onClose} onBrowse={vi.fn()} />,
    );
    // Clicking the card itself must not dismiss it.
    fireEvent.click(screen.getByRole('dialog'));
    expect(onClose).not.toHaveBeenCalled();
    // The backdrop (outer wrapper) and the close button both dismiss.
    fireEvent.click(container.firstChild as Element);
    fireEvent.click(screen.getByRole('button', { name: 'Close add project dialog' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
