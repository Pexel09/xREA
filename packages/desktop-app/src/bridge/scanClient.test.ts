import { describe, expect, it, vi } from 'vitest';
import {
  bridgeMessageSchema,
  createMockTransport,
  createTauriTransport,
} from './scanClient';
import type { ScanHandlers } from './scanClient';

function fakeHandlers(): ScanHandlers & {
  progress: unknown[];
  results: unknown[];
  errors: string[];
} {
  const progress: unknown[] = [];
  const results: unknown[] = [];
  const errors: string[] = [];
  return {
    progress,
    results,
    errors,
    onProgress: (event) => progress.push(event),
    onResult: (report, findings) => results.push({ report, findings }),
    onError: (message) => errors.push(message),
  };
}

const minimalReport = {
  schemaVersion: 1,
  root: 'C:\\project',
  startedAt: '2026-12-08T09:00:00.000Z',
  durationMs: 1200,
  filesEnumerated: 1,
  items: [
    {
      id: 'abc123',
      kind: 'secret',
      severity: 'critical',
      tool: 'gitleaks',
      rule: 'generic-api-key',
      title: 'Generic API Key',
      file: 'src/config.ts',
      line: 6,
      column: 4,
    },
  ],
  tools: [
    {
      tool: 'gitleaks',
      status: 'ok',
      version: '8.30.1',
      itemCount: 1,
      durationMs: 10,
      message: null,
    },
    {
      tool: 'semgrep',
      status: 'ok',
      version: '1.188.0',
      itemCount: 0,
      durationMs: 20,
      message: null,
    },
  ],
  summary: {
    totalItems: 1,
    byKind: { secret: 1, vulnerability: 0 },
    bySeverity: { critical: 1, high: 0, medium: 0, low: 0, info: 0 },
    filesScanned: 1,
  },
};

describe('bridgeMessageSchema', () => {
  it('accepts well-formed bridge messages', () => {
    expect(
      bridgeMessageSchema.safeParse({
        type: 'progress',
        event: { type: 'analyzers-started' },
      }).success,
    ).toBe(true);
    expect(
      bridgeMessageSchema.safeParse({ type: 'result', report: minimalReport })
        .success,
    ).toBe(true);
  });

  it('rejects junk payloads at the boundary', () => {
    expect(bridgeMessageSchema.safeParse({ type: 'result' }).success).toBe(false);
    expect(bridgeMessageSchema.safeParse('nonsense').success).toBe(false);
    expect(bridgeMessageSchema.safeParse(null).success).toBe(false);
  });
});

describe('createMockTransport', () => {
  it('replays the sample project through the bridge protocol', async () => {
    const transport = createMockTransport();
    const handlers = fakeHandlers();

    await transport.start(null, handlers);

    expect(transport.dataSource).toBe('mock');
    expect(handlers.progress[0]).toMatchObject({ type: 'files-enumerated' });
    expect(handlers.results).toHaveLength(1);
    expect(handlers.errors).toEqual([]);
  });
});

describe('createTauriTransport', () => {
  it('invokes start_scan and routes parsed bridge messages', async () => {
    const captured: { handler: ((payload: unknown) => void) | null } = {
      handler: null,
    };
    const invokeFn = vi.fn().mockResolvedValue(undefined);
    const listenFn = vi.fn().mockImplementation(async (_event, handler) => {
      captured.handler = handler;
      return () => undefined;
    });

    const transport = createTauriTransport({ invokeFn, listenFn });
    const handlers = fakeHandlers();

    await transport.start('C:\\some\\project', handlers);

    expect(invokeFn).toHaveBeenCalledWith('start_scan', { root: 'C:\\some\\project' });

    captured.handler?.({
      type: 'progress',
      event: { type: 'analyzers-started' },
    });
    captured.handler?.({ type: 'result', report: minimalReport });

    expect(handlers.progress).toEqual([{ type: 'analyzers-started' }]);
    expect(handlers.results).toHaveLength(1);
    const result = handlers.results[0] as {
      findings: Array<{ category: string; file: string }>;
    };
    expect(result.findings).toEqual([
      expect.objectContaining({ category: 'secret', file: 'src/config.ts' }),
    ]);
  });

  it('rejects events tagged with a previous scan native ID', async () => {
    const captured: { handler: ((payload: unknown) => void) | null } = {
      handler: null,
    };
    const transport = createTauriTransport({
      invokeFn: vi.fn().mockResolvedValue(2),
      listenFn: vi.fn().mockImplementation(async (_event, handler) => {
        captured.handler = handler;
        return () => undefined;
      }),
    });
    const handlers = fakeHandlers();

    await transport.start(null, handlers);

    captured.handler?.({ type: 'result', scanId: 1, report: minimalReport });
    expect(handlers.results).toEqual([]);

    captured.handler?.({ type: 'result', scanId: 2, report: minimalReport });
    expect(handlers.results).toHaveLength(1);
  });

  it('surfaces unreadable payloads and start failures as errors', async () => {
    const captured: { handler: ((payload: unknown) => void) | null } = {
      handler: null,
    };
    const transport = createTauriTransport({
      invokeFn: vi.fn().mockResolvedValue(undefined),
      listenFn: vi.fn().mockImplementation(async (_event, handler) => {
        captured.handler = handler;
        return () => undefined;
      }),
    });
    const handlers = fakeHandlers();
    await transport.start(null, handlers);

    captured.handler?.({ totally: 'unexpected' });
    expect(handlers.errors).toEqual([
      'The scan bridge sent an unreadable message.',
    ]);

    const failing = createTauriTransport({
      invokeFn: vi.fn().mockRejectedValue('bridge missing'),
      listenFn: vi.fn().mockResolvedValue(() => undefined),
    });
    const failingHandlers = fakeHandlers();
    await failing.start(null, failingHandlers);
    expect(failingHandlers.errors).toEqual(['bridge missing']);
  });
});
