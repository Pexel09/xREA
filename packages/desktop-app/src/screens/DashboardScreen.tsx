import { Icon } from '../components/Icon';
import { KpiStrip } from '../components/KpiStrip';
import { PrimaryButton } from '../components/PrimaryButton';
import { ProjectPathNotice } from '../components/ProjectPathNotice';
import { RiskScoreCard } from '../components/RiskScoreCard';
import { ScanChecksPanel } from '../components/ScanChecksPanel';
import { StatusBadge } from '../components/StatusBadge';
import type { ProtectionStatus } from '../components/StatusBadge';
import type { KpiTone } from '../components/KpiStrip';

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
}

function countTone(count: number, tone: KpiTone): KpiTone {
  return count > 0 ? tone : 'ink';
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

/**
 * Overview: "Is this project safe to ship?" — the finding sentence leads,
 * the Scan action sits beside it, and every figure is derived from the
 * scan data (a dash until the first scan runs).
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
  riskTrend,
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
}: DashboardScreenProps) {
  const totalFindings = lastScan
    ? lastScan.secrets + lastScan.vulnerabilities + (lastScan.logicFlags ?? 0)
    : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-xl leading-7 font-semibold">Overview</h1>
          <p className="mt-1 max-w-xl text-sm text-muted">{findingSentence}</p>
        </div>
        <PrimaryButton onClick={onScanProject} disabled={projectMissing}>
          <Icon name="scan" size={16} />
          Scan project
        </PrimaryButton>
      </div>

      {projectMissing && (
        <ProjectPathNotice
          projectName={projectName}
          path={projectPath}
          onRelocate={onRelocateProject}
          onRemove={onRemoveProject}
        />
      )}

      <RiskScoreCard
        score={riskScore}
        trend={riskTrend}
        lastScanLabel={lastScanLabel}
        protectionLabel={protectionLabel}
        stale={stale}
        onRescan={onRescan}
        lastProtectDelta={lastProtectDelta}
      />

      <KpiStrip
        items={[
          {
            label: 'Files scanned',
            value: stats.filesScanned === null ? '—' : String(stats.filesScanned),
          },
          {
            label: 'Secrets',
            value: stats.filesScanned === null ? '—' : String(stats.secrets),
            tone: countTone(stats.secrets, 'negative'),
          },
          {
            label: 'Vulnerabilities',
            value: stats.filesScanned === null ? '—' : String(stats.vulnerabilities),
            tone: countTone(stats.vulnerabilities, 'warning'),
          },
          {
            label: 'Logic flags',
            value:
              stats.filesScanned === null || stats.logicFlags === null
                ? '—'
                : String(stats.logicFlags),
            tone: countTone(stats.logicFlags ?? 0, 'notice'),
          },
        ]}
      />

      <div className="grid items-start gap-6 lg:grid-cols-3">
        <section
          aria-labelledby="last-scan-heading"
          className="rounded-[20px] bg-panel p-5 lg:col-span-2"
        >
          <div className="flex items-center justify-between gap-4">
            <h2 id="last-scan-heading" className="text-base font-medium">
              Last scan
            </h2>
            {lastScan !== null && (
              <button
                type="button"
                onClick={onViewResults}
                className="text-sm text-muted transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-white"
              >
                View results
              </button>
            )}
          </div>

          {lastScan === null ? (
            <>
              <dl className="mt-3">
                <div className="flex items-baseline justify-between gap-4 border-b border-line/60 py-2.5">
                  <dt className="text-sm text-muted">Project</dt>
                  <dd className="text-sm">{projectName}</dd>
                </div>
                <div className="flex items-baseline justify-between gap-4 border-b border-line/60 py-2.5">
                  <dt className="text-sm text-muted">Analyzers</dt>
                  <dd className="text-sm">gitleaks · semgrep</dd>
                </div>
                <div className="flex items-baseline justify-between gap-4 py-2.5">
                  <dt className="text-sm text-muted">Data source</dt>
                  <dd className="text-sm text-faint">{dataSourceLabel}</dd>
                </div>
              </dl>
              <p className="pt-2 text-sm text-muted">
                No scan run yet. Run one and its findings land here.
              </p>
            </>
          ) : (
            <dl className="mt-3">
              <div className="flex items-baseline justify-between gap-4 border-b border-line/60 py-2.5">
                <dt className="text-sm text-muted">When</dt>
                <dd className="text-sm tabular-nums">{lastScan.whenLabel}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-4 border-b border-line/60 py-2.5">
                <dt className="text-sm text-muted">Duration</dt>
                <dd className="text-sm tabular-nums">{lastScan.durationLabel}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-4 border-b border-line/60 py-2.5">
                <dt className="text-sm text-muted">Secrets</dt>
                <dd className="text-sm font-medium text-negative tabular-nums">
                  {lastScan.secrets}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-4 border-b border-line/60 py-2.5">
                <dt className="text-sm text-muted">Vulnerabilities</dt>
                <dd className="text-sm font-medium text-warning tabular-nums">
                  {lastScan.vulnerabilities}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-4 py-2.5">
                <dt className="text-sm text-muted">Logic flags</dt>
                <dd className="text-sm font-medium text-notice tabular-nums">
                  {lastScan.logicFlags ?? '—'}
                </dd>
              </div>
            </dl>
          )}
        </section>

        <section
          aria-labelledby="protection-heading"
          className="rounded-[20px] bg-panel p-5"
        >
          <h2 id="protection-heading" className="text-base font-medium">
            Protection
          </h2>
          <p className="mt-3">
            <StatusBadge status={protection} />
          </p>
          <p className="mt-3 text-sm leading-6 text-muted">
            {protectionCopy(protection, selectedCount, totalFindings)}
          </p>
          {protection === 'not-scanned' || onProtect === undefined ? (
            <>
              <button
                type="button"
                disabled
                aria-disabled="true"
                title={
                  protection === 'not-scanned'
                    ? 'Run a scan first'
                    : 'Protection is not available here'
                }
                className="mt-4 inline-flex h-9 cursor-not-allowed items-center gap-2 rounded-full border border-line px-4 text-sm text-muted"
              >
                <Icon name="shieldCheck" size={16} />
                Protect selected
              </button>
              <p className="mt-2 text-xs text-faint">
                {protection === 'not-scanned'
                  ? 'Run a scan first.'
                  : 'Protection is not available here.'}
              </p>
            </>
          ) : (
            <p className="mt-4">
              <PrimaryButton onClick={onProtect}>
                <Icon name="shieldCheck" size={16} />
                Protect selected
              </PrimaryButton>
            </p>
          )}
        </section>
      </div>

      <ScanChecksPanel />
    </div>
  );
}
