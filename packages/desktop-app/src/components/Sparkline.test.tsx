// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Sparkline } from './Sparkline';

describe('Sparkline', () => {
  it('draws nothing for an empty history but keeps an honest label', () => {
    const { container } = render(<Sparkline values={[]} />);
    expect(container.querySelector('polyline')).toBeNull();
    expect(container.querySelector('circle')).toBeNull();
    expect(screen.getByRole('img').getAttribute('aria-label')).toContain(
      'no scans yet',
    );
  });

  it('draws one point per score in order, high risk at the top', () => {
    const { container } = render(<Sparkline values={[100, 0]} />);
    expect(container.querySelector('polyline')?.getAttribute('points')).toBe(
      '3,3 165,41',
    );
  });

  it('draws a single dot for one score', () => {
    const { container } = render(<Sparkline values={[50]} />);
    expect(container.querySelector('polyline')).toBeNull();
    expect(container.querySelector('circle')?.getAttribute('cy')).toBe('22');
  });

  it('clamps out-of-range scores to the chart', () => {
    const { container } = render(<Sparkline values={[-20, 150]} />);
    expect(container.querySelector('polyline')?.getAttribute('points')).toBe(
      '3,41 165,3',
    );
  });
});
