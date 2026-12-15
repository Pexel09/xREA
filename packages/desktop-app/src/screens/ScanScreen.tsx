import { useEffect, useRef, useState } from 'react';
import { Icon } from '../components/Icon';
import { PrimaryButton } from '../components/PrimaryButton';
import { countFindingViews } from '../results/findingView';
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
  /** Registered project folder, shown as the audit target. */
  projectPath?: string;
  onStart: () => void;
  onCancel: () => void;
  onViewResults: () => void;
  onChooseProject?: () => void;
}

type AuditDepth = 'quick' | 'deep' | 'decompiler';

const DEFAULT_TARGET = './sample-web-app/src';
const DEFAULT_IGNORE_GLOBS = 'node_modules/**, *.test.ts';

const DEPTHS: Array<{
  id: AuditDepth;
  dataDepth: 'quick' | 'deep' | 'decompile';
  label: string;
  detail: string;
}> = [
  {
    id: 'quick',
    dataDepth: 'quick',
    label: 'Quick Surface',
    detail: 'Literals & route strings (~2s)',
  },
  {
    id: 'deep',
    dataDepth: 'deep',
    label: 'Deep AST',
    detail: 'CFG + entropy + symbols (~6s)',
  },
  {
    id: 'decompiler',
    dataDepth: 'decompile',
    label: 'Decompiler Sim',
    detail: 'Full taint & bundle trace (~14s)',
  },
];

const DETECTORS = [
  {
    id: 'cfg',
    label: 'Control-Flow & Branch Vulnerability',
    flag: '--detect-cfg',
    detail: 'Flags unflattened license & auth guards',
  },
  {
    id: 'literals',
    label: 'Hardcoded Secrets & API Literals',
    flag: '--detect-literals',
    detail: 'Detects bearer prefixes, keys, and staging hosts',
  },
  {
    id: 'symbols',
    label: 'Unstripped Symbols & Source Maps',
    flag: '--detect-symbols',
    detail: 'Locates readable pricing & scoring helpers',
  },
  {
    id: 'routes',
    label: 'Internal Route & Endpoint Exposure',
    flag: '--detect-routes',
    detail: 'Maps admin & private API topology tables',
  },
] as const;

type DetectorId = (typeof DETECTORS)[number]['id'];

/**
 * Live scan: "What is it finding as it goes?" — the target profile, audit
 * depth and detectors, the CLI equivalent, and audit progress with the
 * file ledger filling in one row at a time.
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
  projectPath = '',
  onStart,
  onCancel,
  onViewResults,
  onChooseProject,
}: ScanScreenProps) {
  const percent = getProgressPercent(revealedFiles.length, totalFiles);
  const listRef = useRef<HTMLDivElement | null>(null);

  // Audit profile shown in the CLI preview. The desktop run itself always
  // audits the registered project folder through the existing scan bridge;
  // these controls shape the previewed command and the profile on record.
  const [targetDir, setTargetDir] = useState(() =>
    projectPath.startsWith('preview://') || projectPath === ''
      ? DEFAULT_TARGET
      : projectPath,
  );
  const [ignoreGlobs, setIgnoreGlobs] = useState(DEFAULT_IGNORE_GLOBS);
  const [depth, setDepth] = useState<AuditDepth>('deep');
  const [detectors, setDetectors] = useState<Record<DetectorId, boolean>>({
    cfg: true,
    literals: true,
    symbols: true,
    routes: true,
  });
  const [copied, setCopied] = useState(false);
  const [profileSaved, setProfileSaved] = useState(false);

  const depthOption = DEPTHS.find((option) => option.id === depth) ?? DEPTHS[1]!;
  const enabledFlags = DETECTORS.filter((detector) => detectors[detector.id]).map(
    (detector) => detector.flag,
  );
  const target = targetDir.trim() === '' ? DEFAULT_TARGET : targetDir.trim();
  const trimmedIgnore = ignoreGlobs.trim();
  const ignoreFlag =
    trimmedIgnore === '' || trimmedIgnore === DEFAULT_IGNORE_GLOBS
      ? []
      : [`--ignore "${trimmedIgnore}"`];
  const cliCommand = [
    `xrea scan ${target} --depth=${depthOption.dataDepth}`,
    ...enabledFlags,
    ...ignoreFlag,
  ]
    .join(' ')
    .trim();

  const copyCommand = () => {
    const done = () => setCopied(true);
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(cliCommand).then(done, () => setCopied(false));
    } else {
      setCopied(false);
    }
  };

  // Keep the target directory aligned when the active registered project
  // changes while this screen stays mounted.
  useEffect(() => {
    setTargetDir(
      projectPath.startsWith('preview://') || projectPath === ''
        ? DEFAULT_TARGET
        : projectPath,
    );
  }, [projectPath]);

  useEffect(() => {
    if (!profileSaved) return;
    const timer = window.setTimeout(() => setProfileSaved(false), 1400);
    return () => window.clearTimeout(timer);
  }, [profileSaved]);

  useEffect(() => {
    const list = listRef.current;
    if (list) {
      list.scrollTop = list.scrollHeight;
    }
  }, [revealedFiles.length]);

  const revealedSet = new Set(revealedFiles);
  const foundFindings = findings.filter((finding) => revealedSet.has(finding.file));
  const counters = countFindingViews(foundFindings);
  const enabledDetectorCount = DETECTORS.length - Object.values(detectors).filter((on) => !on).length;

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

  const progressLabel =
    status === 'idle'
      ? `Standby · ${totalFiles} files`
      : status === 'done'
        ? '100% · Complete'
        : status === 'error'
          ? `${percent}% · Stopped`
          : `${percent}% · ${phase === 'analyzers' ? 'Entropy & CFG' : 'Parsing AST'}`;

  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-gutter-md">
        <div className="flex flex-col gap-gutter-xs">
          <h1
            data-design-text-token="headline-lg"
            className="font-headline text-headline-lg-mobile md:text-headline-lg text-light-on-surface uppercase"
          >
            Scan project
          </h1>
          <p
            data-design-text-token="body-md"
            className="font-body text-body-md text-light-on-surface-variant"
          >
            Select target paths, audit depth, and analyzers for{' '}
            <span className="font-mono text-light-on-surface">{projectName}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-sm">
          <button
            id="save-profile-btn"
            type="button"
            data-component-id="button-secondary"
            data-component-type="button"
            data-component-variant="secondary"
            onClick={() => setProfileSaved(true)}
            className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded-sm border border-light-outline bg-light-surface-container-lowest/90 text-light-on-surface hover:border-oxblood transition-colors duration-state-change"
          >
            <Icon name="bookmark" className="text-title-md" />
            <span
              id="save-profile-label"
              data-design-text-token="label-md"
              className="font-label text-label-md uppercase"
            >
              {profileSaved ? 'Profile Saved' : 'Save Scan Profile'}
            </span>
          </button>

          {onChooseProject !== undefined && status === 'idle' && (
            <button
              type="button"
              onClick={onChooseProject}
              className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded-sm border border-light-outline bg-light-surface-container-lowest/90 text-light-on-surface hover:border-oxblood transition-colors duration-state-change font-label text-label-md uppercase"
            >
              Choose a different project
            </button>
          )}

          {status === 'idle' && (
            <PrimaryButton onClick={onStart} ariaLabel="Start scan">
              <Icon name="radar" className="text-title-md" />
              Start Audit Scan
            </PrimaryButton>
          )}

          {status === 'running' && (
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded-sm border border-light-outline bg-light-surface-container-lowest/90 text-light-on-surface hover:border-oxblood transition-colors duration-state-change font-label text-label-md uppercase"
            >
              Cancel scan
            </button>
          )}

          {status === 'done' && (
            <PrimaryButton onClick={onViewResults}>
              <Icon name="results" className="text-title-md" />
              View results
            </PrimaryButton>
          )}
        </div>
      </div>

      {status === 'error' && (
        <div
          role="alert"
          className="p-gutter-md bg-light-error-container border border-light-error flex flex-col gap-gutter-md"
        >
          <p className="font-body text-body-md text-light-on-error-container">
            {errorMessage ?? 'The scan failed.'}
          </p>
          <div className="flex items-center gap-gutter-sm">
            <PrimaryButton onClick={onStart}>Retry scan</PrimaryButton>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-gutter-lg items-start">
        <div className="xl:col-span-7 flex flex-col gap-gutter-lg">
          <section
            className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-md"
            aria-label="Target scope"
          >
            <span
              data-design-text-token="title-md"
              className="font-headline text-title-md text-light-on-surface uppercase border-b border-light-outline-variant pb-gutter-xs"
            >
              Target Scope
            </span>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
              <div className="flex flex-col gap-gutter-xs">
                <label
                  htmlFor="target-path"
                  data-design-text-token="label-sm"
                  className="font-mono text-label-sm uppercase text-light-on-surface-variant"
                >
                  Entry Directory
                </label>
                <input
                  id="target-path"
                  type="text"
                  value={targetDir}
                  onChange={(event) => setTargetDir(event.target.value)}
                  placeholder={
                    projectPath.startsWith('preview://') || projectPath === ''
                      ? projectName
                      : projectPath
                  }
                  className="w-full px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container-lowest border border-light-outline font-mono text-mono-sm text-light-on-surface focus:border-oxblood focus:outline-none focus-visible:ring-2 focus-visible:ring-oxblood"
                />
              </div>

              <div className="flex flex-col gap-gutter-xs">
                <label
                  htmlFor="exclude-glob"
                  data-design-text-token="label-sm"
                  className="font-mono text-label-sm uppercase text-light-on-surface-variant"
                >
                  Ignore Globs
                </label>
                <input
                  id="exclude-glob"
                  type="text"
                  value={ignoreGlobs}
                  onChange={(event) => setIgnoreGlobs(event.target.value)}
                  placeholder="**/*.test.*, dist/**"
                  className="w-full px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container-lowest border border-light-outline font-mono text-mono-sm text-light-on-surface focus:border-oxblood focus:outline-none focus-visible:ring-2 focus-visible:ring-oxblood"
                />
              </div>
            </div>
          </section>

          <section
            className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-md"
            aria-label="Audit depth"
          >
            <span
              data-design-text-token="title-md"
              className="font-headline text-title-md text-light-on-surface uppercase border-b border-light-outline-variant pb-gutter-xs"
            >
              Audit Depth
            </span>

            <div
              className="grid grid-cols-1 md:grid-cols-3 gap-gutter-sm"
              role="radiogroup"
              aria-label="Scan depth"
            >
              {DEPTHS.map((option) => {
                const selected = option.id === depth;
                return (
                  <button
                    key={option.id}
                    type="button"
                    data-depth={option.dataDepth}
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setDepth(option.id)}
                    className={`depth-option p-gutter-sm border text-left flex flex-col gap-gutter-xs transition-colors duration-state-change ${
                      selected
                        ? 'bg-light-surface-container-highest border-oxblood'
                        : 'bg-light-surface-container-lowest border-light-outline-variant hover:border-oxblood'
                    }`}
                  >
                    <span
                      data-design-text-token="label-md"
                      className={`font-headline text-label-md uppercase ${
                        selected ? 'text-oxblood' : 'text-light-on-surface'
                      }`}
                    >
                      {option.label}
                    </span>
                    <span
                      data-design-text-token="body-sm"
                      className="font-body text-body-sm text-light-on-surface-variant"
                    >
                      {option.detail}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <section
            className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-sm"
            aria-label="Analyzer detectors"
          >
            <span
              data-design-text-token="title-md"
              className="font-headline text-title-md text-light-on-surface uppercase border-b border-light-outline-variant pb-gutter-xs"
            >
              Analyzer Detectors
            </span>

            {DETECTORS.map((detector) => (
              <label
                key={detector.id}
                className="p-gutter-sm bg-light-surface-container-lowest border border-light-outline-variant flex items-center justify-between gap-gutter-md cursor-pointer"
              >
                <div className="flex flex-col gap-gutter-xs">
                  <span
                    data-design-text-token="body-md"
                    className="font-body text-body-md text-light-on-surface"
                  >
                    {detector.label}
                  </span>
                  <span
                    data-design-text-token="mono-sm"
                    className="font-mono text-mono-sm text-light-on-surface-variant"
                  >
                    {detector.detail}
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={detectors[detector.id]}
                  onChange={(event) =>
                    setDetectors((prev) => ({
                      ...prev,
                      [detector.id]: event.target.checked,
                    }))
                  }
                  data-flag={detector.flag}
                  className="detector-check rounded-sm bg-light-surface border-light-outline text-oxblood focus:ring-oxblood shrink-0"
                />
              </label>
            ))}
          </section>
        </div>

        <aside
          className="xl:col-span-5 flex flex-col gap-gutter-lg"
          aria-label="Scan command and telemetry"
        >
          <div className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-sm">
            <div className="flex items-center justify-between">
              <span
                data-design-text-token="label-sm"
                className="font-mono text-label-sm uppercase text-oxblood"
              >
                CLI Equivalent
              </span>
              <button
                id="copy-cli-btn"
                type="button"
                onClick={copyCommand}
                className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm border border-light-outline bg-light-surface-container-lowest text-light-on-surface-variant hover:text-light-on-surface hover:border-oxblood transition-colors duration-state-change"
              >
                <Icon name="contentCopy" className="text-body-md" />
                <span
                  id="copy-cli-label"
                  data-design-text-token="label-sm"
                  className="font-mono text-label-sm uppercase"
                >
                  {copied ? 'Copied' : 'Copy'}
                </span>
              </button>
            </div>
            <pre
              id="cli-preview"
              className="p-gutter-sm bg-iron-ink border border-light-outline font-mono text-mono-sm text-light-inverse-on-surface whitespace-pre-wrap break-all"
            >
              {cliCommand}
            </pre>
          </div>

          <div
            aria-labelledby="scan-progress-heading"
            className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-md"
          >
            <h2 id="scan-progress-heading" className="sr-only">
              Scan progress
            </h2>
            <div className="flex items-center justify-between">
              <span
                data-design-text-token="label-sm"
                className="font-mono text-label-sm uppercase text-oxblood"
              >
                Audit Progress
              </span>
              <span
                id="scan-pct-label"
                data-design-text-token="mono-sm"
                className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums"
              >
                {progressLabel}
              </span>
            </div>

            <div
              role="progressbar"
              aria-label="Audit progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              className="w-full h-2 bg-light-surface-container-highest border border-light-outline-variant overflow-hidden"
            >
              <div
                id="scan-progress-bar"
                className={`h-full bg-oxblood transition-colors duration-state-change${
                  percent === 0 ? ' w-0' : ''
                }`}
                style={{ width: `${percent}%` }}
              />
            </div>

            <p aria-live="polite" className="font-body text-body-sm text-light-on-surface-variant">
              {statusLine}
            </p>
            <span className="font-mono text-mono-sm text-oxblood">
              {status === 'running' && currentFile !== null ? currentFile : '—'}
            </span>

            <div
              id="scan-log"
              ref={listRef}
              className="p-gutter-sm bg-iron-ink border border-light-outline font-mono text-mono-sm text-light-inverse-on-surface flex flex-col gap-gutter-xs min-h-[160px] max-h-[320px] overflow-y-auto"
            >
              {status === 'idle' && revealedFiles.length === 0 ? (
                <>
                  <span>[ready] Indexed {totalFiles} TypeScript &amp; bundle files</span>
                  <span>
                    [ready] {enabledDetectorCount} analyzer detectors armed ({depthOption.label})
                  </span>
                  <span>[ready] Click Start Audit Scan to run inspection</span>
                </>
              ) : (
                <>
                  {revealedFiles.length === 0 && status === 'running' && (
                    <span>[scan] Parsing source modules...</span>
                  )}
                  {revealedFiles.length === 0 && status === 'error' && (
                    <span>[error] Scan failed</span>
                  )}
                  {revealedFiles.length === 0 && status === 'done' && (
                    <span>[done] Audit complete</span>
                  )}
                  {revealedFiles.map((file) => {
                    const fileFindings = findingsByFile.get(file) ?? [];
                    return (
                      <div key={file} className="flex items-center gap-gutter-sm">
                        <Icon
                          name="check"
                          className="text-body-md text-dark-secondary shrink-0"
                        />
                        <span className="truncate">{file}</span>
                        {fileFindings.length > 0 && (
                          <span className="text-dark-tertiary shrink-0">
                            {fileFindings.length}{' '}
                            {fileFindings.length === 1 ? 'finding' : 'findings'}
                          </span>
                        )}
                      </div>
                    );
                  })}
                  {status === 'done' && (
                    <span className="text-dark-secondary">
                      [done] Audit complete — {foundFindings.length}{' '}
                      {foundFindings.length === 1 ? 'finding' : 'findings'} found
                    </span>
                  )}
                </>
              )}
            </div>

            <dl className="flex flex-col border-t border-light-outline-variant pt-gutter-sm">
              <div className="flex items-center justify-between gap-gutter-sm py-gutter-xs border-b border-light-outline-variant last:border-b-0">
                <dt className="font-body text-body-sm text-light-on-surface-variant">
                  Files scanned
                </dt>
                <dd className="font-mono text-mono-sm text-light-on-surface tabular-nums">
                  {revealedFiles.length}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-gutter-sm py-gutter-xs border-b border-light-outline-variant last:border-b-0">
                <dt className="font-body text-body-sm text-light-on-surface-variant">Leaks found</dt>
                <dd className="font-mono text-mono-sm text-light-on-surface tabular-nums">
                  {counters.secrets}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-gutter-sm py-gutter-xs border-b border-light-outline-variant last:border-b-0">
                <dt className="font-body text-body-sm text-light-on-surface-variant">
                  Vulnerabilities
                </dt>
                <dd className="font-mono text-mono-sm text-light-on-surface tabular-nums">
                  {counters.vulnerabilities}
                </dd>
              </div>
            </dl>
          </div>
        </aside>
      </div>
    </>
  );
}
