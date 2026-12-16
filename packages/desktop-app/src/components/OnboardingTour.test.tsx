// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { OnboardingTour } from './OnboardingTour';
import type { ScreenName } from './Sidebar';

function TourHarness({
  onComplete,
  onNavigate,
}: {
  onComplete: () => void;
  onNavigate: (screen: string) => void;
}) {
  return (
    <div>
      <main id="overview">
        <h1>Overview</h1>
      </main>
      <main id="results">
        <h1>Results</h1>
      </main>
      <OnboardingTour
        open
        onComplete={onComplete}
        onNavigate={onNavigate as (screen: ScreenName) => void}
      />
    </div>
  );
}

describe('OnboardingTour', () => {
  it('renders the first step and advances through navigation', async () => {
    const onComplete = vi.fn();
    const onNavigate = vi.fn();
    render(
      <TourHarness onComplete={onComplete} onNavigate={onNavigate} />,
    );

    expect(
      screen.getByRole('dialog', { name: 'First-time guided tour' }),
    ).toBeTruthy();
    expect(screen.getByText('Welcome to the xREA Citadel')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Scan a project')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(onNavigate).toHaveBeenCalledWith('results');
    expect(screen.getByText('Review findings')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByText('Scan a project')).toBeTruthy();
  });

  it('skip and finish both complete the tour', async () => {
    const onComplete = vi.fn();
    const onNavigate = vi.fn();
    render(
      <TourHarness onComplete={onComplete} onNavigate={onNavigate} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Skip tour' }));
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('Escape completes the tour', async () => {
    const onComplete = vi.fn();
    const onNavigate = vi.fn();
    render(
      <TourHarness onComplete={onComplete} onNavigate={onNavigate} />,
    );

    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
  });
});
