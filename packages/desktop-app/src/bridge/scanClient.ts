import { invoke as tauriInvoke } from '@tauri-apps/api/core';
import { listen as tauriListen } from '@tauri-apps/api/event';
import { z } from 'zod';
import { scanReportSchema } from '../analysis/reportModel';
import type { ScanReport } from '../analysis/reportModel';
import { mockToFindingView, toFindingView } from '../results/findingView';
import type { FindingView } from '../results/findingView';
import { MOCK_FILES, MOCK_FINDINGS } from '../mock/mockData';
import { hasTauriInternals } from './appVersion';

/**
 * Scan transport between the UI and the analyzer engine.
 *
 * Desktop: the Rust shell spawns the compiled bridge sidecar and forwards
 * its NDJSON lines as `scan-event` Tauri events; every payload is parsed
 * with Zod here before it can touch UI state.
 *
 * Browser preview (no Tauri): a mock transport replays the Phase 3 sample
 * project through the same protocol, so the screens stay reviewable at
 * http://localhost:1420. Nothing is silently mistaken for a real scan:
 * `dataSource` says which ran.
 */

export const scanProgressEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('files-enumerated'), files: z.array(z.string()) }),
  z.object({ type: z.literal('analyzers-started') }),
]);
export type ScanProgressEvent = z.infer<typeof scanProgressEventSchema>;

const scanIdFields = {
  scanId: z.number().optional(),
  scan_id: z.number().optional(),
};

export const bridgeMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('progress'), event: scanProgressEventSchema, ...scanIdFields }),
  z.object({ type: z.literal('result'), report: scanReportSchema, ...scanIdFields }),
  z.object({ type: z.literal('error'), code: z.string(), message: z.string(), ...scanIdFields }),
]);
export type BridgeMessage = z.infer<typeof bridgeMessageSchema>;

export interface ScanHandlers {
  onProgress: (event: ScanProgressEvent, scanId?: number) => void;
  onResult: (report: ScanReport | null, findings: FindingView[], scanId?: number) => void;
  onError: (message: string, scanId?: number) => void;
}

function payloadScanId(payload: unknown): number | undefined {
  if (payload === null || typeof payload !== 'object') return undefined;
  const record = payload as Record<string, unknown>;
  const value =
    typeof record.scanId === 'number'
      ? record.scanId
      : typeof record.scan_id === 'number'
        ? record.scan_id
        : typeof record.scanId === 'string' && record.scanId.trim() !== ''
          ? Number(record.scanId)
          : typeof record.scan_id === 'string' && record.scan_id.trim() !== ''
            ? Number(record.scan_id)
            : undefined;
  return value !== undefined && Number.isFinite(value) ? value : undefined;
}

function startedScanId(result: unknown, fallback: number): number {
  if (typeof result === 'number' && Number.isFinite(result)) return result;
  if (typeof result === 'string' && result.trim() !== '') {
    const parsed = Number(result);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

export interface ScanTransport {
  dataSource: 'bridge' | 'mock';
  start: (root: string | null, handlers: ScanHandlers) => Promise<void>;
  cancel: () => Promise<void>;
}

type InvokeFn = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
type ListenFn = (
  event: string,
  handler: (payload: unknown) => void,
) => Promise<() => void>;

export interface TauriTransportDeps {
  invokeFn?: InvokeFn;
  listenFn?: ListenFn;
}

function errorMessage(error: unknown): string {
  if (typeof error === 'string' && error.length > 0) return error;
  if (error instanceof Error && error.message.length > 0) return error.message;
  return 'The scan could not be started.';
}

export function createMockTransport(): ScanTransport {
  let cancelled = false;

  return {
    dataSource: 'mock',
    async start(_root, handlers) {
      cancelled = false;
      handlers.onProgress({ type: 'files-enumerated', files: [...MOCK_FILES] });
      if (cancelled) return;
      handlers.onProgress({ type: 'analyzers-started' });
      if (cancelled) return;
      handlers.onResult(null, MOCK_FINDINGS.map(mockToFindingView));
    },
    async cancel() {
      cancelled = true;
    },
  };
}

export function createTauriTransport(deps: TauriTransportDeps = {}): ScanTransport {
  const invokeFn: InvokeFn =
    deps.invokeFn ?? ((cmd, args) => tauriInvoke(cmd, args));
  const listenFn: ListenFn =
    deps.listenFn ??
    ((event, handler) =>
      tauriListen(event, (tauriEvent) => handler(tauriEvent.payload)));

  let cancelled = false;
  let unlisten: (() => void) | null = null;
  // Identifies the current run. Bumped by every start and cancel so a
  // listen promise resolving late can tell it is no longer current.
  let runSeq = 0;
  // Fallback expectation for transports whose start_scan returns no ID;
  // the shell allocates every real scan ID from its own counter and the
  // returned value is authoritative when present.
  let nextScanId = 0;

  return {
    dataSource: 'bridge',
    async start(root, handlers) {
      const runId = ++runSeq;
      const fallbackScanId = ++nextScanId;
      cancelled = false;
      unlisten?.();
      unlisten = null;

      let expectedScanId: number | null = null;
      let scanIdKnown = false;
      const buffered: unknown[] = [];

      const dispatch = (payload: unknown) => {
        const parsed = bridgeMessageSchema.safeParse(payload);
        if (!parsed.success) {
          handlers.onError('The scan bridge sent an unreadable message.');
          return;
        }
        const message = parsed.data;
        const scanId = message.scanId ?? message.scan_id;
        if (message.type === 'progress') {
          handlers.onProgress(message.event, scanId);
        } else if (message.type === 'result') {
          handlers.onResult(
            message.report,
            message.report.items.map(toFindingView),
            scanId,
          );
        } else {
          handlers.onError(message.message, scanId);
        }
      };

      try {
        const stopListening = await listenFn('scan-event', (payload) => {
          if (cancelled || runId !== runSeq) return;
          const incomingScanId = payloadScanId(payload);
          if (!scanIdKnown && incomingScanId !== undefined) {
            // start_scan has not returned the authoritative ID yet; hold
            // the event instead of guessing which scan it belongs to.
            buffered.push(payload);
            return;
          }
          if (
            scanIdKnown &&
            expectedScanId !== null &&
            incomingScanId !== undefined &&
            incomingScanId !== expectedScanId
          ) {
            // A cancelled scan's late event delivered to this listener.
            return;
          }
          dispatch(payload);
        });

        if (runId !== runSeq) {
          // Cancelled (and possibly superseded) while listen was pending:
          // drop this listener and never start the scan.
          stopListening();
          return;
        }
        unlisten = stopListening;

        const started = await invokeFn('start_scan', { root });
        if (cancelled || runId !== runSeq) return;

        expectedScanId = startedScanId(started, fallbackScanId);
        scanIdKnown = true;
        const pending = buffered.splice(0, buffered.length);
        for (const payload of pending) {
          const incomingScanId = payloadScanId(payload);
          if (incomingScanId === undefined || incomingScanId === expectedScanId) {
            dispatch(payload);
          }
        }
      } catch (error) {
        if (!cancelled && runId === runSeq) {
          handlers.onError(errorMessage(error));
        }
      }
    },
    async cancel() {
      cancelled = true;
      runSeq += 1;
      // Capture and clear synchronously, before any await, so a newer
      // scan's listener can never be torn down by this cancel.
      const stopListening = unlisten;
      unlisten = null;
      stopListening?.();
      try {
        await invokeFn('cancel_scan');
      } catch {
        // The bridge is gone either way; nothing to surface.
      }
    },
  };
}

export function createScanTransport(): ScanTransport {
  const inTauri =
    typeof window !== 'undefined' && hasTauriInternals(window);
  return inTauri ? createTauriTransport() : createMockTransport();
}
