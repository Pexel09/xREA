import { useEffect, useMemo, useRef, useState } from 'react';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { Sidebar } from './components/Sidebar';
import type { ScreenName } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import type { ProtectionStatus } from './components/StatusBadge';
import { useScan } from './hooks/useScan';
import { hasTauriInternals } from './bridge/appVersion';
import { countFindingViews } from './results/findingView';
import { MOCK_PROJECT_NAME } from './mock/mockData';
import { createLogicTransport } from './bridge/logicClient';
import { createPreviewTransport } from './bridge/previewClient';
import { createProtectTransport } from './bridge/protectClient';
import type { ProtectOutcome } from './bridge/protectClient';
import { createKeyStore } from './bridge/keyStore';
import { createReportTransport } from './bridge/reportClient';
import { defaultConsentStorage } from './llm/consent';
import type { LlmProviderId } from './llm/providers';
import {
  appendHistoryEntry,
  clearHistory,
  createRunId,
  loadHistory,
} from './history/runHistory';
import type { RunHistoryEntry } from './history/runHistory';
import { loadSettings, saveSettings } from './settings/settingsStore';
import type { DesktopSettings } from './settings/settingsStore';
import type { FindingView } from './results/findingView';
import { DashboardScreen } from './screens/DashboardScreen';
import { LogicReviewScreen } from './screens/LogicReviewScreen';
import { ProtectScreen } from './screens/ProtectScreen';
import { ReportsScreen } from './screens/ReportsScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { ResultsScreen } from './screens/ResultsScreen';
import { ScanScreen } from './screens/ScanScreen';

const SCREEN_LABELS: Record<ScreenName, string> = {
  overview: 'Overview',
  scan: 'Scan project',
  results: 'Results',
  logic: 'Logic review',
  protect: 'Protect',
  reports: 'Reports',
  settings: 'Settings',
};

function formatWhen(date: Date): string {
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  const time = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
  if (sameDay) {
    return `Today, ${time}`;
  }
  const day = new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
  }).format(date);
  return `${day}, ${time}`;
}

function formatDuration(durationMs: number | null): string {
  if (durationMs === null) return '—';
  if (durationMs < 1000) return `${durationMs} ms`;
  return `${(durationMs / 1000).toFixed(1)} seconds`;
}

function basenameOf(path: string): string {
  const normalized = path.replace(/\\/g, '/').replace(/\/+$/, '');
  const last = normalized.split('/').pop();
  return last !== undefined && last.length > 0 ? last : path;
}

function findingSentenceFor(
  status: 'idle' | 'running' | 'done' | 'error',
  secrets: number,
  total: number,
  isScanComplete: boolean = true,
): string {
  if (status === 'idle') {
    return 'Not scanned yet. Run a scan to see what would ship.';
  }
  if (status === 'running') {
    return total === 0
      ? 'Scan in progress. Nothing found yet.'
      : `Scan in progress. ${total} ${total === 1 ? 'finding' : 'findings'} so far.`;
  }
  if (status === 'error') {
    return 'The last scan could not start. Check the Scan screen for details.';
  }
  if (secrets > 0) {
    return `${secrets} ${secrets === 1 ? 'secret' : 'secrets'} would ship in the client bundle.`;
  }
  if (total > 0) {
    return `${total} ${total === 1 ? 'finding needs' : 'findings need'} a decision before this build ships.`;
  }
  if (!isScanComplete) {
    return 'No findings, but the scan was incomplete. Results may be incomplete.';
  }
  return 'Nothing found. This project is clear to ship.';
}

function mergeFindings(
  base: readonly FindingView[],
  extra: readonly FindingView[],
): FindingView[] {
  const seenIds = new Set<string>();
  const seenLogicKeys = new Set<string>();
  const merged: FindingView[] = [];
  for (const finding of [...base, ...extra]) {
    if (seenIds.has(finding.id)) continue;
    seenIds.add(finding.id);
    // Semantic dedupe applies only to logic-pass findings: distinct scan
    // findings (same file/line/title, different rule or column) must be
    // preserved so counts stay consistent with the results/protect pass.
    if (finding.category === 'logic') {
      const key = `${finding.file}|${finding.line}|${finding.column}|${finding.rule}|${finding.title}`;
      if (seenLogicKeys.has(key)) continue;
      seenLogicKeys.add(key);
    }
    merged.push(finding);
  }
  return merged;
}

function screenFromHash(): ScreenName {
  if (typeof window === 'undefined') return 'overview';
  const hash = window.location.hash.replace('#', '');
  return hash === 'scan' ||
    hash === 'results' ||
    hash === 'logic' ||
    hash === 'protect' ||
    hash === 'reports' ||
    hash === 'settings'
    ? hash
    : 'overview';
}

/**
 * App shell: sidebar + top bar frame, shared scan state, and the native
 * project picker. In the desktop app scans run through the compiled bridge
 * sidecar; in browser preview the same screens replay mock data.
 */
export function App() {
  const scan = useScan();
  const [previewTransport] = useState(() => createPreviewTransport());
  const [logicTransport] = useState(() => createLogicTransport());
  const [protectTransport] = useState(() => createProtectTransport());
  const [keyStore] = useState(() => createKeyStore());
  const [reportTransport] = useState(() => createReportTransport());
  const [storage] = useState(() => defaultConsentStorage());
  const [settings, setSettings] = useState<DesktopSettings>(() =>
    loadSettings(storage),
  );
  const [history, setHistory] = useState<RunHistoryEntry[]>(() =>
    loadHistory(storage),
  );
  const [extraFindings, setExtraFindings] = useState<FindingView[]>([]);
  const [logicRan, setLogicRan] = useState(false);
  const [screen, setScreen] = useState<ScreenName>(screenFromHash);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
  const [projectRoot, setProjectRoot] = useState<string | null>(null);
  const [projectName, setProjectName] = useState<string>(() =>
    typeof window !== 'undefined' && hasTauriInternals(window)
      ? 'sample-project'
      : MOCK_PROJECT_NAME,
  );
  const previousStatusRef = useRef(scan.status);

  const inTauri =
    typeof window !== 'undefined' && hasTauriInternals(window);

  const navigate = (next: ScreenName) => {
    setScreen(next);
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', `#${next}`);
    }
  };

  const recordEntry = (entry: RunHistoryEntry) => {
    setHistory(appendHistoryEntry(storage, entry));
  };

  useEffect(() => {
    if (scan.status === 'done' && previousStatusRef.current !== 'done') {
      setSelectedIds(new Set(scan.findings.map((finding) => finding.id)));

      const finishedAt = scan.finishedAt ?? new Date();
      const durationMs = scan.durationMs ?? 0;
      const scanCounts = countFindingViews(scan.findings);
      recordEntry({
        id: createRunId(),
        kind: 'scan',
        projectKey: projectRoot ?? scan.report?.root ?? 'sample-web-app',
        projectName:
          scan.report !== null ? basenameOf(scan.report.root) : projectName,
        startedAt: scan.report?.startedAt ?? new Date(finishedAt.getTime() - durationMs).toISOString(),
        finishedAt: finishedAt.toISOString(),
        durationMs,
        summary: {
          filesScanned: scan.report?.summary.filesScanned ?? scan.totalFiles,
          secrets: scanCounts.secrets,
          vulnerabilities: scanCounts.vulnerabilities,
          logicFlags: scan.report === null ? scanCounts.logicFlags : null,
        },
        findings: scan.findings,
        protection: null,
        providerId: null,
        modelId: null,
      });
    }
    previousStatusRef.current = scan.status;
    // recordEntry is stable enough via storage identity; projectName and
    // projectRoot are captured for the entry snapshot at completion time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scan.status, scan.findings, scan.report, scan.finishedAt, scan.durationMs, scan.totalFiles, projectName, projectRoot, storage]);

  useEffect(() => {
    if (scan.report !== null) {
      setProjectName(basenameOf(scan.report.root));
    }
  }, [scan.report]);

  const mergedFindings = useMemo(
    () => mergeFindings(scan.findings, extraFindings),
    [scan.findings, extraFindings],
  );
  const counts = useMemo(() => countFindingViews(mergedFindings), [mergedFindings]);
  const scanDone = scan.status === 'done';

  const toolsNote = useMemo(() => {
    if (scan.report === null) return null;
    const problems = scan.report.tools.filter((tool) => tool.status !== 'ok');
    if (problems.length === 0) return null;
    const parts = problems.map(
      (tool) => `${tool.tool} ${tool.status}${tool.message ? `: ${tool.message}` : ''}`,
    );
    return `Partial scan. ${parts.join(' ')} Results may be incomplete.`;
  }, [scan.report]);
  const scanComplete = toolsNote === null;

  // An incomplete scan with zero findings is not presented as clean or
  // protected: coverage problems mean findings could have been missed.
  const protection: ProtectionStatus = scanDone
    ? counts.total > 0 || !scanComplete
      ? 'at-risk'
      : 'protected'
    : 'not-scanned';

  const lastScan =
    scanDone && scan.finishedAt !== null
      ? {
          whenLabel: formatWhen(scan.finishedAt),
          durationLabel: formatDuration(scan.durationMs),
          secrets: counts.secrets,
          vulnerabilities: counts.vulnerabilities,
          logicFlags: scan.report === null || logicRan ? counts.logicFlags : null,
        }
      : null;

  const startScan = () => {
    setExtraFindings([]);
    setLogicRan(false);
    scan.start(projectRoot);
    navigate('scan');
  };

  const handleLogicFindings = (
    findings: FindingView[],
    info: { providerId: LlmProviderId; modelId: string; durationMs: number },
  ) => {
    setLogicRan(true);
    setExtraFindings((previous) => mergeFindings(previous, findings));
    setSelectedIds((previous) => {
      const next = new Set(previous);
      for (const finding of findings) {
        next.add(finding.id);
      }
      return next;
    });

    const finishedAt = new Date();
    recordEntry({
      id: createRunId(),
      kind: 'logic-pass',
      projectKey: projectRoot ?? scan.report?.root ?? 'sample-web-app',
      projectName,
      startedAt: new Date(finishedAt.getTime() - info.durationMs).toISOString(),
      finishedAt: finishedAt.toISOString(),
      durationMs: info.durationMs,
      summary: {
        filesScanned: null,
        secrets: 0,
        vulnerabilities: 0,
        logicFlags: findings.length,
      },
      findings,
      protection: null,
      providerId: info.providerId,
      modelId: info.modelId,
    });
  };

  const handleProtectComplete = (
    outcome: ProtectOutcome,
    selected: FindingView[],
  ) => {
    const selectedCounts = countFindingViews(selected);
    const finishedAt = new Date();
    const durationMs = outcome.build.targets.reduce(
      (sum, target) => sum + target.durationMs,
      0,
    );
    recordEntry({
      id: createRunId(),
      kind: 'protect',
      projectKey: projectRoot ?? scan.report?.root ?? 'sample-web-app',
      projectName,
      startedAt: new Date(finishedAt.getTime() - durationMs).toISOString(),
      finishedAt: finishedAt.toISOString(),
      durationMs,
      summary: {
        filesScanned: null,
        secrets: selectedCounts.secrets,
        vulnerabilities: selectedCounts.vulnerabilities,
        logicFlags: selectedCounts.logicFlags,
      },
      findings: selected,
      protection: {
        buildId: outcome.build.buildId,
        configFile: outcome.configFile,
        backupFile: outcome.backupFile,
        manifestPath: outcome.build.manifestPath,
        protectedFiles: [...new Set(selected.map((finding) => finding.file))],
      },
      providerId: null,
      modelId: null,
    });
  };

  const updateSettings = (patch: Partial<DesktopSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(saveSettings(storage, next));
  };

  const chooseProject = async () => {
    if (!inTauri) return;
    try {
      const selected = await openDialog({
        directory: true,
        multiple: false,
        title: 'Choose a project to scan',
      });
      if (typeof selected === 'string' && selected.length > 0 && selected !== projectRoot) {
        // A new project invalidates everything from the old scan: cancel
        // it, drop its extra findings and selection, and return scan
        // status to idle until the new project is scanned.
        scan.cancel();
        setExtraFindings([]);
        setLogicRan(false);
        setSelectedIds(new Set());
        setProjectRoot(selected);
        setProjectName(basenameOf(selected));
      }
    } catch {
      // Dialog unavailable: keep the current project selection.
    }
  };

  const toggleFinding = (id: string) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  return (
    <div className="flex min-h-screen flex-col bg-ground font-sans text-ink md:flex-row">
      <Sidebar
        screen={screen}
        projectName={projectName}
        findingsCount={scanDone ? counts.total : 0}
        footerNote={
          scan.dataSource === 'bridge'
            ? 'xREA Desktop'
            : 'xREA Desktop · browser preview (mock data)'
        }
        onNavigate={navigate}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          screenLabel={SCREEN_LABELS[screen]}
          protection={protection}
          lastScanLabel={lastScan?.whenLabel ?? null}
        />

        <main className="w-full px-4 py-6 md:px-6 lg:px-8">
          {screen === 'overview' && (
            <DashboardScreen
              protection={protection}
              projectName={projectName}
              dataSourceLabel={
                scan.dataSource === 'bridge'
                  ? 'Local analyzers on this device'
                  : 'Mock preview (browser)'
              }
              findingSentence={findingSentenceFor(
                scan.status,
                scanDone ? counts.secrets : scan.counters.secrets,
                scanDone ? counts.total : scan.foundFindings.length,
                scanComplete,
              )}
              stats={
                scanDone
                  ? {
                      filesScanned:
                        scan.report?.summary.filesScanned ?? scan.totalFiles,
                      secrets: counts.secrets,
                      vulnerabilities: counts.vulnerabilities,
                      logicFlags:
                        scan.report === null || logicRan ? counts.logicFlags : null,
                    }
                  : {
                      filesScanned: null,
                      secrets: 0,
                      vulnerabilities: 0,
                      logicFlags: null,
                    }
              }
              lastScan={lastScan}
              selectedCount={selectedIds.size}
              onScanProject={startScan}
              onViewResults={() => navigate('results')}
              onProtect={() => navigate('protect')}
            />
          )}

          {screen === 'scan' && (
            <ScanScreen
              status={scan.status}
              phase={scan.phase}
              errorMessage={scan.errorMessage}
              revealedFiles={scan.revealedFiles}
              totalFiles={scan.totalFiles}
              currentFile={scan.currentFile}
              findings={scan.findings}
              projectName={projectName}
              onStart={startScan}
              onCancel={scan.cancel}
              onViewResults={() => navigate('results')}
              onChooseProject={inTauri ? () => void chooseProject() : undefined}
            />
          )}

          {screen === 'logic' && (
            <LogicReviewScreen
              hasScanned={scanDone}
              projectName={projectName}
              projectKey={projectRoot ?? scan.report?.root ?? 'sample-web-app'}
              previewRoot={projectRoot}
              findings={scan.findings}
              previewTransport={previewTransport}
              logicTransport={logicTransport}
              initialProviderId={settings.defaultProviderId}
              initialModel={
                settings.defaultModelByProvider[settings.defaultProviderId]
              }
              onLogicFindings={handleLogicFindings}
              onRunScan={startScan}
            />
          )}

          {screen === 'protect' && (
            <ProtectScreen
              hasScanned={scanDone}
              projectName={projectName}
              previewRoot={projectRoot}
              findings={mergedFindings}
              selectedIds={selectedIds}
              protectTransport={protectTransport}
              defaultPreset={settings.protectionPreset}
              onRunScan={startScan}
              onViewResults={() => navigate('results')}
              onProtectComplete={handleProtectComplete}
            />
          )}

          {screen === 'reports' && (
            <ReportsScreen
              history={history}
              reportTransport={reportTransport}
              onClearHistory={() => {
                clearHistory(storage);
                setHistory([]);
              }}
            />
          )}

          {screen === 'settings' && (
            <SettingsScreen
              settings={settings}
              keyStore={keyStore}
              onSettingsChange={updateSettings}
            />
          )}

          {screen === 'results' && (
            <ResultsScreen
              findings={mergedFindings}
              selectedIds={selectedIds}
              hasScanned={scanDone}
              projectName={projectName}
              toolsNote={toolsNote}
              onToggle={toggleFinding}
              onSelectAll={() =>
                setSelectedIds(new Set(mergedFindings.map((finding) => finding.id)))
              }
              onClearSelection={() => setSelectedIds(new Set())}
              onRunScan={startScan}
              onProtect={() => navigate('protect')}
            />
          )}
        </main>
      </div>
    </div>
  );
}
