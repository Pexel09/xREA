import { useEffect, useState } from 'react';
import { Icon } from '../components/Icon';
import type { ReportTransport } from '../bridge/reportClient';
import { buildReportDocument } from '../reports/reportDocument';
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
  low: 'text-positive',
  moderate: 'text-notice',
  high: 'text-warning',
  critical: 'text-negative',
} as const;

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
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl leading-7 font-semibold">Reports</h1>
          <p className="mt-1 text-sm text-muted" aria-live="polite">
            {history.length} {history.length === 1 ? 'run' : 'runs'} on this device
          </p>
        </div>
        {history.length > 0 && (
          <button
            type="button"
            onClick={onClearHistory}
            className="inline-flex h-9 items-center rounded-full border border-line px-4 text-sm text-muted transition-colors hover:border-faint hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            Clear history
          </button>
        )}
      </div>

      {exportError !== null && (
        <p
          role="alert"
          className="rounded-lg bg-negativedim px-4 py-3 text-sm text-negative"
        >
          {exportError}
        </p>
      )}
      {lastExported !== null && (
        <p role="status" className="text-sm text-positive">
          Report saved to {lastExported}
        </p>
      )}

      <section
        aria-labelledby="risk-history-heading"
        className="rounded-[20px] bg-panel p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="risk-history-heading" className="text-base font-medium">
              Clone-risk history
            </h2>
            <p className="mt-1 text-sm text-muted">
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
            className="inline-flex h-9 items-center gap-2 rounded-full border border-line px-4 text-sm text-muted transition-colors hover:border-faint hover:text-white disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            <Icon name="file" size={16} />
            {exportingRisk ? 'Exporting…' : 'Export risk history'}
          </button>
        </div>

        {projects.length === 0 ? (
          <p className="mt-4 text-sm text-muted">
            Add a project first. Its scores appear here after the first scan.
          </p>
        ) : (
          <>
            <div
              role="group"
              aria-label="Projects"
              className="mt-4 flex gap-1 overflow-x-auto"
            >
              {projects.map((project) => {
                const selected = project.id === selectedProjectId;
                return (
                  <button
                    key={project.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setSelectedProjectId(project.id)}
                    className={`shrink-0 rounded-full px-3 py-1.5 text-xs transition-colors ${
                      selected
                        ? 'bg-raised text-ink'
                        : 'text-muted hover:bg-raised/60 hover:text-ink'
                    }`}
                  >
                    {project.displayName}
                  </button>
                );
              })}
            </div>

            {scoresLoading ? (
              <p className="mt-4 text-sm text-muted">Loading scores…</p>
            ) : scoresError !== null ? (
              <p role="alert" className="mt-4 text-sm text-negative">
                {scoresError}
              </p>
            ) : projectScores.length === 0 ? (
              <p className="mt-4 text-sm text-muted">
                No scores for this project yet. Run a scan to compute the first one.
              </p>
            ) : (
              <ul aria-label="Clone-risk scores" className="mt-2 divide-y divide-line/60">
                {projectScores.map((score) => (
                  <li key={score.id} className="py-3">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] leading-4 font-medium ${
                          score.trigger === 'protect'
                            ? 'bg-positivedim text-positive'
                            : 'bg-raised text-muted'
                        }`}
                      >
                        {score.trigger === 'protect' ? 'Protection' : 'Scan'}
                      </span>
                      <span className="text-xs text-faint tabular-nums">
                        {formatWhen(score.recordedAt)}
                      </span>
                      <span className="ml-auto flex items-baseline gap-2 tabular-nums">
                        {score.scoreBefore !== null && (
                          <>
                            <span className="text-sm text-muted">
                              {score.scoreBefore}
                            </span>
                            <span aria-hidden="true" className="text-faint">
                              →
                            </span>
                          </>
                        )}
                        <span
                          className={`text-lg font-medium ${BAND_TEXT[riskBand(score.score)]}`}
                        >
                          {score.score}
                        </span>
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-faint tabular-nums">
                      {score.findingsCritical} critical · {score.findingsHigh} high ·{' '}
                      {score.findingsMedium} medium · {score.findingsLow} low ·{' '}
                      {score.unprotectedSensitiveFiles}/{score.sensitiveFiles} sensitive
                      files unprotected
                      {score.shieldActive ? ' · shield active' : ''}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>

      {history.length === 0 ? (
        <section className="rounded-[20px] bg-panel p-5">
          <div className="rounded-lg border border-dashed border-line px-6 py-10 text-center">
            <p className="flex justify-center text-faint">
              <Icon name="chart" size={22} />
            </p>
            <h2 className="mt-3 text-base font-medium">No runs yet</h2>
            <p className="mx-auto mt-1.5 max-w-md text-sm leading-6 text-muted">
              Scans, logic passes and protections appear here with an exportable
              report for each.
            </p>
          </div>
        </section>
      ) : (
        <section
          aria-label="Run history"
          className="divide-y divide-line/60 overflow-hidden rounded-[20px] bg-panel"
        >
          {history.map((entry) => (
            <div
              key={entry.id}
              className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5"
            >
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] leading-4 font-medium ${
                  entry.kind === 'protect'
                    ? 'bg-positivedim text-positive'
                    : entry.kind === 'logic-pass'
                      ? 'bg-noticedim text-notice'
                      : 'bg-raised text-muted'
                }`}
              >
                {KIND_LABELS[entry.kind]}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm">
                  <span className="font-medium">{entry.projectName}</span>{' '}
                  <span className="text-faint tabular-nums">
                    {formatWhen(entry.finishedAt)}
                  </span>
                </p>
                <p className="mt-0.5 truncate text-xs text-faint tabular-nums">
                  {summaryLine(entry)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void exportEntry(entry)}
                disabled={exportingId === entry.id}
                className="inline-flex h-9 shrink-0 items-center gap-2 rounded-full border border-line px-4 text-sm text-muted transition-colors hover:border-faint hover:text-white disabled:cursor-wait disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                <Icon name="file" size={16} />
                {exportingId === entry.id ? 'Exporting…' : 'Export'}
              </button>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
