import { FindingRow } from '../components/FindingRow';
import { Icon } from '../components/Icon';
import { PrimaryButton } from '../components/PrimaryButton';
import { RISK_TIERS, sortFindingViews } from '../results/findingView';
import type { FindingView, RiskTier } from '../results/findingView';

export interface ResultsScreenProps {
  findings: readonly FindingView[];
  selectedIds: ReadonlySet<string>;
  hasScanned: boolean;
  projectName: string;
  toolsNote: string | null;
  /** Scanner caveats and what `.xreaignore` suppressed or refused. */
  scanNotice?: string | null;
  onToggle: (id: string) => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onRunScan: () => void;
  onProtect?: () => void;
}

const LEGEND_BY_TIER: Record<RiskTier, { label: string; dotClass: string }> = {
  critical: { label: 'Critical', dotClass: 'bg-negative' },
  high: { label: 'High', dotClass: 'bg-warning' },
  medium: { label: 'Medium', dotClass: 'bg-notice' },
  low: { label: 'Low', dotClass: 'bg-faint' },
};

/**
 * Results: "Which findings go into the protection pass?" — every finding
 * expandable to its explanation, each with its own include checkbox.
 * The legend lists only categories this scan actually produced.
 */
export function ResultsScreen({
  findings,
  selectedIds,
  hasScanned,
  projectName,
  toolsNote,
  scanNotice = null,
  onToggle,
  onSelectAll,
  onClearSelection,
  onRunScan,
  onProtect,
}: ResultsScreenProps) {
  const orderedFindings = sortFindingViews(findings);
  const selectedCount = findings.filter((finding) => selectedIds.has(finding.id)).length;
  const legend = RISK_TIERS.filter((tier) =>
    findings.some((finding) => finding.riskTier === tier),
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl leading-7 font-semibold">Results</h1>
        <p className="mt-1 text-sm text-muted">
          {hasScanned
            ? `${findings.length} ${findings.length === 1 ? 'finding' : 'findings'} in ${projectName}`
            : `Findings from the last scan of ${projectName}`}
        </p>
      </div>

      {!hasScanned ? (
        <section className="rounded-[20px] bg-panel p-5">
          <div className="rounded-lg border border-dashed border-line px-6 py-10 text-center">
            <p className="flex justify-center text-faint">
              <Icon name="scan" size={22} />
            </p>
            <h2 className="mt-3 text-base font-medium">No results yet</h2>
            <p className="mx-auto mt-1.5 max-w-md text-sm leading-6 text-muted">
              Run a scan and every secret, vulnerability and logic flag shows up here,
              ready to pick for the protection pass.
            </p>
            <p className="mt-4 flex justify-center">
              <PrimaryButton onClick={onRunScan}>
                <Icon name="scan" size={16} />
                Run a scan
              </PrimaryButton>
            </p>
          </div>
        </section>
      ) : (
        <>
          {toolsNote !== null && (
            <p
              role="status"
              className="flex items-start gap-2.5 rounded-lg bg-warningdim px-4 py-3 text-sm text-warning"
            >
              <Icon name="alert" size={16} className="mt-0.5 shrink-0" />
              <span>{toolsNote}</span>
            </p>
          )}

          {scanNotice !== null && (
            <p
              role="status"
              className="flex items-start gap-2.5 rounded-lg bg-raised px-4 py-3 text-sm text-muted"
            >
              <Icon name="file" size={16} className="mt-0.5 shrink-0" />
              <span>{scanNotice}</span>
            </p>
          )}

          {findings.length === 0 ? (
            <section
              aria-label="Findings"
              className="rounded-[20px] bg-panel p-5"
            >
              <h2 className="text-base font-medium">No findings</h2>
              <p className="mt-1.5 text-sm leading-6 text-muted">
                {toolsNote !== null
                  ? 'No findings were reported, but the scan was incomplete.'
                  : 'This project is clear to ship.'}
              </p>
            </section>
          ) : (
            <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <ul className="flex flex-wrap items-center gap-x-4 gap-y-1" aria-label="Legend">
              {legend.map((tier) => (
                <li
                  key={tier}
                  className="flex items-center gap-1.5 text-xs text-muted"
                >
                  <span
                    aria-hidden="true"
                    className={`size-2 rounded-full ${LEGEND_BY_TIER[tier].dotClass}`}
                  />
                  {LEGEND_BY_TIER[tier].label}
                </li>
              ))}
            </ul>
            <div className="flex items-center gap-4">
              <p className="text-sm text-muted tabular-nums" aria-live="polite">
                {selectedCount} of {findings.length} selected
              </p>
              <button
                type="button"
                onClick={onSelectAll}
                disabled={selectedCount === findings.length}
                className="text-sm text-muted transition-colors hover:text-white disabled:cursor-default disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-white"
              >
                Select all
              </button>
              <button
                type="button"
                onClick={onClearSelection}
                disabled={selectedCount === 0}
                className="text-sm text-muted transition-colors hover:text-white disabled:cursor-default disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-white"
              >
                Clear
              </button>
            </div>
          </div>

          <section
            aria-label="Findings"
            className="divide-y divide-line/60 overflow-hidden rounded-[20px] bg-panel"
          >
            {orderedFindings.map((finding) => (
              <FindingRow
                key={finding.id}
                finding={finding}
                selected={selectedIds.has(finding.id)}
                onToggle={onToggle}
              />
            ))}
          </section>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted tabular-nums" aria-live="polite">
              {selectedCount} selected for the protection pass.
            </p>
            {selectedCount > 0 && onProtect !== undefined ? (
              <PrimaryButton onClick={onProtect}>
                <Icon name="shieldCheck" size={16} />
                Protect selected
              </PrimaryButton>
            ) : (
              <button
                type="button"
                disabled
                aria-disabled="true"
                className="inline-flex h-9 cursor-not-allowed items-center gap-2 rounded-full border border-line px-4 text-sm text-muted"
              >
                <Icon name="shieldCheck" size={16} />
                Protect selected
              </button>
            )}
          </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
