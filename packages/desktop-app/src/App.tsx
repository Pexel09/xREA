import { useEffect, useMemo, useRef, useState } from 'react';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { Sidebar } from './components/Sidebar';
import type { ScreenName } from './components/Sidebar';
import { OnboardingTour } from './components/OnboardingTour';
import { TopBar } from './components/TopBar';
import { DragDropOverlay } from './components/DragDropOverlay';
import { AddProjectDialog } from './components/AddProjectDialog';
import { Icon } from './components/Icon';
import type { ProtectionStatus } from './components/StatusBadge';
import { useScan } from './hooks/useScan';
import { hasTauriInternals } from './bridge/appVersion';
import { countFindingViews, sortFindingViews } from './results/findingView';
import { MOCK_PROJECT_NAME } from './mock/mockData';
import { createLogicTransport } from './bridge/logicClient';
import { createPreviewTransport } from './bridge/previewClient';
import { createProtectTransport } from './bridge/protectClient';
import type { ProtectOutcome } from './bridge/protectClient';
import { createKeyStore } from './bridge/keyStore';
import { createReportTransport } from './bridge/reportClient';
import {
  createFixPromptSource,
  createFixPromptStore,
} from './bridge/fixPromptClient';
import { createAgentTransport } from './agents/agentClient';
import {
  FIX_PROMPT_SYSTEM_PROMPT,
  buildFixPromptUserText,
} from './agents/prompts';
import { loadConsent } from './llm/consent';
import { LLM_PROVIDERS, getProvider } from './llm/providers';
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
import { computeCloneRisk } from './projects/projectRegistry';
import { createProjectRegistry } from './projects/projectRegistryClient';
import { createProjectWatchTransport } from './projects/projectWatch';
import type { ProjectFingerprint } from './projects/projectWatch';
import { useProjects } from './projects/useProjects';
import { useProjectDragDrop } from './projects/useProjectDragDrop';
import { pickFolder as pickFolderWith } from './projects/folderPicker';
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

/** Preview projects have no real folder; the scan transport ignores roots. */
function scanRootFor(path: string | null | undefined): string | null {
  if (path === null || path === undefined) return null;
  if (path.startsWith('preview://')) return null;
  return path;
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
    // Semantic dedupe applies only to model-pass findings: distinct scan
    // findings (same file/line/title, different rule or column) must be
    // preserved so counts stay consistent with the results/protect pass.
    if (
      finding.category === 'logic' ||
      finding.category === 'architecture' ||
      finding.category === 'invariant' ||
      // A resumed specialist run re-reports its security findings; dedupe
      // those semantically too, not just by id.
      (finding.category === 'vulnerability' && finding.rule === 'llm.security-agent')
    ) {
      const key = `${finding.file}|${finding.line}|${finding.column}|${finding.rule}|${finding.title}`;
      if (seenLogicKeys.has(key)) continue;
      seenLogicKeys.add(key);
    }
    merged.push(finding);
  }
  return sortFindingViews(merged);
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

function protectionLabelFor(
  status: 'unprotected' | 'partial' | 'protected' | null,
): string {
  if (status === null) return 'No project';
  if (status === 'protected') return 'Protected';
  if (status === 'partial') return 'Partial';
  return 'Unprotected';
}

/**
 * App shell: sidebar + top bar frame, the project registry, shared scan
 * state, and the native project picker / drag-and-drop. In the desktop app
 * scans run through the compiled bridge sidecar; in browser preview the
 * same screens replay mock data.
 */
export function App() {
  const scan = useScan();
  const [previewTransport] = useState(() => createPreviewTransport());
  const [logicTransport] = useState(() => createLogicTransport());
  const [protectTransport] = useState(() => createProtectTransport());
  const [keyStore] = useState(() => createKeyStore());
  const [reportTransport] = useState(() => createReportTransport());
  const [fixPromptStore] = useState(() => createFixPromptStore());
  const [agentTransport] = useState(() => createAgentTransport());
  const [storage] = useState(() => defaultConsentStorage());
  const [projectRegistry] = useState(() =>
    createProjectRegistry({ seedPreview: true }),
  );
  const [projectWatch] = useState(() => createProjectWatchTransport());
  const workspace = useProjects(projectRegistry, projectWatch);
  const [settings, setSettings] = useState<DesktopSettings>(() =>
    loadSettings(storage),
  );
  const [history, setHistory] = useState<RunHistoryEntry[]>(() =>
    loadHistory(storage),
  );
  const [extraFindings, setExtraFindings] = useState<FindingView[]>([]);
  const [logicRan, setLogicRan] = useState(false);
  const [screen, setScreen] = useState<ScreenName>(screenFromHash);
  const [tourOpen, setTourOpen] = useState(
    () => loadSettings(storage).onboardingTourCompleted === false,
  );
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [previewEmpty, setPreviewEmpty] = useState(false);
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const previousStatusRef = useRef(scan.status);

  const inTauri =
    typeof window !== 'undefined' && hasTauriInternals(window);

  const activeProject = workspace.activeProject;
  const projectName =
    activeProject?.displayName ?? (inTauri ? 'No project selected' : MOCK_PROJECT_NAME);
  const projectRoot = scanRootFor(activeProject?.path);

  // LLM fix prompts for novel findings ride the same per-project consent
  // as the logic pass: no saved consent for the exact provider+model, no
  // generation. The Logic review screen is where that consent is managed.
  const projectKeyForConsent =
    activeProject?.path ?? projectRoot ?? 'sample-web-app';
  const generateLlmFixPrompt = useMemo(() => {
    const providerId = settings.defaultProviderId;
    const provider = getProvider(providerId) ?? LLM_PROVIDERS[0]!;
    const model = (
      settings.defaultModelByProvider[providerId] ?? provider.defaultModel
    ).trim();
    if (model === '') return undefined;
    return async ({
      finding,
      excerptText,
    }: {
      finding: FindingView;
      excerptText: string;
    }): Promise<string> => {
      // Read consent fresh: it is saved on the Logic review screen, whose
      // state this shell does not share.
      const record = loadConsent(storage, projectKeyForConsent);
      if (record?.providerId !== providerId || record.modelId !== model) {
        throw new Error(
          'Save per-project consent for this model in Logic review first.',
        );
      }
      if (provider.kind === 'cloud') {
        const configured = await logicTransport
          .hasApiKey(providerId)
          .catch(() => false);
        if (!configured) {
          throw new Error(`Add an API key for ${provider.name} in Settings first.`);
        }
      }
      return agentTransport.runAgent({
        providerId,
        model,
        system: FIX_PROMPT_SYSTEM_PROMPT,
        userText: buildFixPromptUserText(finding, excerptText),
      });
    };
  }, [
    storage,
    projectKeyForConsent,
    settings.defaultProviderId,
    settings.defaultModelByProvider,
    agentTransport,
    logicTransport,
  ]);

  const fixPromptSource = useMemo(
    () =>
      createFixPromptSource({
        store: fixPromptStore,
        previewTransport,
        previewRoot: projectRoot,
        generateLlmPrompt: generateLlmFixPrompt,
      }),
    [fixPromptStore, previewTransport, projectRoot, generateLlmFixPrompt],
  );

  // Which project a running scan belongs to. Captured at start so a project
  // switch after completion cannot attribute the score to the wrong project.
  const scanScopeRef = useRef<{
    projectId: number;
    path: string;
    name: string;
    shieldActive: boolean;
    /** Invalidation generation when the scan started. */
    staleGeneration: number;
    /** Fingerprint of the tree as the scan found it, not as it ends. */
    fingerprint: Promise<ProjectFingerprint | null>;
  } | null>(null);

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
      const scope = scanScopeRef.current;
      recordEntry({
        id: createRunId(),
        kind: 'scan',
        projectKey: scope?.path ?? projectRoot ?? 'sample-web-app',
        projectName: scope?.name ?? projectName,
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
        // Persist scan caveats (including the OSV incomplete-check
        // warning) so a restored report still shows them.
        warnings: scan.report?.warnings ?? [],
      });

      // An incomplete scan must not become the stored baseline or persist a
      // "protected" status it cannot prove: a zero-finding partial run would
      // otherwise look complete after reopening the project. A missing
      // report (browser preview) carries no completeness signal, so the
      // previous behaviour is kept there; the desktop bridge always reports.
      const scanWasComplete =
        scan.report === null ||
        (scan.report.warnings.length === 0 &&
          scan.report.tools.every((tool) => tool.status === 'ok'));
      if (scope !== null && scanWasComplete) {
        void (async () => {
          try {
            const protectedFiles = await workspace.listProtectedFiles(scope.projectId);
            const result = computeCloneRisk({
              findings: scan.findings,
              protectedFiles,
              shieldActive: scope.shieldActive,
            });
            const fingerprint = await scope.fingerprint;
            // A truncated or unusable walk is not a complete snapshot and
            // must not become the stored scan baseline.
            const fingerprintDigest =
              fingerprint !== null &&
              fingerprint.exists &&
              fingerprint.isDirectory &&
              !fingerprint.truncated
                ? fingerprint.digest
                : null;
            await workspace.recordScanScore(
              scope.projectId,
              result,
              fingerprintDigest,
              scope.staleGeneration,
            );
          } catch {
            // The workspace surfaces registry errors; the run itself is done.
          }
        })();
      }
    }
    previousStatusRef.current = scan.status;
    // recordEntry is stable enough via storage identity; the scan scope is
    // captured at start and project fields at completion time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scan.status, scan.findings, scan.report, scan.finishedAt, scan.durationMs, scan.totalFiles, projectName, projectRoot, storage]);

  // Switching projects resets everything that belonged to the old one.
  const previousProjectIdRef = useRef<number | null>(null);
  useEffect(() => {
    const id = activeProject?.id ?? null;
    if (previousProjectIdRef.current === id) return;
    previousProjectIdRef.current = id;
    scan.cancel();
    setExtraFindings([]);
    setLogicRan(false);
    setSelectedIds(new Set());
    workspace.dismissLastProtectDelta();
    // Only identity changes reset the workspace; scan/workspace objects are
    // rebuilt every render and must not retrigger this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProject?.id]);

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
  // A report can carry scanner warnings (for example a truncated file
  // enumeration) while every tool is ok: that is not a complete scan.
  const scanComplete =
    toolsNote === null && (scan.report?.warnings.length ?? 0) === 0;

  // Suppression must never be invisible: .xreaignore matches and refused
  // entries are both surfaced next to the results.
  const scanNotice = useMemo(() => {
    if (scan.report === null) return null;
    // Scanner caveats (e.g. truncated enumeration) plus suppression records.
    const parts: string[] = [...scan.report.warnings];
    const ignored = scan.report.ignoredItems.length;
    const warnings = scan.report.ignoreWarnings.length;
    if (ignored > 0) {
      parts.push(
        `${ignored} ${ignored === 1 ? 'finding was' : 'findings were'} suppressed by .xreaignore, each with a recorded reason.`,
      );
    }
    if (warnings > 0) {
      parts.push(
        `${warnings} .xreaignore ${warnings === 1 ? 'entry was' : 'entries were'} not honoured (missing reason or unreadable file); those findings are still listed.`,
      );
    }
    return parts.length > 0 ? parts.join(' ') : null;
  }, [scan.report]);

  // After a scan the session findings decide; before one, the registry's
  // stored protection state is the honest thing to show.
  const protection: ProtectionStatus = scanDone
    ? counts.total > 0 || !scanComplete
      ? 'at-risk'
      : 'protected'
    : activeProject !== null && activeProject.lastRiskScore !== null
      ? activeProject.protectionStatus === 'protected'
        ? 'protected'
        : 'at-risk'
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

  const lastScanLabel =
    lastScan?.whenLabel ??
    (activeProject !== null && activeProject.lastScanAt !== null
      ? formatWhen(new Date(activeProject.lastScanAt))
      : null);

  const riskTrend = useMemo(
    () => [...workspace.activeScores].reverse().map((entry) => entry.score),
    [workspace.activeScores],
  );

  const dashboardLastProtect = useMemo(() => {
    const entry = workspace.activeScores.find(
      (score) => score.trigger === 'protect' && score.scoreBefore !== null,
    );
    return entry !== undefined && entry.scoreBefore !== null
      ? { before: entry.scoreBefore, after: entry.score }
      : null;
  }, [workspace.activeScores]);

  const protectScoreChange =
    workspace.lastProtectDelta !== null &&
    workspace.lastProtectDelta.projectId === activeProject?.id
      ? {
          before: workspace.lastProtectDelta.before,
          after: workspace.lastProtectDelta.after,
        }
      : null;

  const stale =
    activeProject !== null && workspace.staleProjectIds.has(activeProject.id);

  const startScan = () => {
    if (scan.status === 'running') {
      navigate('scan');
      return;
    }
    if (activeProject === null) {
      void handleAddProject();
      return;
    }
    if (activeProject.pathStatus === 'missing') {
      navigate('overview');
      return;
    }
    setExtraFindings([]);
    setLogicRan(false);
    scanScopeRef.current = {
      projectId: activeProject.id,
      path: activeProject.path,
      name: activeProject.displayName,
      shieldActive: activeProject.shieldActive,
      staleGeneration: workspace.staleGeneration(activeProject.id),
      fingerprint: projectWatch.fingerprint(activeProject.path),
    };
    scan.start(scanRootFor(activeProject.path));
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
      projectKey: activeProject?.path ?? projectRoot ?? 'sample-web-app',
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
      warnings: [],
    });
  };

  const handleProtectComplete = (
    outcome: ProtectOutcome,
    selected: FindingView[],
  ) => {
    // Coverage from the build, not the selection: a file excluded from the
    // config or unmatched by the build must not be recorded as protected.
    // An omitted field means coverage is unknown, never "everything was".
    const coveredFiles = [...new Set(outcome.protectedFiles ?? [])];
    const selectedCounts = countFindingViews(selected);
    const finishedAt = new Date();
    const durationMs = outcome.build.targets.reduce(
      (sum, target) => sum + target.durationMs,
      0,
    );
    recordEntry({
      id: createRunId(),
      kind: 'protect',
      projectKey: activeProject?.path ?? projectRoot ?? 'sample-web-app',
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
        protectedFiles: coveredFiles,
      },
      providerId: null,
      modelId: null,
      warnings: [],
    });

    if (activeProject === null) return;
    const project = activeProject;
    const findingsForScore = mergedFindings;
    void (async () => {
      try {
        await workspace.saveProtectedFiles(
          project.id,
          coveredFiles,
          outcome.build.buildId,
        );
        const protectedFiles = await workspace.listProtectedFiles(project.id);
        const shieldActive =
          outcome.build.injection === 'inline' ||
          outcome.build.runtimeAsset !== null;
        const result = computeCloneRisk({
          findings: findingsForScore,
          protectedFiles,
          shieldActive,
        });
        await workspace.recordProtectScore(
          project.id,
          result,
          project.lastRiskScore,
        );
      } catch {
        // The protection itself succeeded; the score will catch up on the
        // next scan if the registry write failed.
      }
    })();
  };

  const updateSettings = (patch: Partial<DesktopSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(saveSettings(storage, next));
  };

  const completeTour = () => {
    setTourOpen(false);
    updateSettings({ onboardingTourCompleted: true });
  };

  const pickFolder = async (title: string): Promise<string | null> => {
    const result = await pickFolderWith({
      openDialog: (options) => openDialog(options),
      title,
      inDesktopApp: inTauri,
    });
    if (result.status === 'failed') {
      // A picker failure (missing permission, plugin error) must be visible:
      // silently returning null made it indistinguishable from Cancel.
      setPickerError(result.message);
      return null;
    }
    setPickerError(null);
    return result.status === 'selected' ? result.path : null;
  };

  const handleAddProject = async () => {
    const selected = await pickFolder('Add a project folder');
    if (selected === null) return;
    const record = await workspace.addProject(selected);
    if (record !== null) {
      setAddDialogOpen(false);
      navigate('overview');
    }
  };

  const handleRelocateProject = async (id: number) => {
    const selected = await pickFolder('Locate the project folder');
    if (selected === null) return;
    await workspace.relocateProject(id, selected);
  };

  const handleRemoveProject = (id: number) => {
    void workspace.removeProject(id);
  };

  const handleSelectProject = (id: number) => {
    workspace.selectProject(id);
    navigate('overview');
  };

  const dragging = useProjectDragDrop({
    enabled: inTauri,
    onDropPaths: (paths) => {
      void (async () => {
        for (const path of paths) {
          await workspace.addProject(path);
        }
        navigate('overview');
      })();
    },
  });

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
    <div className="bg-parchment-ground text-light-on-surface font-body antialiased flex min-h-screen flex-col lg:flex-row parchment-roman-bg">
      <Sidebar
        screen={screen}
        projectName={projectName}
        projects={workspace.projects}
        groups={workspace.groups}
        activeProjectId={activeProject?.id ?? null}
        staleProjectIds={workspace.staleProjectIds}
        canAddProject={inTauri}
        onNavigate={navigate}
        onSelectProject={handleSelectProject}
        onAddProject={() => setAddDialogOpen(true)}
        onRemoveProject={handleRemoveProject}
        onRenameProject={(id, name) => void workspace.renameProject(id, name)}
        onRevealProject={(id) => void workspace.revealProject(id)}
        onArrangeProjects={(arrangement) =>
          void workspace.arrangeProjects(arrangement)
        }
        onCreateGroup={(name) => void workspace.createGroup(name)}
        onRenameGroup={(id, name) => void workspace.renameGroup(id, name)}
        onDeleteGroup={(id) => void workspace.deleteGroup(id)}
        onToggleGroup={(id) => void workspace.toggleGroup(id)}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <TopBar
          screenLabel={SCREEN_LABELS[screen]}
          protection={protection}
          lastScanLabel={lastScanLabel}
          onHome={() => navigate('overview')}
          onToggleResultsEmpty={
            screen === 'results' ? () => setPreviewEmpty((value) => !value) : undefined
          }
          previewingEmpty={previewEmpty}
        />

        {(workspace.error !== null || pickerError !== null) && (
          <div className="px-gutter-lg pt-gutter-md flex flex-col gap-gutter-sm">
            {workspace.error !== null && (
              <div
                role="alert"
                className="flex items-start justify-between gap-gutter-md rounded-sm bg-light-error-container text-light-on-error-container border border-light-error px-gutter-md py-gutter-sm font-body text-body-sm"
              >
                <span>{workspace.error}</span>
                <button
                  type="button"
                  onClick={workspace.clearError}
                  aria-label="Dismiss project error"
                  className="shrink-0 inline-flex items-center justify-center rounded-sm text-light-on-error-container hover:text-light-on-surface transition-colors duration-state-change"
                >
                  <Icon name="x" className="text-title-md" />
                </button>
              </div>
            )}

            {pickerError !== null && (
              <div
                role="alert"
                className="flex items-start justify-between gap-gutter-md rounded-sm bg-light-error-container text-light-on-error-container border border-light-error px-gutter-md py-gutter-sm font-body text-body-sm"
              >
                <span>{pickerError}</span>
                <button
                  type="button"
                  onClick={() => setPickerError(null)}
                  aria-label="Dismiss folder picker error"
                  className="shrink-0 inline-flex items-center justify-center rounded-sm text-light-on-error-container hover:text-light-on-surface transition-colors duration-state-change"
                >
                  <Icon name="x" className="text-title-md" />
                </button>
              </div>
            )}
          </div>
        )}

        <main
          id={screen}
          className={`flex-1 p-gutter-lg md:p-gutter-xl flex flex-col gap-gutter-lg${
            screen === 'settings' ? ' max-w-5xl' : ''
          }`}
        >
          {screen === 'overview' && (
            <DashboardScreen
              protection={protection}
              projectName={projectName}
              dataSourceLabel={
                scan.dataSource === 'bridge'
                  ? 'Local analyzers on this device'
                  : 'Mock preview (browser)'
              }
              findingSentence={
                scan.status === 'idle' && activeProject?.lastScanAt
                  ? `Last scanned ${formatWhen(new Date(activeProject.lastScanAt))}. Rescan to refresh findings.`
                  : findingSentenceFor(
                      scan.status,
                      scanDone ? counts.secrets : scan.counters.secrets,
                      scanDone ? counts.total : scan.foundFindings.length,
                      scanComplete,
                    )
              }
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
              lastScanLabel={lastScanLabel}
              selectedCount={selectedIds.size}
              riskScore={activeProject?.lastRiskScore ?? null}
              riskTrend={riskTrend}
              protectionLabel={protectionLabelFor(
                activeProject?.protectionStatus ?? null,
              )}
              stale={stale}
              projectPath={activeProject?.path ?? ''}
              projectMissing={activeProject?.pathStatus === 'missing'}
              lastProtectDelta={dashboardLastProtect}
              onRescan={startScan}
              onRelocateProject={
                activeProject !== null
                  ? () => void handleRelocateProject(activeProject.id)
                  : undefined
              }
              onRemoveProject={
                activeProject !== null
                  ? () => handleRemoveProject(activeProject.id)
                  : undefined
              }
              onScanProject={startScan}
              onViewResults={() => navigate('results')}
              onProtect={() => navigate('protect')}
              onOpenLogicReview={() => navigate('logic')}
              onAddProject={
                inTauri && activeProject === null
                  ? () => setAddDialogOpen(true)
                  : undefined
              }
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
              projectPath={activeProject?.path ?? ''}
              onStart={startScan}
              onCancel={scan.cancel}
              onViewResults={() => navigate('results')}
              onChooseProject={
                inTauri
                  ? () => {
                      navigate('scan');
                      setAddDialogOpen(true);
                    }
                  : undefined
              }
            />
          )}

          {screen === 'logic' && (
            <LogicReviewScreen
              hasScanned={scanDone}
              projectName={projectName}
              projectKey={activeProject?.path ?? projectRoot ?? 'sample-web-app'}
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
              onOpenProtect={() => navigate('protect')}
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
              scoreChange={protectScoreChange}
              onRunScan={startScan}
              onViewResults={() => navigate('results')}
              onProtectComplete={handleProtectComplete}
            />
          )}

          {screen === 'reports' && (
            <ReportsScreen
              history={history}
              projects={workspace.projects}
              projectRegistry={projectRegistry}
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
              projectName={projectName}
              onReplayTour={() => setTourOpen(true)}
              onSettingsChange={updateSettings}
              onPurgeScanCache={() => {
                clearHistory(storage);
                setHistory([]);
              }}
            />
          )}

          {screen === 'results' && (
            <ResultsScreen
              findings={mergedFindings}
              selectedIds={selectedIds}
              hasScanned={scanDone}
              projectName={projectName}
              toolsNote={toolsNote}
              scanNotice={scanNotice}
              onToggle={toggleFinding}
              onSelectAll={() =>
                setSelectedIds(new Set(mergedFindings.map((finding) => finding.id)))
              }
              onClearSelection={() => setSelectedIds(new Set())}
              onRunScan={startScan}
              onProtect={() => navigate('protect')}
              fixPromptSource={fixPromptSource}
              previewEmpty={previewEmpty}
            />
          )}
        </main>
      </div>

      <OnboardingTour
        open={tourOpen}
        onComplete={completeTour}
        onNavigate={navigate}
      />

      <AddProjectDialog
        open={addDialogOpen}
        canBrowse={inTauri}
        onClose={() => setAddDialogOpen(false)}
        onBrowse={() => void handleAddProject()}
      />

      <DragDropOverlay visible={dragging} />
    </div>
  );
}
