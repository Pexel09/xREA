import { useState } from 'react';
import { Icon } from '../components/Icon';
import type { ReportTransport } from '../bridge/reportClient';
import { buildReportDocument } from '../reports/reportDocument';
import type { RunHistoryEntry } from '../history/runHistory';

export interface ReportsScreenProps {
  history: readonly RunHistoryEntry[];
  reportTransport: ReportTransport;
  onClearHistory: () => void;
}

const KIND_LABELS: Record<RunHistoryEntry['kind'], string> = {
  scan: 'Scan',
  'logic-pass': 'Logic pass',
  protect: 'Protection',
};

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
 * Reports: this device's run history with one-click JSON export per entry
 * (findings + protection outcome + build file hashes when available).
 */
export function ReportsScreen({
  history,
  reportTransport,
  onClearHistory,
}: ReportsScreenProps) {
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [lastExported, setLastExported] = useState<string | null>(null);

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
