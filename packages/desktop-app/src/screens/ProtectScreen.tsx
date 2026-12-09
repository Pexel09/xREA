import { useEffect, useRef, useState } from 'react';
import { Icon } from '../components/Icon';
import { PrimaryButton } from '../components/PrimaryButton';
import { RiskDeltaHeadline } from '../components/RiskDeltaHeadline';
import type {
  ConfigPreview,
  ProtectOutcome,
  ProtectPreset,
  ProtectTransport,
} from '../bridge/protectClient';
import { categoryTone } from '../results/findingView';
import type { FindingView } from '../results/findingView';

export interface ProtectScreenProps {
  hasScanned: boolean;
  projectName: string;
  previewRoot: string | null;
  findings: readonly FindingView[];
  selectedIds: ReadonlySet<string>;
  protectTransport: ProtectTransport;
  defaultPreset?: ProtectPreset;
  scoreChange?: { before: number; after: number } | null;
  onRunScan: () => void;
  onViewResults: () => void;
  onProtectComplete?: (outcome: ProtectOutcome, selected: FindingView[]) => void;
}

const TONE_DOT_STYLES: Record<string, string> = {
  critical: 'bg-negative',
  warning: 'bg-warning',
  notice: 'bg-notice',
};

function errorText(error: unknown): string {
  if (typeof error === 'string' && error.length > 0) return error;
  if (error instanceof Error && error.message.length > 0) return error.message;
  return 'Something went wrong.';
}

/**
 * Protect: "What exactly will be transformed, and did it work?" — selected
 * findings become shield.config.ts targets after a reviewed config preview;
 * the shared CLI build then obfuscates those targets and injects the
 * runtime shield. Nothing is written before the preview step.
 */
export function ProtectScreen({
  hasScanned,
  projectName,
  previewRoot,
  findings,
  selectedIds,
  protectTransport,
  defaultPreset = 'balanced',
  scoreChange = null,
  onRunScan,
  onViewResults,
  onProtectComplete,
}: ProtectScreenProps) {
  const [preview, setPreview] = useState<ConfigPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [protectLoading, setProtectLoading] = useState(false);
  const [protectError, setProtectError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<ProtectOutcome | null>(null);
  // Captured with the outcome: a later selection change must not rewrite
  // what the completed pass did or did not cover. Null means the build did
  // not record file coverage at all.
  const [outcomeUncoveredCount, setOutcomeUncoveredCount] = useState<
    number | null
  >(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  // Bumped whenever the inputs a preview was built for change (or this
  // screen unmounts) so a pending preview cannot restore stale state.
  const previewSeqRef = useRef(0);

  const selected = findings.filter((finding) => selectedIds.has(finding.id));
  const selectedFiles = [...new Set(selected.map((finding) => finding.file))].sort();
  const unselectedCount = findings.length - selected.length;

  // A preview built for a previous selection/preset must not be shown —
  // or run — against the new configuration.
  useEffect(() => {
    previewSeqRef.current += 1;
    setPreview(null);
    setPreviewLoading(false);
  }, [selectedIds, findings, defaultPreset, previewRoot]);

  useEffect(
    () => () => {
      previewSeqRef.current += 1;
    },
    [],
  );

  useEffect(() => {
    if (!protectLoading) {
      setElapsedSeconds(0);
      return;
    }
    const startedAt = Date.now();
    const timer = setInterval(() => {
      setElapsedSeconds(Math.round((Date.now() - startedAt) / 1000));
    }, 500);
    return () => clearInterval(timer);
  }, [protectLoading]);

  const buildPreview = async () => {
    const seq = ++previewSeqRef.current;
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const result = await protectTransport.previewConfig(
        previewRoot,
        selected,
        defaultPreset,
      );
      if (seq !== previewSeqRef.current) return;
      setPreview(result);
    } catch (error) {
      if (seq !== previewSeqRef.current) return;
      setPreviewError(errorText(error));
    } finally {
      if (seq === previewSeqRef.current) {
        setPreviewLoading(false);
      }
    }
  };

  const runProtect = async () => {
    if (preview === null) return;
    const previewToken = preview.previewToken;
    setOutcome(null);
    setProtectLoading(true);
    setProtectError(null);
    try {
      const result = await protectTransport.runProtect(
        previewRoot,
        selected,
        defaultPreset,
        previewToken === '' ? undefined : previewToken,
      );
      setPreview(null);
      setOutcomeUncoveredCount(
        result.protectedFiles === undefined
          ? null
          : findings.filter(
              (finding) => !result.protectedFiles?.includes(finding.file),
            ).length,
      );
      setOutcome(result);
      onProtectComplete?.(result, selected);
    } catch (error) {
      setProtectError(errorText(error));
    } finally {
      setProtectLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl leading-7 font-semibold">Protect</h1>
        <p className="mt-1 max-w-2xl text-sm leading-6 text-muted">
          Obfuscate the selected files and inject the runtime shield into{' '}
          {projectName} before it ships.
        </p>
      </div>

      {!hasScanned ? (
        <section className="rounded-[20px] bg-panel p-5">
          <div className="rounded-lg border border-dashed border-line px-6 py-10 text-center">
            <p className="flex justify-center text-faint">
              <Icon name="shield" size={22} />
            </p>
            <h2 className="mt-3 text-base font-medium">Nothing to protect yet</h2>
            <p className="mx-auto mt-1.5 max-w-md text-sm leading-6 text-muted">
              Run a scan first. Its findings become the protection targets you
              can review here.
            </p>
            <p className="mt-4 flex justify-center">
              <PrimaryButton onClick={onRunScan}>
                <Icon name="scan" size={16} />
                Run a scan
              </PrimaryButton>
            </p>
          </div>
        </section>
      ) : selected.length === 0 ? (
        <section className="rounded-[20px] bg-panel p-5">
          <div className="rounded-lg border border-dashed border-line px-6 py-10 text-center">
            <p className="flex justify-center text-faint">
              <Icon name="shield" size={22} />
            </p>
            <h2 className="mt-3 text-base font-medium">No findings selected</h2>
            <p className="mx-auto mt-1.5 max-w-md text-sm leading-6 text-muted">
              Protection follows your selection. Pick findings in Results, then
              come back here.
            </p>
            <p className="mt-4 flex justify-center">
              <button
                type="button"
                onClick={onViewResults}
                className="inline-flex h-9 items-center gap-2 rounded-full border border-line px-4 text-sm text-muted transition-colors hover:border-faint hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                View results
              </button>
            </p>
          </div>
        </section>
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-[380px_1fr]">
          <section
            aria-labelledby="protect-files-heading"
            className="rounded-[20px] bg-panel p-5"
          >
            <h2 id="protect-files-heading" className="text-base font-medium">
              Files to protect
            </h2>
            <p className="mt-1 text-sm text-muted tabular-nums" aria-live="polite">
              {selected.length} selected findings in {selectedFiles.length}{' '}
              {selectedFiles.length === 1 ? 'file' : 'files'}
            </p>
            <ul className="mt-4 divide-y divide-line/60">
              {selectedFiles.map((file) => {
                const fileFindings = selected.filter((finding) => finding.file === file);
                const first = fileFindings[0]!;
                return (
                  <li key={file} className="py-3 first:pt-1 last:pb-0">
                    <p className="flex items-center gap-2">
                      <span
                        aria-hidden="true"
                        className={`size-2 shrink-0 rounded-full ${TONE_DOT_STYLES[categoryTone(first.category)] ?? ''}`}
                      />
                      <span className="min-w-0 truncate font-mono text-[13px]">
                        {file}
                      </span>
                      <span className="ml-auto shrink-0 text-xs text-faint tabular-nums">
                        {fileFindings.length}{' '}
                        {fileFindings.length === 1 ? 'finding' : 'findings'}
                      </span>
                    </p>
                    <p className="mt-1 truncate pl-4 text-xs text-faint">
                      {fileFindings.map((finding) => finding.title).join(' · ')}
                    </p>
                  </li>
                );
              })}
            </ul>
            {unselectedCount > 0 && (
              <p className="mt-3 text-xs leading-5 text-faint">
                {unselectedCount} unselected{' '}
                {unselectedCount === 1 ? 'finding is' : 'findings are'} excluded.
                Change the selection in Results.
              </p>
            )}
          </section>

          <div className="space-y-6">
            <section
              aria-labelledby="protect-config-heading"
              className="rounded-[20px] bg-panel p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2
                  id="protect-config-heading"
                  className="flex items-center gap-2.5 text-base font-medium"
                >
                  shield.config.ts
                  {preview !== null && (
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] leading-4 font-medium ${
                        preview.configExists
                          ? 'bg-raised text-muted'
                          : 'bg-positivedim text-positive'
                      }`}
                    >
                      {preview.configExists ? 'Existing config' : 'New config'}
                    </span>
                  )}
                </h2>
                <button
                  type="button"
                  onClick={() => void buildPreview()}
                  disabled={previewLoading || protectLoading}
                  className="inline-flex h-9 items-center gap-2 rounded-full border border-line px-4 text-sm text-muted transition-colors hover:border-faint hover:text-white disabled:cursor-wait disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                >
                  <Icon name="file" size={16} />
                  {previewLoading
                    ? 'Building…'
                    : preview === null
                      ? 'Build config preview'
                      : 'Rebuild preview'}
                </button>
              </div>

              {previewError !== null && (
                <p
                  role="alert"
                  className="mt-4 rounded-lg bg-negativedim px-4 py-3 text-sm text-negative"
                >
                  {previewError}
                </p>
              )}

              {preview === null && previewError === null && (
                <p className="mt-4 text-sm leading-6 text-muted">
                  Preview the exact config this build will use before anything
                  is written. Protection behaviour always comes from this file.
                </p>
              )}

              {preview !== null && (
                <div className="mt-4">
                  {preview.warnings.length > 0 && (
                    <ul className="space-y-1.5">
                      {preview.warnings.map((warning) => (
                        <li
                          key={warning}
                          className="flex items-start gap-2 text-sm leading-6 text-warning"
                        >
                          <Icon name="alert" size={16} className="mt-1 shrink-0" />
                          <span>{warning}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {preview.addedTargets.length > 0 && (
                    <ul className="mt-3 space-y-1.5">
                      {preview.addedTargets.map((target) => (
                        <li key={target.name} className="text-sm text-muted">
                          <span className="font-mono text-[13px] text-ink">
                            {target.name}
                          </span>{' '}
                          · {target.preset} ·{' '}
                          <span className="font-mono text-xs text-faint">
                            {target.files.join(', ')}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <pre className="mt-4 max-h-80 overflow-auto rounded-lg bg-ground p-4 font-mono text-xs leading-5 text-muted">
                    {preview.proposedText}
                  </pre>
                </div>
              )}
            </section>

            {protectError !== null && (
              <p
                role="alert"
                className="rounded-lg bg-negativedim px-4 py-3 text-sm leading-6 text-negative"
              >
                {protectError}
              </p>
            )}

            {outcome !== null && (
              <section
                aria-labelledby="protect-outcome-heading"
                className="rounded-[20px] bg-panel p-5"
              >
                <h2
                  id="protect-outcome-heading"
                  className="flex items-center gap-2.5 text-base font-medium"
                >
                  <Icon name="shieldCheck" size={18} className="text-positive" />
                  Protected
                </h2>
                {scoreChange !== null && (
                  <div className="mt-3">
                    <RiskDeltaHeadline
                      before={scoreChange.before}
                      after={scoreChange.after}
                    />
                  </div>
                )}
                <dl className="mt-3">
                  <div className="flex items-baseline justify-between gap-4 border-b border-line/60 py-2.5">
                    <dt className="text-sm text-muted">Build</dt>
                    <dd className="font-mono text-sm">{outcome.build.buildId}</dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-4 border-b border-line/60 py-2.5">
                    <dt className="text-sm text-muted">Modules transformed</dt>
                    <dd className="text-sm tabular-nums">
                      {outcome.build.matchedModules}
                    </dd>
                  </div>
                  {outcome.build.targets.map((target) => (
                    <div
                      key={target.name}
                      className="flex items-baseline justify-between gap-4 border-b border-line/60 py-2.5"
                    >
                      <dt className="font-mono text-sm text-muted">{target.name}</dt>
                      <dd className="text-sm tabular-nums">
                        {target.matchedModules}{' '}
                        {target.matchedModules === 1 ? 'module' : 'modules'}
                      </dd>
                    </div>
                  ))}
                  <div className="flex items-baseline justify-between gap-4 border-b border-line/60 py-2.5">
                    <dt className="text-sm text-muted">Config hash</dt>
                    <dd className="font-mono text-xs text-faint">
                      {outcome.build.configHash.slice(0, 12)}…
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-4 py-2.5">
                    <dt className="text-sm text-muted">Manifest</dt>
                    <dd className="max-w-[60%] truncate font-mono text-xs text-faint">
                      {outcome.build.manifestPath}
                    </dd>
                  </div>
                </dl>
                {outcome.backupFile !== null && (
                  <p className="mt-1 text-xs text-faint">
                    Previous config kept as {outcome.backupFile}.
                  </p>
                )}
                {outcome.guidanceFile !== null &&
                  outcome.guidanceFile !== undefined &&
                  (outcome.guidanceWarning === null ||
                    outcome.guidanceWarning === undefined) && (
                    <p className="mt-1 text-xs text-faint">
                      {outcome.guidanceCreated === true ? 'Created' : 'Updated'}{' '}
                      {outcome.guidanceFile} with rules for future AI-assisted
                      sessions.
                    </p>
                  )}
                {outcome.guidanceWarning !== null &&
                  outcome.guidanceWarning !== undefined && (
                    <p className="mt-1 text-xs leading-5 text-warning">
                      {outcome.guidanceWarning}
                    </p>
                  )}
                <p className="mt-3 text-xs leading-5 text-faint">
                  Obfuscation raises the cost of reverse engineering; it does
                  not make this code impossible to inspect.{' '}
                  {outcomeUncoveredCount === null
                    ? 'File coverage was not recorded for this build; re-scan to confirm.'
                    : outcomeUncoveredCount > 0
                      ? `${outcomeUncoveredCount} ${outcomeUncoveredCount === 1 ? 'finding was' : 'findings were'} not covered by this pass.`
                      : 'Re-scan to confirm nothing else is outstanding.'}
                </p>
              </section>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="max-w-md text-sm leading-6 text-muted" aria-live="polite">
                {protectLoading
                  ? `Building… ${elapsedSeconds}s. Obfuscation and the runtime shield run through your shield config.`
                  : preview === null
                    ? 'Build the config preview first — nothing is written before that.'
                    : 'Writes the reviewed config (keeping a .bak of any previous file), then builds.'}
              </p>
              {preview !== null && !protectLoading ? (
                <PrimaryButton onClick={() => void runProtect()}>
                  <Icon name="shieldCheck" size={16} />
                  Protect now
                </PrimaryButton>
              ) : (
                <button
                  type="button"
                  disabled
                  aria-disabled="true"
                  className="inline-flex h-9 cursor-not-allowed items-center gap-2 rounded-full border border-line px-4 text-sm text-muted"
                >
                  <Icon name="shieldCheck" size={16} />
                  Protect now
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
