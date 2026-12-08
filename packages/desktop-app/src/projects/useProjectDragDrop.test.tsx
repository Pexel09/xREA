// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useProjectDragDrop } from './useProjectDragDrop';
import type { DragDropPayload, DragDropSubscribe } from './useProjectDragDrop';

function fakeSubscribe() {
  let handler: ((payload: DragDropPayload) => void) | null = null;
  const subscribe: DragDropSubscribe = async (next) => {
    handler = next;
    return () => {
      handler = null;
    };
  };
  return {
    subscribe,
    emit: (payload: DragDropPayload) => handler?.(payload),
    isSubscribed: () => handler !== null,
  };
}

describe('useProjectDragDrop', () => {
  it('shows the overlay while dragging and hands dropped paths over', async () => {
    const fake = fakeSubscribe();
    const onDropPaths = vi.fn();
    const { result } = renderHook(() =>
      useProjectDragDrop({
        enabled: true,
        onDropPaths,
        subscribe: fake.subscribe,
      }),
    );
    await waitFor(() => expect(fake.isSubscribed()).toBe(true));

    act(() => fake.emit({ type: 'enter', paths: ['C:\\Work\\App'] }));
    expect(result.current).toBe(true);

    act(() => fake.emit({ type: 'drop', paths: ['C:\\Work\\App'] }));
    expect(result.current).toBe(false);
    expect(onDropPaths).toHaveBeenCalledWith(['C:\\Work\\App']);
  });

  it('hides the overlay when the drag leaves without a drop', async () => {
    const fake = fakeSubscribe();
    const { result } = renderHook(() =>
      useProjectDragDrop({
        enabled: true,
        onDropPaths: vi.fn(),
        subscribe: fake.subscribe,
      }),
    );
    await waitFor(() => expect(fake.isSubscribed()).toBe(true));

    act(() => fake.emit({ type: 'enter' }));
    expect(result.current).toBe(true);
    act(() => fake.emit({ type: 'leave' }));
    expect(result.current).toBe(false);
  });

  it('does not subscribe when disabled', () => {
    const fake = fakeSubscribe();
    renderHook(() =>
      useProjectDragDrop({
        enabled: false,
        onDropPaths: vi.fn(),
        subscribe: fake.subscribe,
      }),
    );
    expect(fake.isSubscribed()).toBe(false);
  });
});
