import { useEffect, useRef } from 'react';
import { Icon } from '../components/Icon';
import { PrimaryButton } from '../components/PrimaryButton';
import { ProgressRing } from '../components/ProgressRing';
import { categoryTone, countFindingViews } from '../results/findingView';
import type { FindingView } from '../results/findingView';
import { getProgressPercent } from '../hooks/useScan';

export type ScanScreenStatus = 'idle' | 'running' | 'done' | 'error';
export type ScanScreenPhase = 'files' | 'analyzers' | null;

export interface ScanScreenProps {
  status: ScanScreenStatus;
  phase: ScanScreenPhase;
  errorMessage: string | null;
  revealedFiles: string[];
  totalFiles: number;
  currentFile: string | null;
  findings: FindingView[];
  projectName: string;
  onStart: () => void;
  onCancel: () => void;
  onViewResults: () => void;
  onChooseProject?: () => void;
}

const TONE_DOT_STYLES: Record<string, string> = {
  critical: 'bg-negative',
  warning: 'bg-warning',
  notice: 'bg-notice',
};

/**
 * Live scan: "What is it finding as it goes?" — a thin progress ring, live
 * counters, and the file ledger filling in one row at a time. Findings mark
 * their files in the ledger when the analyzer result lands.
 */
export function ScanScreen({
  status,
  phase,
  errorMessage,
  revealedFiles,
  totalFiles,
  currentFile,
  findings,
  projectName,
  onStart,
  onCancel,
  onViewResults,
  onChooseProject,
}: ScanScreenProps) {
  const percent = getProgressPercent(revealedFiles.length, totalFiles);
  const listRef = useRef<HTMLUListElement | null>(null);

  useEffect(() => {
    const list = listRef.current;
    if (list) {
      list.scrollTop = list.scrollHeight;
    }
  }, [revealedFiles.length]);

  const revealedSet = new Set(revealedFiles);
  const foundFindings = findings.filter((finding) => revealedSet.has(finding.file));
  const counters = countFindingViews(foundFindings);

  const findingsByFile = new Map<string, FindingView[]>();
  for (const finding of foundFindings) {
    const existing = findingsByFile.get(finding.file) ?? [];
    existing.push(finding);
    findingsByFile.set(finding.file, existing);
  }

  const statusLine =
    status === 'idle'
      ? `Ready to scan ${projectName}.`
      : status === 'error'
        ? 'The last scan failed.'
        : status === 'running'
          ? phase === 'analyzers'
            ? `Running gitleaks and semgrep on ${projectName}.`
            : `Scanning ${projectName}, file by file.`
          : `${foundFindings.length} ${foundFindings.length === 1 ? 'finding' : 'findings'}: ${counters.secrets} secrets, ${counters.vulnerabilities} vulnerabilities, ${counters.logicFlags} logic flags.`;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl leading-7 font-semibold">Scan</h1>
        <p className="mt-1 text-sm text-muted">
          Secrets and vulnerable patterns in {projectName}, file by file.
        </p>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[340px_1fr]">
        <section
          aria-labelledby="scan-progress-heading"
          className="rounded-[20px] bg-panel p-6"
        >
          <h2 id="scan-progress-heading" className="sr-only">
            Scan progress
          </h2>
          <div className="flex flex-col items-center text-center">
            <ProgressRing percent={percent} label="Scan progress">
              <span className="text-3xl font-normal tabular-nums">{percent}%</span>
              <span className="mt-1 text-xs text-faint tabular-nums">
                {revealedFiles.length} of {totalFiles} files
              </span>
            </ProgressRing>

            <p aria-live="polite" className="mt-4 max-w-xs text-sm text-muted">
              {statusLine}
            </p>
            <p className="mt-1.5 min-h-5 font-mono text-xs break-all text-faint">
              {status === 'running' && currentFile !== null ? currentFile : '—'}
            </p>

            {status === 'error' && (
              <div
                role="alert"
                className="row-in mt-4 w-full rounded-lg bg-negativedim px-4 py-3 text-left"
              >
                <p className="text-sm text-muted">{errorMessage ?? 'The scan failed.'}</p>
                <p className="mt-2">
                  <PrimaryButton onClick={onStart}>Retry scan</PrimaryButton>
                </p>
              </div>
            )}

            <dl className="mt-5 grid w-full grid-cols-3 border-t border-line/60 pt-4">
              <div className="flex flex-col-reverse">
                <dt className="mt-0.5 text-[11px] text-faint">Files scanned</dt>
                <dd className="text-xl tabular-nums">{revealedFiles.length}</dd>
              </div>
              <div className="flex flex-col-reverse">
                <dt className="mt-0.5 text-[11px] text-faint">Leaks found</dt>
                <dd
                  className={`text-xl tabular-nums ${counters.secrets > 0 ? 'text-negative' : ''}`}
                >
                  {counters.secrets}
                </dd>
              </div>
              <div className="flex flex-col-reverse">
                <dt className="mt-0.5 text-[11px] text-faint">Vulnerabilities</dt>
                <dd
                  className={`text-xl tabular-nums ${counters.vulnerabilities > 0 ? 'text-warning' : ''}`}
                >
                  {counters.vulnerabilities}
                </dd>
              </div>
            </dl>

            {status !== 'error' && (
              <div className="mt-6 flex flex-col items-center gap-3">
                {status === 'idle' && (
                  <>
                    <PrimaryButton onClick={onStart}>
                      <Icon name="play" size={16} />
                      Start scan
                    </PrimaryButton>
                    {onChooseProject !== undefined && (
                      <button
                        type="button"
                        onClick={onChooseProject}
                        className="text-sm text-muted transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-white"
                      >
                        Choose a different project
                      </button>
                    )}
                  </>
                )}
                {status === 'running' && (
                  <button
                    type="button"
                    onClick={onCancel}
                    className="inline-flex h-9 items-center gap-2 rounded-full border border-line px-4 text-sm text-muted transition-colors hover:border-faint hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                  >
                    <Icon name="x" size={14} />
                    Cancel scan
                  </button>
                )}
                {status === 'done' && (
                  <PrimaryButton onClick={onViewResults}>
                    View results
                  </PrimaryButton>
                )}
              </div>
            )}
          </div>
        </section>

        <section
          aria-labelledby="scan-files-heading"
          className="rounded-[20px] bg-panel p-5"
        >
          <div className="flex items-baseline justify-between gap-4">
            <h2 id="scan-files-heading" className="text-base font-medium">
              Files
            </h2>
            <p className="text-xs text-faint tabular-nums">
              {revealedFiles.length} of {totalFiles}
            </p>
          </div>

          {revealedFiles.length === 0 ? (
            <p className="mt-8 mb-6 text-center text-sm text-muted">
              Files appear here as the scan reaches them.
            </p>
          ) : (
            <ul ref={listRef} className="mt-3 max-h-[430px] overflow-y-auto pr-1">
              {revealedFiles.map((file) => {
                const fileFindings = findingsByFile.get(file) ?? [];
                const firstTone =
                  fileFindings[0] !== undefined
                    ? categoryTone(fileFindings[0].category)
                    : null;
                return (
                  <li
                    key={file}
                    className="row-in flex items-center gap-2.5 border-b border-line/50 py-2 last:border-b-0"
                  >
                    <Icon
                      name="check"
                      size={14}
                      className={
                        fileFindings.length > 0
                          ? 'shrink-0 text-faint'
                          : 'shrink-0 text-positive'
                      }
                    />
                    <span
                      className={`min-w-0 truncate font-mono text-[13px] ${fileFindings.length > 0 ? 'text-ink' : 'text-muted'}`}
                    >
                      {file}
                    </span>
                    {fileFindings.length > 0 && firstTone !== null && (
                      <span className="ml-auto inline-flex shrink-0 items-center gap-1.5">
                        <span
                          aria-hidden="true"
                          className={`size-2 rounded-full ${TONE_DOT_STYLES[firstTone] ?? ''}`}
                        />
                        <span className="text-xs text-muted tabular-nums">
                          {fileFindings.length}{' '}
                          {fileFindings.length === 1 ? 'finding' : 'findings'}
                        </span>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
