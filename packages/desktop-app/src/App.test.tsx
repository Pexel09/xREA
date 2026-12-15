// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from './App';

describe('App', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.location.hash = '';
  });

  it('runs a preview scan and surfaces the clone-risk hero', async () => {
    render(<App />);

    // The browser-preview registry seeds one project for the sidebar.
    await waitFor(() =>
      expect(screen.getAllByText('sample-web-app').length).toBeGreaterThan(0),
    );

    // Sidebar "Scan project" is the first matching button; it navigates.
    fireEvent.click(
      screen.getAllByRole('button', { name: 'Scan project' })[0]!,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Start scan' }));

    expect(
      await screen.findByRole('button', { name: 'View results' }, { timeout: 4000 }),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Overview' }));
    expect(await screen.findByText('Clone risk')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('No score yet')).toBeNull());
  });
});
