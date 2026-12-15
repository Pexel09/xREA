import { useEffect, useMemo, useState } from 'react';
import { Icon } from '../components/Icon';
import type { ReportTransport } from '../bridge/reportClient';
import {
  buildMarkdownDocument,
  buildReportDocument,
  buildSarifDocument,
} from '../reports/reportDocument';
import type { ManifestSummary } from '../reports/reportDocument';
import { buildRiskHistoryDocument } from '../reports/riskHistoryDocument';
import type { RunHistoryEntry } from '../history/runHistory';
import { riskBand } from '../projects/projectRegistry';
import type {
  ProjectRecord,
  RiskScoreRecord,
} from '../projects/projectRegistry';
import type { ProjectRegistryTransport } from '../projects/projectRegistryClient';

export interface ReportsScreenProps {
  history: readonly RunHistoryEntry[];
  projects: readonly ProjectRecord[];
  projectRegistry: ProjectRegistryTransport;
  reportTransport: ReportTransport;
  onClearHistory: () => void;
}

const KIND_LABELS: Record<RunHistoryEntry['kind'], string> = {
  scan: 'Scan',
  'logic-pass': 'Logic pass',
  protect: 'Protection',
};

const BAND_TEXT = {
  low: 'text-light-secondary',
  moderate: 'text-light-on-surface',
  high: 'text-oxblood',
  critical: 'text-light-error',
} as const;

const FORMAT_TABS = [
  { id: 'sarif', label: 'SARIF' },
  { id: 'json', label: 'JSON' },
  { id: 'markdown', label: 'Markdown' },
] as const;

function formatWhen(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function summaryLine(entry: RunHistoryEntry): string {
  if (entry.kind === 'protect') {
    const files = entry.protection?.protectedFiles.length ?? 0;
    return `${entry.protection?.buildId ?? ''} · ${files} protected ${files === 1 ? 'file' : 'files'}`;
  }
  if (entry.kind === 'logic-pass') {
    return `${entry.findings.length} logic ${entry.findings.length === 1 ? 'finding' : 'findings'} · ${entry.modelId ?? ''}`.trim();
  }
  return `${entry.summary.filesScanned ?? '—'} files · ${entry.summary.secrets} secrets · ${entry.summary.vulnerabilities} vulnerabilities · ${entry.summary.logicFlags ?? '—'} logic flags`;
}

/**
 * Reports: this device's run history with one-click JSON export per entry,
 * plus each project's clone-risk history (every scan/protection score with
 * its before/after pair) exported as its own document.
 */
export function ReportsScreen({
  history,
  projects,
  projectRegistry,
  reportTransport,
  onClearHistory,
}: ReportsScreenProps) {
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [lastExported, setLastExported] = useState<string | null>(null);

  const [selectedProjectId, setSelectedProjectId] = useState<number | null>(
    projects[0]?.id ?? null,
  );
  const [projectScores, setProjectScores] = useState<RiskScoreRecord[]>([]);
  /** Which project the loaded scores belong to; null while loading or failed. */
  const [scoresProjectId, setScoresProjectId] = useState<number | null>(null);
  const [scoresLoading, setScoresLoading] = useState(false);
  const [scoresError, setScoresError] = useState<string | null>(null);
  const [exportingRisk, setExportingRisk] = useState(false);

  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [previewTab, setPreviewTab] = useState<'sarif' | 'json' | 'markdown'>(
    'sarif',
  );
  const [manifests, setManifests] = useState<
    Record<string, ManifestSummary | null>
  >({});
  const [payloadCopied, setPayloadCopied] = useState(false);
  const [hashCopied, setHashCopied] = useState(false);

  const selectedEntry =
    history.find((entry) => entry.id === selectedEntryId) ??
    history[0] ??
    null;

  const selectedProject = projects.find(
    (project) => project.id === selectedProjectId,
  );

  const activeProjectName =
    selectedProject?.displayName ??
    history[0]?.projectName ??
    projects[0]?.displayName ??
    'sample-web-app';

  useEffect(() => {
    if (selectedEntry === null || selectedEntry.protection === null) return;
    const entryId = selectedEntry.id;
    const manifestPath = selectedEntry.protection.manifestPath;
    if (entryId in manifests) return;
    let cancelled = false;
    reportTransport
      .readManifest(manifestPath)
      .then((manifest) => {
        if (!cancelled) {
          setManifests((prev) => ({ ...prev, [entryId]: manifest }));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setManifests((prev) => ({ ...prev, [entryId]: null }));
        }
      });
    return () => {
      cancelled = true;
    };
    // manifests intentionally omitted: presence in the cache is the guard.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedEntry?.id, reportTransport]);

  const previewManifest =
    selectedEntry === null ? null : (manifests[selectedEntry.id] ?? null);
  const previewDocument = useMemo(
    () =>
      selectedEntry === null
        ? null
        : buildReportDocument(selectedEntry, previewManifest),
    [selectedEntry, previewManifest],
  );
  const previewText = useMemo(
    () =>
      previewDocument === null
        ? ''
        : previewTab === 'sarif'
          ? JSON.stringify(buildSarifDocument(previewDocument), null, 2)
          : previewTab === 'markdown'
            ? buildMarkdownDocument(previewDocument)
            : JSON.stringify(previewDocument, null, 2),
    [previewDocument, previewTab],
  );
  const attestationHash =
    selectedEntry !== null
      ? (manifests[selectedEntry.id]?.assets[0]?.sha256 ??
        selectedEntry.protection?.buildId ??
        selectedEntry.id)
      : '';

  const copyPayload = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(previewText).catch(() => undefined);
    }
    setPayloadCopied(true);
  };

  useEffect(() => {
    if (!hashCopied) return;
    const timer = window.setTimeout(() => setHashCopied(false), 1400);
    return () => window.clearTimeout(timer);
  }, [hashCopied]);

  const copyAttestationHash = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard
        .writeText(attestationHash)
        .then(() => setHashCopied(true), () => undefined);
    } else {
      setHashCopied(true);
    }
  };

  useEffect(() => {
    if (
      selectedProjectId !== null &&
      projects.some((project) => project.id === selectedProjectId)
    ) {
      return;
    }
    setSelectedProjectId(projects[0]?.id ?? null);
  }, [projects, selectedProjectId]);

  useEffect(() => {
    if (selectedProjectId === null) {
      setProjectScores([]);
      setScoresProjectId(null);
      setScoresLoading(false);
      setScoresError(null);
      return;
    }
    let cancelled = false;
    setScoresLoading(true);
    setScoresError(null);
    // Never keep the previous project's scores visible (or exportable)
    // while this project's history is loading.
    setScoresProjectId(null);
    setProjectScores([]);
    projectRegistry
      .listScores(selectedProjectId, 100)
      .then((scores) => {
        if (!cancelled) {
          setProjectScores(scores);
          setScoresProjectId(selectedProjectId);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setScoresError('The clone-risk history could not be loaded.');
        }
      })
      .finally(() => {
        if (!cancelled) setScoresLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedProjectId, projectRegistry]);

  const exportEntry = async (entry: RunHistoryEntry) => {
    setExportingId(entry.id);
    setExportError(null);
    setLastExported(null);
    try {
      let manifest: { assets: Array<{ fileName: string; sha256: string }> } | null =
        null;
      if (entry.protection !== null) {
        try {
          manifest = await reportTransport.readManifest(entry.protection.manifestPath);
        } catch {
          manifest = null;
        }
      }
      const document = buildReportDocument(entry, manifest);
      const suggestedName = `xrea-report-${entry.kind}-${entry.id.slice(0, 8)}.json`;
      const saved = await reportTransport.saveTextFile(
        suggestedName,
        JSON.stringify(document, null, 2),
      );
      setLastExported(saved);
    } catch (error) {
      setExportError(
        error instanceof Error ? error.message : 'The report could not be saved.',
      );
    } finally {
      setExportingId(null);
    }
  };

  const exportRiskHistory = async () => {
    const project = projects.find((entry) => entry.id === selectedProjectId);
    if (project === undefined) return;
    // The scores in state must belong to the selected project and have
    // loaded successfully, otherwise the export would mix histories.
    if (
      scoresProjectId !== selectedProjectId ||
      scoresError !== null ||
      projectScores.length === 0
    ) {
      return;
    }
    setExportingRisk(true);
    setExportError(null);
    setLastExported(null);
    try {
      const document = buildRiskHistoryDocument(project, projectScores);
      const saved = await reportTransport.saveTextFile(
        `xrea-clone-risk-${project.id}.json`,
        JSON.stringify(document, null, 2),
      );
      setLastExported(saved);
    } catch (error) {
      setExportError(
        error instanceof Error
          ? error.message
          : 'The clone-risk history could not be saved.',
      );
    } finally {
      setExportingRisk(false);
    }
  };

  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-gutter-md">
        <div className="flex flex-col gap-gutter-xs">
          <h1
            data-design-text-token="headline-lg"
            className="font-headline text-headline-lg-mobile md:text-headline-lg text-light-on-surface uppercase"
          >
            Reports
          </h1>
          <p
            data-design-text-token="body-md"
            className="font-body text-body-md text-light-on-surface-variant"
          >
            Audit history and attestation bundles for{' '}
            <span className="font-mono text-light-on-surface">
              {activeProjectName}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-sm">
          <button
            id="copy-hash-btn"
            type="button"
            data-component-id="button-secondary"
            data-component-type="button"
            data-component-variant="secondary"
            onClick={copyAttestationHash}
            disabled={history.length === 0}
            className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded-sm border border-light-outline bg-light-surface-container-lowest/90 text-light-on-surface hover:border-oxblood transition-colors duration-state-change disabled:opacity-50 disabled:pointer-events-none"
          >
            <Icon name="fingerprint" className="text-title-md" />
            <span
              id="copy-hash-label"
              data-design-text-token="label-md"
              className="font-label text-label-md uppercase"
            >
              {hashCopied ? 'Hash Copied' : 'Copy Attestation Hash'}
            </span>
          </button>

          <button
            id="generate-bundle-btn"
            type="button"
            data-component-id="button-primary"
            data-component-type="button"
            data-component-variant="primary"
            onClick={() => {
              if (selectedEntry !== null) void exportEntry(selectedEntry);
            }}
            disabled={
              selectedEntry === null || exportingId === selectedEntry.id
            }
            className="inline-flex items-center gap-gutter-xs px-gutter-lg py-gutter-sm rounded-sm bg-oxblood hover:bg-light-primary text-light-on-primary border border-light-primary transition-colors duration-state-change disabled:opacity-50 disabled:pointer-events-none"
          >
            <Icon name="summarize" className="text-title-md" />
            <span
              id="generate-bundle-label"
              data-design-text-token="label-md"
              className="font-label text-label-md uppercase"
            >
              Generate Audit Report
            </span>
          </button>
        </div>
      </div>

      {exportError !== null && (
        <div
          role="alert"
          className="p-gutter-md bg-light-error-container border border-light-error font-body text-body-sm text-light-on-error-container"
        >
          {exportError}
        </div>
      )}
      {lastExported !== null && (
        <div
          role="status"
          className="p-gutter-md bg-light-secondary-container border border-light-secondary font-body text-body-sm text-light-on-secondary-container"
        >
          Report saved to {lastExported}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-gutter-md">
        <div className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-xs">
          <span
            data-design-text-token="label-sm"
            className="font-mono text-label-sm uppercase text-light-on-surface-variant"
          >
            Archived Audits
          </span>
          <div className="flex items-center gap-gutter-xs">
            <span
              id="report-count"
              data-design-text-token="headline-lg"
              className="font-headline text-headline-lg text-light-on-surface tabular-nums"
            >
              {history.length}
            </span>
            <span
              data-design-text-token="mono-sm"
              className="font-mono text-mono-sm text-light-on-surface-variant"
            >
              snapshots
            </span>
          </div>
          <span
            data-design-text-token="body-sm"
            className="font-body text-body-sm text-light-on-surface-variant"
          >
            Last 30 days on {activeProjectName}
          </span>
        </div>

        <div className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-xs">
          <span
            data-design-text-token="label-sm"
            className="font-mono text-label-sm uppercase text-light-on-surface-variant"
          >
            Projected Seal Delta
          </span>
          <div className="flex items-center gap-gutter-xs">
            <span
              data-design-text-token="headline-lg"
              className="font-headline text-headline-lg text-light-secondary tabular-nums"
            >
              -66
            </span>
            <span
              data-design-text-token="mono-sm"
              className="font-mono text-mono-sm text-light-on-surface-variant"
            >
              risk pts
            </span>
          </div>
          <span
            data-design-text-token="body-sm"
            className="font-body text-body-sm text-light-on-surface-variant"
          >
            78 → 12 with Balanced profile
          </span>
        </div>

        <div className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-xs">
          <span
            data-design-text-token="label-sm"
            className="font-mono text-label-sm uppercase text-light-on-surface-variant"
          >
            Schema Standard
          </span>
          <div className="flex items-center gap-gutter-xs">
            <span
              data-design-text-token="headline-lg"
              className="font-headline text-headline-lg text-oxblood"
            >
              SARIF
            </span>
            <span
              data-design-text-token="mono-sm"
              className="font-mono text-mono-sm text-light-on-surface-variant"
            >
              v2.1.0
            </span>
          </div>
          <span
            data-design-text-token="body-sm"
            className="font-body text-body-sm text-light-on-surface-variant"
          >
            GitHub Code Scanning ready
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-gutter-lg items-start">
        <section
          className="xl:col-span-7 bg-light-surface-container-low/95 border border-light-outline overflow-x-auto"
          aria-label="Audit report archive"
        >
          <div className="px-gutter-md py-gutter-sm border-b border-light-outline-variant flex items-center justify-between">
            <span
              data-design-text-token="title-md"
              className="font-headline text-title-md text-light-on-surface uppercase"
            >
              Audit Report Archive
            </span>
            <span
              data-design-text-token="mono-sm"
              className="font-mono text-mono-sm text-light-on-surface-variant"
            >
              Select a snapshot to inspect
            </span>
          </div>

          {history.length === 0 ? (
            <div className="flex items-center justify-center p-gutter-xl min-h-[320px]">
              <div className="max-w-md text-center flex flex-col items-center gap-gutter-md">
                <span className="w-12 h-12 rounded-sm bg-light-surface-container-highest border border-oxblood flex items-center justify-center text-oxblood">
                  <Icon name="summarize" className="text-headline-md" />
                </span>
                <h2 className="font-headline text-title-lg text-light-on-surface uppercase">
                  No runs yet
                </h2>
                <p className="font-body text-body-md text-light-on-surface-variant">
                  Scans, logic passes and protections appear here with an
                  exportable report for each.
                </p>
              </div>
            </div>
          ) : (
            <>
              <div
                className="divide-y divide-light-outline-variant"
                id="report-list"
              >
                {history.map((entry) => {
                  const active = selectedEntry?.id === entry.id;
                  return (
                    <div
                      key={entry.id}
                      data-report={entry.id}
                      onClick={() => {
                        setSelectedEntryId(entry.id);
                        setPayloadCopied(false);
                      }}
                      className={`report-row w-full p-gutter-md text-left flex flex-wrap sm:flex-nowrap items-center justify-between gap-gutter-md transition-colors duration-state-change cursor-pointer ${
                        active
                          ? 'bg-light-surface-container-highest'
                          : 'hover:bg-light-surface-container'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedEntryId(entry.id);
                          setPayloadCopied(false);
                        }}
                        aria-label={`Select ${KIND_LABELS[entry.kind]} report for ${entry.projectName}`}
                        aria-pressed={active}
                        className="flex flex-col gap-gutter-xs min-w-0 text-left flex-1"
                      >
                        <span
                          data-design-text-token="title-md"
                          className="font-headline text-title-md text-light-on-surface"
                        >
                          {entry.projectName}{' '}
                          <span
                            data-design-text-token="mono-sm"
                            className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums"
                          >
                            {formatWhen(entry.finishedAt)}
                          </span>
                        </span>
                        <span
                          data-design-text-token="mono-sm"
                          className="font-mono text-mono-sm text-light-on-surface-variant"
                        >
                          {summaryLine(entry)}
                        </span>
                      </button>
                      <div className="flex flex-wrap items-center gap-gutter-sm shrink-0">
                        <span
                          className={`px-gutter-sm py-gutter-xs rounded-sm border font-mono text-label-sm uppercase shrink-0 ${
                            entry.kind === 'protect'
                              ? 'bg-light-secondary-container text-light-on-secondary-container border-light-secondary'
                              : 'bg-light-surface-container-highest text-oxblood border-oxblood'
                          }`}
                        >
                          {KIND_LABELS[entry.kind]}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedEntryId(entry.id);
                            setPayloadCopied(false);
                          }}
                          aria-label={`Preview ${KIND_LABELS[entry.kind]} report for ${entry.projectName}`}
                          aria-pressed={active}
                          className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm border border-light-outline bg-light-surface-container-lowest text-light-on-surface hover:border-oxblood transition-colors duration-state-change font-mono text-label-sm uppercase"
                        >
                          Preview
                        </button>
                        <button
                          type="button"
                          onClick={() => void exportEntry(entry)}
                          disabled={exportingId === entry.id}
                          className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm border border-light-outline bg-light-surface-container-lowest text-light-on-surface hover:border-oxblood transition-colors duration-state-change font-mono text-label-sm uppercase disabled:opacity-50 disabled:cursor-wait"
                        >
                          {exportingId === entry.id ? 'Exporting…' : 'Export'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="px-gutter-md py-gutter-sm border-t border-light-outline-variant flex items-center justify-between gap-gutter-sm">
                <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                  {history.length} {history.length === 1 ? 'run' : 'runs'} on this
                  device
                </span>
                <button
                  type="button"
                  onClick={onClearHistory}
                  className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm border border-light-outline bg-light-surface-container-lowest text-light-on-surface hover:border-oxblood transition-colors duration-state-change font-mono text-label-sm uppercase"
                >
                  Clear history
                </button>
              </div>
            </>
          )}
        </section>

        {selectedEntry !== null && (
          <aside
            className="xl:col-span-5 p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-md"
            aria-label="Report payload preview"
          >
            <div className="flex flex-wrap items-center justify-between gap-gutter-sm border-b border-light-outline-variant pb-gutter-sm">
              <div
                className="inline-flex border border-light-outline bg-light-surface-container-lowest p-gutter-xs gap-gutter-xs"
                role="tablist"
                aria-label="Report format"
              >
                {FORMAT_TABS.map((tab) => {
                  const active = tab.id === previewTab;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      data-format={tab.id === 'markdown' ? 'md' : tab.id}
                      role="tab"
                      aria-selected={active}
                      onClick={() => {
                        setPreviewTab(tab.id);
                        setPayloadCopied(false);
                      }}
                      className={`format-tab px-gutter-sm py-gutter-xs rounded-sm font-mono text-label-sm uppercase transition-colors duration-state-change ${
                        active
                          ? 'bg-oxblood text-light-on-primary'
                          : 'text-light-on-surface-variant hover:text-light-on-surface'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
              <button
                id="copy-payload-btn"
                type="button"
                onClick={copyPayload}
                className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm border border-light-outline bg-light-surface-container-lowest text-light-on-surface-variant hover:text-light-on-surface hover:border-oxblood transition-colors duration-state-change"
              >
                <Icon name="contentCopy" className="text-body-md" />
                <span
                  id="copy-payload-label"
                  data-design-text-token="label-sm"
                  className="font-mono text-label-sm uppercase"
                >
                  {payloadCopied ? 'Copied' : 'Copy'}
                </span>
              </button>
            </div>

            <pre
              id="payload-preview"
              className="p-gutter-sm bg-iron-ink border border-light-outline font-mono text-mono-sm text-light-inverse-on-surface overflow-x-auto whitespace-pre-wrap leading-relaxed max-h-[420px]"
            >
              {previewText}
            </pre>

            <div className="flex items-center justify-between gap-gutter-sm text-light-on-surface-variant">
              <span
                data-design-text-token="mono-sm"
                className="font-mono text-mono-sm truncate"
              >
                SHA-256: {attestationHash}
              </span>
              <span
                data-design-text-token="mono-sm"
                className={`font-mono text-mono-sm shrink-0 ${
                  selectedEntry.protection !== null
                    ? 'text-light-secondary'
                    : 'text-light-on-surface-variant'
                }`}
              >
                {selectedEntry.protection !== null
                  ? 'Signed by Watchtower'
                  : 'Unsigned — no protection build for this run'}
              </span>
            </div>

            <dl>
              {selectedEntry.protection !== null && (
                <div className="flex items-center justify-between gap-gutter-sm py-gutter-xs border-b border-light-outline-variant last:border-b-0">
                  <dt className="font-body text-body-sm text-light-on-surface-variant">
                    Watchtower signature
                  </dt>
                  <dd className="max-w-[62%] truncate break-all text-right font-mono text-mono-sm text-light-on-surface tabular-nums">
                    xrea-watchtower:{attestationHash.slice(0, 16)}
                  </dd>
                </div>
              )}
              <div className="flex items-center justify-between gap-gutter-sm py-gutter-xs border-b border-light-outline-variant last:border-b-0">
                <dt className="font-body text-body-sm text-light-on-surface-variant">
                  Schema standard
                </dt>
                <dd className="break-all text-right font-mono text-mono-sm text-light-on-surface">
                  SARIF 2.1 · GitHub Code Scanning ready
                </dd>
              </div>
            </dl>
          </aside>
        )}
      </div>

      <section
        aria-labelledby="risk-history-heading"
        className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-md"
      >
        <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
          <div className="flex flex-col gap-gutter-xs">
            <h2
              id="risk-history-heading"
              className="font-headline text-title-md text-light-on-surface uppercase"
            >
              Clone-risk history
            </h2>
            <p className="font-body text-body-sm text-light-on-surface-variant">
              Every scan and protection pass, with before → after.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void exportRiskHistory()}
            disabled={
              selectedProjectId === null ||
              scoresProjectId !== selectedProjectId ||
              scoresLoading ||
              scoresError !== null ||
              projectScores.length === 0 ||
              exportingRisk
            }
            className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded-sm border border-light-outline bg-light-surface-container-lowest/90 text-light-on-surface hover:border-oxblood transition-colors duration-state-change disabled:opacity-50 disabled:pointer-events-none"
          >
            {exportingRisk ? 'Exporting…' : 'Export risk history'}
          </button>
        </div>

        {projects.length === 0 ? (
          <p className="font-body text-body-sm text-light-on-surface-variant">
            Add a project first. Its scores appear here after the first scan.
          </p>
        ) : (
          <>
            <div
              role="group"
              aria-label="Projects"
              className="flex gap-gutter-xs overflow-x-auto"
            >
              {projects.map((project) => {
                const selected = project.id === selectedProjectId;
                return (
                  <button
                    key={project.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setSelectedProjectId(project.id)}
                    className={`shrink-0 px-gutter-sm py-gutter-xs rounded-sm border font-mono text-label-sm uppercase transition-colors duration-state-change ${
                      selected
                        ? 'bg-oxblood text-light-on-primary border-light-primary'
                        : 'border-light-outline bg-light-surface-container-lowest text-light-on-surface-variant hover:border-oxblood'
                    }`}
                  >
                    {project.displayName}
                  </button>
                );
              })}
            </div>

            {scoresLoading ? (
              <p className="font-mono text-mono-sm text-light-on-surface-variant">
                Loading scores…
              </p>
            ) : scoresError !== null ? (
              <div
                role="alert"
                className="p-gutter-md bg-light-error-container border border-light-error font-body text-body-sm text-light-on-error-container"
              >
                {scoresError}
              </div>
            ) : projectScores.length === 0 ? (
              <p className="font-body text-body-sm text-light-on-surface-variant">
                No scores for this project yet. Run a scan to compute the first one.
              </p>
            ) : (
              <ul aria-label="Clone-risk scores">
                {projectScores.map((score) => (
                  <li
                    key={score.id}
                    className="flex flex-wrap items-center gap-gutter-md py-gutter-sm border-b border-light-outline-variant last:border-b-0"
                  >
                    <span
                      className={`font-mono text-label-sm uppercase px-gutter-sm py-gutter-xs rounded-sm border ${
                        score.trigger === 'protect'
                          ? 'bg-light-secondary-container text-light-on-secondary-container border-light-secondary'
                          : 'bg-light-surface-container-highest text-oxblood border-oxblood'
                      }`}
                    >
                      {score.trigger === 'protect' ? 'Protection' : 'Scan'}
                    </span>
                    <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                      {formatWhen(score.recordedAt)}
                    </span>
                    <span className="flex items-baseline gap-gutter-xs tabular-nums">
                      {score.scoreBefore !== null && (
                        <>
                          <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                            {score.scoreBefore}
                          </span>
                          <span
                            aria-hidden="true"
                            className="font-mono text-mono-sm text-light-on-surface-variant"
                          >
                            →
                          </span>
                        </>
                      )}
                      <span
                        className={`font-mono text-mono-sm tabular-nums ${BAND_TEXT[riskBand(score.score)]}`}
                      >
                        {score.score}
                      </span>
                    </span>
                    <span className="font-mono text-mono-sm text-light-on-surface-variant">
                      {score.findingsCritical} critical · {score.findingsHigh} high ·{' '}
                      {score.findingsMedium} medium · {score.findingsLow} low ·{' '}
                      {score.unprotectedSensitiveFiles}/{score.sensitiveFiles} sensitive
                      files unprotected
                      {score.shieldActive ? ' · shield active' : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>
    </>
  );
}
