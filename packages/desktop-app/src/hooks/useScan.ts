import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createScanTransport } from '../bridge/scanClient';
import type { ScanHandlers, ScanTransport } from '../bridge/scanClient';
import { countFindingViews } from '../results/findingView';
import type { FindingView } from '../results/findingView';
import type { ScanReport } from '../analysis/reportModel';

export type ScanStatus = 'idle' | 'running' | 'done' | 'error';
export type ScanPhase = 'files' | 'analyzers' | null;

export interface ScanCounters {
  filesScanned: number;
  secrets: number;
  vulnerabilities: number;
  logicFlags: number;
}

export interface UseScan {
  status: ScanStatus;
  phase: ScanPhase;
  errorMessage: string | null;
  dataSource: 'bridge' | 'mock';
  totalFiles: number;
  revealedFiles: string[];
  currentFile: string | null;
  /** All findings from the completed scan. */
  findings: FindingView[];
  /** Findings whose file has been revealed (all of them once done). */
  foundFindings: FindingView[];
  counters: ScanCounters;
  progressPercent: number;
  report: ScanReport | null;
  finishedAt: Date | null;
  durationMs: number | null;
  start: (root?: string | null) => void;
  cancel: () => void;
}

const MAX_PACING_DELAY_MS = 170;
const TARGET_DRAIN_MS = 6000;

export function getProgressPercent(revealedCount: number, totalFiles: number): number {
  if (totalFiles <= 0) return 0;
  const percent = Math.round((revealedCount / totalFiles) * 100);
  return Math.max(0, Math.min(100, percent));
}

function pacingDelay(totalFiles: number): number {
  if (totalFiles <= 0) return MAX_PACING_DELAY_MS;
  return Math.min(
    MAX_PACING_DELAY_MS,
    Math.max(2, Math.round(TARGET_DRAIN_MS / totalFiles)),
  );
}

/**
 * Runs a scan through the selected transport (real bridge sidecar in the
 * desktop app, mock replay in browser preview) and paces the file ledger:
 * enumeration arrives instantly, the display reveals files at a rate that
 * drains the queue in about six seconds, and flushes on completion.
 */
export function useScan(transportOverride?: ScanTransport): UseScan {
  const [transport] = useState<ScanTransport>(
    () => transportOverride ?? createScanTransport(),
  );
  const [status, setStatus] = useState<ScanStatus>('idle');
  const [phase, setPhase] = useState<ScanPhase>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [totalFiles, setTotalFiles] = useState(0);
  const [revealedFiles, setRevealedFiles] = useState<string[]>([]);
  const [findings, setFindings] = useState<FindingView[]>([]);
  const [report, setReport] = useState<ScanReport | null>(null);
  const [finishedAt, setFinishedAt] = useState<Date | null>(null);
  const [durationMs, setDurationMs] = useState<number | null>(null);

  const queueRef = useRef<string[]>([]);
  const runSeqRef = useRef(0);
  const startedAtRef = useRef<number | null>(null);
  const statusRef = useRef<ScanStatus>('idle');
  statusRef.current = status;

  const delay = pacingDelay(totalFiles);

  useEffect(() => {
    if (status !== 'running') return;
    const timer = setInterval(() => {
      // Reveal a batch sized to drain the queue in about TARGET_DRAIN_MS;
      // one file per tick for small projects.
      const batchSize =
        totalFiles > 0
          ? Math.max(1, Math.ceil((totalFiles * delay) / TARGET_DRAIN_MS))
          : 1;
      const batch = queueRef.current.splice(0, batchSize);
      if (batch.length > 0) {
        setRevealedFiles((previous) => [...previous, ...batch]);
      }
    }, delay);
    return () => clearInterval(timer);
  }, [status, delay, totalFiles]);

  const resetRunState = useCallback(() => {
    queueRef.current = [];
    setPhase(null);
    setErrorMessage(null);
    setTotalFiles(0);
    setRevealedFiles([]);
    setFindings([]);
    setReport(null);
    setFinishedAt(null);
    setDurationMs(null);
  }, []);

  const start = useCallback(
    (root: string | null = null) => {
      const runId = ++runSeqRef.current;
      const isCurrent = () => runId === runSeqRef.current;
      resetRunState();
      startedAtRef.current = Date.now();
      setStatus('running');
      setPhase('files');

      const handlers: ScanHandlers = {
        onProgress: (event) => {
          if (!isCurrent()) return;
          if (event.type === 'files-enumerated') {
            setTotalFiles(event.files.length);
            queueRef.current.push(...event.files);
          } else if (event.type === 'analyzers-started') {
            setPhase('analyzers');
          }
        },
        onResult: (resultReport, resultFindings) => {
          if (!isCurrent()) return;
          // Capture and clear before the state update so the updater
          // stays pure (React may replay it, and a replay must not lose
          // the queued files by re-reading an already-cleared queue).
          const queuedFiles = [...queueRef.current];
          queueRef.current = [];
          setRevealedFiles((previous) => [...previous, ...queuedFiles]);
          setFindings(resultFindings);
          setReport(resultReport);
          setFinishedAt(new Date());
          setDurationMs(
            startedAtRef.current === null
              ? null
              : Date.now() - startedAtRef.current,
          );
          setPhase(null);
          setStatus('done');
        },
        onError: (message) => {
          if (!isCurrent()) return;
          queueRef.current = [];
          setErrorMessage(message);
          setPhase(null);
          setStatus('error');
        },
      };

      void transport.start(root, handlers).catch(() => {
        if (isCurrent() && statusRef.current === 'running') {
          setErrorMessage('The scan could not be started.');
          setPhase(null);
          setStatus('error');
        }
      });
    },
    [resetRunState, transport],
  );

  const cancel = useCallback(() => {
    // Invalidate the cancelled run first so any late callbacks from it
    // are ignored instead of recording results under new state.
    runSeqRef.current += 1;
    void transport.cancel();
    resetRunState();
    setStatus('idle');
  }, [resetRunState, transport]);

  const revealedSet = useMemo(() => new Set(revealedFiles), [revealedFiles]);
  const foundFindings = useMemo(
    () => findings.filter((finding) => revealedSet.has(finding.file)),
    [findings, revealedSet],
  );
  const foundCounts = countFindingViews(foundFindings);

  return {
    status,
    phase,
    errorMessage,
    dataSource: transport.dataSource,
    totalFiles,
    revealedFiles,
    currentFile: status === 'running' ? (queueRef.current[0] ?? null) : null,
    findings,
    foundFindings,
    counters: {
      filesScanned: revealedFiles.length,
      secrets: foundCounts.secrets,
      vulnerabilities: foundCounts.vulnerabilities,
      logicFlags: foundCounts.logicFlags,
    },
    progressPercent: getProgressPercent(revealedFiles.length, totalFiles),
    report,
    finishedAt,
    durationMs,
    start,
    cancel,
  };
}
