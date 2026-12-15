import { FindingRow } from '../components/FindingRow';
import { Icon } from '../components/Icon';
import type { FixPromptSource } from '../bridge/fixPromptClient';
import { PrimaryButton } from '../components/PrimaryButton';
import { RISK_TIERS, countFindingTiers, sortFindingViews } from '../results/findingView';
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
  /** Loads (and caches) template fix prompts for expanded findings. */
  fixPromptSource?: FixPromptSource;
  /** Preview the stitch empty state even when a scan has findings. */
  previewEmpty?: boolean;
}

const LEGEND_BY_TIER: Record<RiskTier, { label: string; dotClass: string }> = {
  critical: { label: 'Critical', dotClass: 'bg-light-error' },
  high: { label: 'High', dotClass: 'bg-oxblood' },
  medium: { label: 'Medium', dotClass: 'bg-light-tertiary' },
  low: { label: 'Low', dotClass: 'bg-light-outline' },
};

const TIER_EXPOSURE_WEIGHT: Record<RiskTier, number> = {
  critical: 25,
  high: 15,
  medium: 8,
  low: 3,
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
  fixPromptSource,
  previewEmpty = false,
}: ResultsScreenProps) {
  const orderedFindings = sortFindingViews(findings);
  const selectedCount = findings.filter((finding) =>
    selectedIds.has(finding.id),
  ).length;
  const allSelected =
    findings.length > 0 && findings.every((finding) => selectedIds.has(finding.id));
  const tierCounts = countFindingTiers(findings);
  const exposureScore =
    findings.length === 0
      ? 0
      : Math.min(
          100,
          Math.max(
            1,
            Math.round(
              findings.reduce(
                (total, finding) => total + TIER_EXPOSURE_WEIGHT[finding.riskTier],
                0,
              ),
            ),
          ),
        );
  const exposureNote =
    findings.length === 0
      ? 'No exposed logic detected'
      : exposureScore >= 75
        ? 'High reconstruction risk'
        : exposureScore >= 50
          ? 'Moderate reconstruction risk'
          : exposureNoteLow(exposureScore);
  const exposureNoteTone =
    exposureScore >= 75 ? 'text-light-error' : 'text-light-secondary';
  const legend = RISK_TIERS.filter((tier) =>
    findings.some((finding) => finding.riskTier === tier),
  );
  const showEmpty = previewEmpty || (!hasScanned && findings.length === 0);

  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-gutter-md">
        <div className="flex flex-col gap-gutter-xs">
          <h1
            data-design-text-token="headline-lg"
            className="font-headline text-headline-lg-mobile md:text-headline-lg text-light-on-surface uppercase"
          >
            Results
          </h1>
          <p
            data-design-text-token="body-md"
            className="font-body text-body-md text-light-on-surface-variant"
          >
            Findings from the last scan of{' '}
            <span className="font-mono text-light-on-surface">{projectName}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-sm">
          <button
            type="button"
            onClick={onRunScan}
            data-component-id="button-secondary"
            data-component-type="button"
            data-component-variant="secondary"
            className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded-sm border border-light-outline bg-light-surface-container-lowest/90 text-light-on-surface hover:border-oxblood transition-colors duration-state-change"
          >
            <Icon name="radar" className="text-title-md" />
            <span data-design-text-token="label-md" className="font-label text-label-md uppercase">
              Re-Scan
            </span>
          </button>

          <PrimaryButton
            onClick={onProtect ?? (() => undefined)}
            disabled={selectedCount === 0 || onProtect === undefined}
            ariaLabel="Protect selected"
          >
            <Icon name="shield" className="text-title-md" />
            {`Protect Selected (${selectedCount})`}
          </PrimaryButton>
        </div>
      </div>

      {showEmpty ? (
        <div
          id="empty-view"
          className="flex-1 flex items-center justify-center border border-light-outline bg-light-surface-container-low/95 p-gutter-xl min-h-[380px]"
        >
          <div className="max-w-md text-center flex flex-col items-center gap-gutter-md">
            <div className="w-12 h-12 rounded-sm bg-light-surface-container-highest border border-oxblood flex items-center justify-center text-oxblood">
              <Icon name="description" className="text-headline-md" />
            </div>
            <div className="flex flex-col gap-gutter-xs">
              <h2
                data-design-text-token="title-lg"
                className="font-headline text-title-lg text-light-on-surface uppercase"
              >
                No results yet
              </h2>
              <p
                data-design-text-token="body-md"
                className="font-body text-body-md text-light-on-surface-variant"
              >
                Run a scan on{' '}
                <span className="font-mono text-light-on-surface">{projectName}</span> to
                inspect exposed logic, literals, and decompilation risk.
              </p>
            </div>
            <PrimaryButton onClick={onRunScan}>
              <Icon name="radar" className="text-title-md" />
              Run a scan
            </PrimaryButton>
          </div>
        </div>
      ) : (
        <>
          {toolsNote !== null && (
            <p
              role="status"
              className="p-gutter-md bg-light-surface-container-highest border border-oxblood font-body text-body-sm text-light-on-surface"
            >
              {toolsNote}
            </p>
          )}

          {scanNotice !== null && (
            <p
              role="status"
              className="p-gutter-md bg-light-surface-container-highest border border-oxblood font-body text-body-sm text-light-on-surface"
            >
              {scanNotice}
            </p>
          )}

          {findings.length === 0 ? (
            <section
              aria-label="Findings"
              className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col items-center text-center gap-gutter-md p-gutter-xl"
            >
              <div className="w-12 h-12 rounded-sm bg-light-secondary-container border border-light-secondary flex items-center justify-center text-light-secondary">
                <Icon name="verifiedUser" className="text-headline-md" />
              </div>
              <h2 className="font-headline text-title-lg text-light-on-surface uppercase text-center">
                No findings
              </h2>
              <p className="font-body text-body-md text-light-on-surface-variant">
                {toolsNote !== null
                  ? 'No findings were reported, but the scan was incomplete.'
                  : 'This project is clear to ship.'}
              </p>
            </section>
          ) : (
            <div id="populated-view" className="flex flex-col gap-gutter-lg">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-gutter-md">
                <div className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-xs">
                  <span
                    data-design-text-token="label-sm"
                    className="font-mono text-label-sm uppercase text-light-on-surface-variant"
                  >
                    Exposure Score
                  </span>
                  <div className="flex items-center gap-gutter-xs">
                    <span
                      id="main-exposure-score"
                      data-design-text-token="headline-lg"
                      className="font-headline text-headline-lg text-oxblood tabular-nums"
                    >
                      {exposureScore}
                    </span>
                    <span
                      data-design-text-token="mono-sm"
                      className="font-mono text-mono-sm text-light-on-surface-variant"
                    >
                      / 100
                    </span>
                  </div>
                  <span
                    id="main-exposure-note"
                    data-design-text-token="body-sm"
                    className={`font-body text-body-sm ${exposureNoteTone}`}
                  >
                    {exposureNote}
                  </span>
                </div>

                <div className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-xs">
                  <span
                    data-design-text-token="label-sm"
                    className="font-mono text-label-sm uppercase text-light-on-surface-variant"
                  >
                    Flagged Artifacts
                  </span>
                  <div className="flex items-center gap-gutter-xs">
                    <span
                      id="flagged-count"
                      data-design-text-token="headline-lg"
                      className="font-headline text-headline-lg text-light-on-surface tabular-nums"
                    >
                      {findings.length}
                    </span>
                    <span
                      data-design-text-token="mono-sm"
                      className="font-mono text-mono-sm text-light-on-surface-variant"
                    >
                      findings
                    </span>
                  </div>
                  <span
                    data-design-text-token="body-sm"
                    className="font-body text-body-sm text-light-on-surface-variant"
                  >
                    {tierCounts.critical} Critical · {tierCounts.high} High
                  </span>
                </div>

                <div className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-xs">
                  <span
                    data-design-text-token="label-sm"
                    className="font-mono text-label-sm uppercase text-light-on-surface-variant"
                  >
                    Protection Pass
                  </span>
                  <div className="flex items-center gap-gutter-xs">
                    <span
                      id="selected-count-stat"
                      data-design-text-token="headline-lg"
                      className="font-headline text-headline-lg text-oxblood tabular-nums"
                    >
                      {selectedCount}
                    </span>
                    <span
                      data-design-text-token="mono-sm"
                      className="font-mono text-mono-sm text-light-on-surface-variant"
                    >
                      queued
                    </span>
                  </div>
                  <span
                    data-design-text-token="body-sm"
                    className="font-body text-body-sm text-light-on-surface-variant"
                  >
                    Selective CFG + literal seal
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-gutter-md">
                <ul className="flex flex-wrap items-center gap-gutter-md" aria-label="Legend">
                  {legend.map((tier) => (
                    <li
                      key={tier}
                      className="flex items-center gap-gutter-xs font-mono text-label-sm uppercase text-light-on-surface-variant"
                    >
                      <span
                        aria-hidden="true"
                        className={`w-2 h-2 rounded-full ${LEGEND_BY_TIER[tier].dotClass}`}
                      />
                      {LEGEND_BY_TIER[tier].label}
                    </li>
                  ))}
                </ul>
                <div className="flex flex-wrap items-center gap-gutter-sm">
                  <span
                    aria-live="polite"
                    className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums"
                  >
                    {selectedCount} of {findings.length} selected
                  </span>
                  <button
                    type="button"
                    onClick={onSelectAll}
                    disabled={allSelected}
                    className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm border border-light-outline bg-light-surface-container-lowest text-light-on-surface-variant hover:text-light-on-surface hover:border-oxblood transition-colors duration-state-change font-mono text-label-sm uppercase disabled:opacity-40 disabled:pointer-events-none"
                  >
                    Select all
                  </button>
                  <button
                    type="button"
                    onClick={onClearSelection}
                    disabled={selectedCount === 0}
                    className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm border border-light-outline bg-light-surface-container-lowest text-light-on-surface-variant hover:text-light-on-surface hover:border-oxblood transition-colors duration-state-change font-mono text-label-sm uppercase disabled:opacity-40 disabled:pointer-events-none"
                  >
                    Clear
                  </button>
                </div>
              </div>

              <section aria-label="Findings">
                <div className="border border-light-outline bg-light-surface-container-low/95 overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-light-outline bg-light-surface-container">
                        <th className="p-gutter-md w-10">
                          <input
                            id="select-all-findings"
                            type="checkbox"
                            checked={allSelected}
                            aria-label="Select all findings"
                            className="rounded-sm bg-light-surface-container-lowest border-light-outline text-oxblood focus:ring-oxblood"
                            onChange={(event) =>
                              event.target.checked ? onSelectAll() : onClearSelection()
                            }
                          />
                        </th>
                        <th className="p-gutter-md font-mono text-label-sm uppercase text-light-on-surface-variant">
                          Severity
                        </th>
                        <th className="p-gutter-md font-mono text-label-sm uppercase text-light-on-surface-variant">
                          Finding &amp; Evidence
                        </th>
                        <th className="p-gutter-md font-mono text-label-sm uppercase text-light-on-surface-variant">
                          Location
                        </th>
                        <th className="p-gutter-md font-mono text-label-sm uppercase text-light-on-surface-variant text-right">
                          Status
                        </th>
                      </tr>
                    </thead>
                    <tbody
                      className="divide-y divide-light-outline-variant"
                      id="findings-tbody"
                    >
                      {orderedFindings.map((finding) => (
                        <FindingRow
                          key={finding.id}
                          finding={finding}
                          selected={selectedIds.has(finding.id)}
                          onToggle={onToggle}
                          fixPromptSource={fixPromptSource}
                        />
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <div className="flex flex-wrap items-center justify-between gap-gutter-md">
                <span
                  aria-live="polite"
                  className="font-body text-body-sm text-light-on-surface-variant"
                >
                  {selectedCount} selected for the protection pass.
                </span>
              </div>
            </div>
          )}
        </>
      )}
    </>
  );
}

function exposureNoteLow(score: number): string {
  return score > 0 ? 'Low reconstruction risk' : 'No exposed logic detected';
}
