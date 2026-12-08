// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getProgressPercent, useScan } from './useScan';
import type { ScanHandlers, ScanTransport } from '../bridge/scanClient';
import type { FindingView } from '../results/findingView';

const fakeFinding: FindingView = {
  id: 'f1',
  category: 'vulnerability',
  severity: 'high',
  riskTier: 'high',
  sourceLabel: 'semgrep',
  rule: 'xrea.dangerous-eval',
  title: 'eval() executes arbitrary code',
  explanation: 'eval() executes arbitrary code',
  file: 'src/b.ts',
  line: 3,
  column: 2,
};

function fakeTransport(): ScanTransport & { handlers: ScanHandlers | null } {
  const transport: ScanTransport & { handlers: ScanHandlers | null } = {
    dataSource: 'bridge',
    handlers: null,
    async start(_root, handlers) {
      transport.handlers = handlers;
      handlers.onProgress({
        type: 'files-enumerated',
        files: ['src/a.ts', 'src/b.ts', 'src/c.ts'],
      });
      handlers.onProgress({ type: 'analyzers-started' });
    },
    async cancel() {
      // no-op in the fake
    },
  };
  return transport;
}

describe('getProgressPercent', () => {
  it('reports 0 before, 50 at halfway, 100 at completion (clamped)', () => {
    expect(getProgressPercent(0, 10)).toBe(0);
    expect(getProgressPercent(5, 10)).toBe(50);
    expect(getProgressPercent(10, 10)).toBe(100);
    expect(getProgressPercent(12, 10)).toBe(100);
    expect(getProgressPercent(0, 0)).toBe(0);
  });
});

describe('useScan', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('paces revealed files, then flushes and completes on result', () => {
    const transport = fakeTransport();
    const { result } = renderHook(() => useScan(transport));

    act(() => {
      result.current.start(null);
    });
    expect(result.current.status).toBe('running');
    expect(result.current.phase).toBe('analyzers');
    expect(result.current.totalFiles).toBe(3);
    // Nothing revealed yet: pacing has not ticked.
    expect(result.current.revealedFiles).toEqual([]);

    act(() => {
      vi.advanceTimersByTime(180);
    });
    expect(result.current.revealedFiles.length).toBe(1);

    act(() => {
      transport.handlers?.onResult(null, [fakeFinding]);
    });

    expect(result.current.status).toBe('done');
    expect(result.current.revealedFiles).toEqual([
      'src/a.ts',
      'src/b.ts',
      'src/c.ts',
    ]);
    expect(result.current.foundFindings).toEqual([fakeFinding]);
    expect(result.current.counters.vulnerabilities).toBe(1);
    expect(result.current.progressPercent).toBe(100);
  });

  it('moves to error state when the transport reports an error', () => {
    const transport = fakeTransport();
    const { result } = renderHook(() => useScan(transport));

    act(() => {
      result.current.start(null);
    });
    act(() => {
      transport.handlers?.onError('bridge missing');
    });

    expect(result.current.status).toBe('error');
    expect(result.current.errorMessage).toBe('bridge missing');
    expect(result.current.phase).toBeNull();
  });

  it('cancel returns to idle and clears the run', () => {
    const transport = fakeTransport();
    const { result } = renderHook(() => useScan(transport));

    act(() => {
      result.current.start(null);
    });
    act(() => {
      vi.advanceTimersByTime(180);
    });
    expect(result.current.revealedFiles.length).toBe(1);

    act(() => {
      result.current.cancel();
    });

    expect(result.current.status).toBe('idle');
    expect(result.current.revealedFiles).toEqual([]);
    expect(result.current.totalFiles).toBe(0);
  });
});
