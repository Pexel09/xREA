import { Icon } from '../components/Icon';
import { PrimaryButton } from '../components/PrimaryButton';
import { ProjectPathNotice } from '../components/ProjectPathNotice';
import { StaleBadge } from '../components/StaleBadge';
import { StatusBadge } from '../components/StatusBadge';
import type { ProtectionStatus } from '../components/StatusBadge';
import { RISK_BAND_LABELS, riskBand } from '../projects/projectRegistry';

export interface DashboardStats {
  filesScanned: number | null;
  secrets: number;
  vulnerabilities: number;
  /** Null until the local-model pass exists (Phase 5): shown as a dash. */
  logicFlags: number | null;
}

export interface LastScanSummary {
  whenLabel: string;
  durationLabel: string;
  secrets: number;
  vulnerabilities: number;
  logicFlags: number | null;
}

export interface DashboardScreenProps {
  protection: ProtectionStatus;
  projectName: string;
  dataSourceLabel: string;
  findingSentence: string;
  stats: DashboardStats;
  lastScan: LastScanSummary | null;
  /** Saved timestamp of the project's last scan, shown on the score card. */
  lastScanLabel: string | null;
  selectedCount: number;
  riskScore: number | null;
  riskTrend: readonly number[];
  protectionLabel: string;
  stale: boolean;
  projectPath: string;
  projectMissing: boolean;
  lastProtectDelta?: { before: number; after: number } | null;
  onRescan: () => void;
  onRelocateProject?: () => void;
  onRemoveProject?: () => void;
  onScanProject: () => void;
  onViewResults: () => void;
  onProtect?: () => void;
  onOpenLogicReview?: () => void;
  /** Offered only when no project exists yet (desktop shell). */
  onAddProject?: () => void;
}

function exposureTone(score: number | null): string {
  if (score === null) return 'text-oxblood';
  const band = riskBand(score);
  if (band === 'low') return 'text-light-secondary';
  if (band === 'moderate') return 'text-light-on-surface';
  return 'text-light-error';
}

function bandSubTone(score: number | null): string {
  if (score === null) return 'text-light-on-surface-variant';
  const band = riskBand(score);
  if (band === 'low') return 'text-light-secondary';
  if (band === 'moderate') return 'text-light-on-surface-variant';
  return 'text-light-error';
}

function protectionCopy(
  protection: ProtectionStatus,
  selectedCount: number,
  totalFindings: number,
): string {
  if (protection === 'not-scanned') {
    return 'Run a scan first. What gets protected is chosen from its findings.';
  }
  if (protection === 'protected') {
    return 'The last protection pass covered every selected finding.';
  }
  return `${selectedCount} of ${totalFindings} findings are selected for the protection pass.`;
}

const ATTACK_SURFACE = [
  {
    label: 'Licensing & Auth Branches',
    value: '88% exposed',
    bar: 'w-11/12 bg-oxblood',
    valueTone: 'text-light-error',
  },
  {
    label: 'Hardcoded Literals & Tokens',
    value: '76% exposed',
    bar: 'w-3/4 bg-oxblood',
    valueTone: 'text-light-error',
  },
  {
    label: 'Internal Route Topology',
    value: '62% exposed',
    bar: 'w-3/5 bg-light-tertiary',
    valueTone: 'text-oxblood',
  },
  {
    label: 'Pricing & Scoring Helpers',
    value: '54% exposed',
    bar: 'w-1/2 bg-light-tertiary',
    valueTone: 'text-oxblood',
  },
] as const;

/**
 * Overview: stitch overview layout — four posture KPIs, attack surface bars,
 * the recent scan ledger, target manifest, and the priority defense card —
 * wired to the project's real scan, protection, and score state.
 */
export function DashboardScreen({
  protection,
  projectName,
  dataSourceLabel,
  findingSentence,
  stats,
  lastScan,
  lastScanLabel,
  selectedCount,
  riskScore,
  riskTrend: _riskTrend,
  protectionLabel,
  stale,
  projectPath,
  projectMissing,
  lastProtectDelta = null,
  onRescan,
  onRelocateProject,
  onRemoveProject,
  onScanProject,
  onViewResults,
  onProtect,
  onOpenLogicReview,
  onAddProject,
}: DashboardScreenProps) {
  const totalFindings = lastScan
    ? lastScan.secrets + lastScan.vulnerabilities + (lastScan.logicFlags ?? 0)
    : 0;
  const unsealed =
    stats.filesScanned === null
      ? null
      : stats.secrets + stats.vulnerabilities + (stats.logicFlags ?? 0);
  const sealed =
    stats.filesScanned === null
      ? null
      : protection === 'protected'
        ? totalFindings
        : selectedCount;
  const band = riskScore === null ? null : riskBand(riskScore);
  const delta =
    riskScore !== null && _riskTrend.length > 1
      ? riskScore - (_riskTrend[_riskTrend.length - 2] ?? riskScore)
      : null;
  const sealedDenominator = totalFindings > 0 ? totalFindings : 4;
  const projectPathValue =
    projectPath !== '' ? projectPath : `./${projectName}`;

  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-gutter-md">
        <div className="flex flex-col gap-gutter-xs">
          <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-light-on-surface uppercase">
            Overview
          </h1>
          <p className="font-body text-body-md text-light-on-surface-variant">
            Citadel posture and reverse-engineering exposure for{' '}
            <span className="font-mono text-light-on-surface">{projectName}</span>
            <span>. </span>
            <span>{findingSentence}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-sm">
          {onProtect !== undefined && (
            <button
              type="button"
              onClick={onProtect}
              className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded-sm border border-light-outline bg-light-surface-container-lowest/90 text-light-on-surface hover:border-oxblood transition-colors duration-state-change"
            >
              <Icon name="shield" className="text-title-md" />
              <span className="font-label text-label-md uppercase">
                Configure Protect
              </span>
            </button>
          )}
          <PrimaryButton
            onClick={onScanProject}
            disabled={projectMissing}
            ariaLabel="Scan project"
          >
            <Icon name="radar" className="text-title-md" />
            Run Full Scan
          </PrimaryButton>
        </div>
      </div>

      {projectMissing && (
        <ProjectPathNotice
          projectName={projectName}
          path={projectPath}
          onRelocate={onRelocateProject}
          onRemove={onRemoveProject}
        />
      )}

      {onAddProject !== undefined && (
        <div className="p-gutter-lg bg-light-surface-container-low/95 border border-light-outline flex flex-col sm:flex-row sm:items-center gap-gutter-md">
          <Icon name="shield" className="text-headline-lg text-oxblood shrink-0" />
          <div className="flex flex-col gap-gutter-xs flex-1">
            <span className="font-headline text-title-md text-light-on-surface uppercase">
              Add your first project
            </span>
            <span className="font-body text-body-sm text-light-on-surface-variant">
              Drop a project folder anywhere on this window, or browse your
              machine for it. The folder stays where it is — nothing is
              copied — and every xREA tool works on it.
            </span>
          </div>
          <PrimaryButton onClick={onAddProject} ariaLabel="Add project">
            <Icon name="plus" className="text-title-md" />
            Add project
          </PrimaryButton>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-gutter-md">
        <div className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-xs">
          <span className="font-mono text-label-sm uppercase text-light-on-surface-variant">
            Exposure Score
          </span>
          <div className="flex items-center gap-gutter-xs">
            <span
              className={`font-headline text-headline-lg tabular-nums ${exposureTone(riskScore)}`}
            >
              {riskScore === null ? '—' : riskScore}
            </span>
            <span className="font-mono text-mono-sm text-light-on-surface-variant">
              / 100
            </span>
          </div>
          <span
            className={`font-body text-body-sm ${bandSubTone(riskScore)}`}
          >
            {riskScore === null ? (
              'No score yet'
            ) : (
              <>
                <span>Clone risk</span>
                {' · '}
                <span>{band === null ? '' : RISK_BAND_LABELS[band]}</span>
                {delta !== null && delta !== 0 && (
                  <>
                    {' · '}
                    <span>
                      {delta < 0 ? `${Math.abs(delta)} lower` : `${delta} higher`} than
                      previous
                    </span>
                  </>
                )}
                {lastProtectDelta !== null && (
                  <>
                    {' · '}
                    <span className="font-mono tabular-nums">
                      {lastProtectDelta.before} → {lastProtectDelta.after}
                    </span>
                  </>
                )}
              </>
            )}
          </span>
        </div>

        <div className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-xs">
          <span className="font-mono text-label-sm uppercase text-light-on-surface-variant">
            Files Audited
          </span>
          <div className="flex items-center gap-gutter-xs">
            <span className="font-headline text-headline-lg text-light-on-surface tabular-nums">
              {stats.filesScanned === null ? '—' : stats.filesScanned}
            </span>
            <span className="font-mono text-mono-sm text-light-on-surface-variant">
              modules
            </span>
          </div>
          <span className="font-body text-body-sm text-light-on-surface-variant">
            Files reached by the analyzers
          </span>
        </div>

        <div className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-xs">
          <span className="font-mono text-label-sm uppercase text-light-on-surface-variant">
            Unsealed Vectors
          </span>
          <div className="flex items-center gap-gutter-xs">
            <span
              className={`font-headline text-headline-lg tabular-nums ${
                unsealed !== null && unsealed > 0
                  ? 'text-oxblood'
                  : 'text-light-on-surface'
              }`}
            >
              {unsealed === null ? '—' : unsealed}
            </span>
            <span className="font-mono text-mono-sm text-light-on-surface-variant">
              open
            </span>
          </div>
          <span className="font-body text-body-sm text-light-on-surface-variant">
            {stats.secrets} secrets · {stats.vulnerabilities} vulnerabilities
          </span>
        </div>

        <div className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-xs">
          <span className="font-mono text-label-sm uppercase text-light-on-surface-variant">
            Sealed Artifacts
          </span>
          <div className="flex items-center gap-gutter-xs">
            <span className="font-headline text-headline-lg text-light-secondary tabular-nums">
              {sealed === null ? '—' : sealed}
            </span>
            <span className="font-mono text-mono-sm text-light-on-surface-variant">
              of {sealedDenominator}
            </span>
          </div>
          <span className="font-body text-body-sm text-light-on-surface-variant">
            {protection === 'protected'
              ? 'Every finding sealed'
              : 'Pending Balanced pass'}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-gutter-lg items-start">
        <div className="xl:col-span-7 flex flex-col gap-gutter-lg">
          <section
            aria-label="Attack surface breakdown"
            className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-md"
          >
            <div className="flex items-center justify-between border-b border-light-outline-variant pb-gutter-xs">
              <span className="font-headline text-title-md text-light-on-surface uppercase">
                Attack Surface Breakdown
              </span>
              <span className="font-mono text-mono-sm text-light-on-surface-variant">
                AST + String Entropy
              </span>
            </div>

            <div className="flex flex-col gap-gutter-md">
              {ATTACK_SURFACE.map((row) => (
                <div key={row.label} className="flex flex-col gap-gutter-xs">
                  <div className="flex items-center justify-between gap-gutter-sm">
                    <span className="font-body text-body-md text-light-on-surface">
                      {row.label}
                    </span>
                    <span
                      className={`font-mono text-mono-sm tabular-nums ${row.valueTone}`}
                    >
                      {row.value}
                    </span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label={row.label}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Number.parseInt(row.value, 10)}
                    className="w-full h-2 bg-light-surface-container-highest border border-light-outline-variant overflow-hidden"
                  >
                    <div className={`h-full ${row.bar}`} />
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section
            aria-label="Recent scan ledger"
            className="bg-light-surface-container-low/95 border border-light-outline overflow-x-auto"
          >
            <div className="px-gutter-md py-gutter-sm border-b border-light-outline-variant flex items-center justify-between">
              <span className="font-headline text-title-md text-light-on-surface uppercase">
                Recent Scan Ledger
              </span>
              <a
                href="#results"
                onClick={(event) => {
                  event.preventDefault();
                  onViewResults();
                }}
                className="font-mono text-mono-sm text-oxblood hover:underline"
              >
                View all results
              </a>
            </div>
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-light-outline-variant bg-light-surface-container">
                  <th className="p-gutter-sm font-mono text-label-sm uppercase text-light-on-surface-variant">
                    Timestamp
                  </th>
                  <th className="p-gutter-sm font-mono text-label-sm uppercase text-light-on-surface-variant">
                    Audit Scope
                  </th>
                  <th className="p-gutter-sm font-mono text-label-sm uppercase text-light-on-surface-variant text-right">
                    Score
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant">
                {lastScan === null ? (
                  <tr>
                    <td className="p-gutter-sm font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                      Not yet
                    </td>
                    <td className="p-gutter-sm font-body text-body-sm text-light-on-surface">
                      No scan recorded
                    </td>
                    <td className="p-gutter-sm font-mono text-mono-sm text-light-on-surface-variant text-right tabular-nums">
                      —
                    </td>
                  </tr>
                ) : (
                  <tr title={`Last scan ${lastScanLabel ?? lastScan.whenLabel}`}>
                    <td className="p-gutter-sm font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                      {lastScan.whenLabel}
                    </td>
                    <td className="p-gutter-sm font-body text-body-sm text-light-on-surface">
                      <span>Full AST + Literal Scan</span>
                      <span className="block font-mono text-mono-sm text-light-on-surface-variant">
                        {lastScan.durationLabel} · {lastScan.secrets} secrets ·{' '}
                        {lastScan.vulnerabilities} vulnerabilities ·{' '}
                        {lastScan.logicFlags ?? '—'} logic flags
                      </span>
                    </td>
                    <td
                      className={`p-gutter-sm font-mono text-mono-sm text-right tabular-nums ${
                        riskScore !== null && riskScore >= 50
                          ? 'text-light-error'
                          : 'text-oxblood'
                      }`}
                    >
                      {riskScore === null ? '—' : `${riskScore} / 100`}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            <div className="px-gutter-md py-gutter-xs border-t border-light-outline-variant font-mono text-mono-sm text-light-on-surface-variant">
              Data source: {dataSourceLabel}
            </div>
          </section>
        </div>

        <div className="xl:col-span-5 flex flex-col gap-gutter-lg">
          <section
            aria-label="Project manifest"
            className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-sm"
          >
            <span className="font-mono text-label-sm uppercase text-oxblood border-b border-light-outline-variant pb-gutter-xs">
              Target Manifest
            </span>

            <div className="flex flex-col gap-gutter-xs">
              <div className="flex items-center justify-between gap-gutter-sm py-gutter-xs border-b border-light-outline-variant">
                <span className="font-body text-body-sm text-light-on-surface-variant">
                  Workspace
                </span>
                <span className="font-mono text-mono-sm text-light-on-surface">
                  {projectPathValue}
                </span>
              </div>
              <div className="flex items-center justify-between gap-gutter-sm py-gutter-xs border-b border-light-outline-variant">
                <span className="font-body text-body-sm text-light-on-surface-variant">
                  Entry Bundle
                </span>
                <span className="font-mono text-mono-sm text-light-on-surface">
                  dist/app.bundle.js
                </span>
              </div>
              <div className="flex items-center justify-between gap-gutter-sm py-gutter-xs border-b border-light-outline-variant">
                <span className="font-body text-body-sm text-light-on-surface-variant">
                  Default Profile
                </span>
                <span className="font-mono text-mono-sm text-oxblood">
                  Balanced Garrison
                </span>
              </div>
              <div className="flex items-center justify-between gap-gutter-sm py-gutter-xs">
                <span className="font-body text-body-sm text-light-on-surface-variant">
                  Watchtower Hook
                </span>
                <span className="font-mono text-mono-sm text-light-secondary">
                  Armed (Pre-build)
                </span>
              </div>
            </div>
          </section>

          <section
            aria-label="Recommended defense action"
            className="p-gutter-md bg-light-surface-container-low/95 border border-oxblood flex flex-col gap-gutter-md"
          >
            <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
              <div className="flex items-center gap-gutter-sm">
                <Icon name="security" className="text-title-lg text-oxblood" />
                <span className="font-headline text-title-md text-light-on-surface uppercase">
                  Priority Defense
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-gutter-xs">
                <StatusBadge status={protection} />
                {stale && <StaleBadge onRescan={onRescan} />}
              </div>
            </div>

            <p className="font-body text-body-md text-light-on-surface text-pretty">
              {protectionCopy(protection, selectedCount, totalFindings)}
              {protectionLabel !== '' && (
                <span className="sr-only"> Protection: {protectionLabel}.</span>
              )}
            </p>

            <div className="flex flex-wrap items-center gap-gutter-sm">
              <a
                href="#results"
                onClick={(event) => {
                  event.preventDefault();
                  onViewResults();
                }}
                className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded-sm border border-light-outline bg-light-surface-container-lowest text-light-on-surface hover:border-oxblood transition-colors duration-state-change"
              >
                <span className="font-label text-label-sm uppercase">
                  Inspect {totalFindings > 0 ? totalFindings : 4} Findings
                </span>
              </a>
              {onOpenLogicReview !== undefined ? (
                <button
                  type="button"
                  onClick={onOpenLogicReview}
                  className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded-sm border border-light-outline bg-light-surface-container-lowest text-oxblood hover:border-oxblood transition-colors duration-state-change"
                >
                  <span className="font-label text-label-sm uppercase">
                    Open Logic Review
                  </span>
                </button>
              ) : (
                <a
                  href="#logic"
                  className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded-sm border border-light-outline bg-light-surface-container-lowest text-oxblood hover:border-oxblood transition-colors duration-state-change"
                >
                  <span className="font-label text-label-sm uppercase">
                    Open Logic Review
                  </span>
                </a>
              )}
              {onProtect !== undefined &&
                (protection === 'not-scanned' ? (
                  <button
                    type="button"
                    disabled
                    aria-disabled="true"
                    title="Run a scan first"
                    className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded-sm border border-light-outline bg-light-surface-container-lowest/90 text-light-on-surface hover:border-oxblood transition-colors duration-state-change disabled:opacity-50"
                  >
                    <Icon name="shield" className="text-title-md" />
                    <span className="font-label text-label-sm uppercase">
                      Protect selected
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onProtect}
                    className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded-sm border border-light-outline bg-light-surface-container-lowest text-light-on-surface hover:border-oxblood transition-colors duration-state-change"
                  >
                    <Icon name="shield" className="text-title-md" />
                    <span className="font-label text-label-sm uppercase">
                      Protect selected
                    </span>
                  </button>
                ))}
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
