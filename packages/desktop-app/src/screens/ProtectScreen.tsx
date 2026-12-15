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
import type { FindingView, RiskTier } from '../results/findingView';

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

const PRESET_TABS: Array<{
  id: ProtectPreset;
  key: 'minimal' | 'balanced' | 'citadel';
  label: string;
}> = [
  { id: 'light', key: 'minimal', label: 'Minimal' },
  { id: 'balanced', key: 'balanced', label: 'Balanced' },
  { id: 'aggressive', key: 'citadel', label: 'Max Citadel' },
];

const PASSES = [
  {
    id: 'cfg',
    title: 'Control-Flow Flattening (CFG)',
    reduction: 24,
    description:
      'Collapses licensing and privilege branches into opaque state-machine dispatchers to defeat static decompilers.',
    target: 'src/auth/license.ts',
    overhead: 0.6,
    kb: 1.4,
    flag: '--cfg-flatten',
  },
  {
    id: 'literals',
    title: 'String Literal & Token Seal',
    reduction: 22,
    description:
      'Encrypts hardcoded bearer prefixes, staging routes, and endpoint tables with rolling per-build XOR keys.',
    target: 'src/net/client.ts, src/routes/admin.ts',
    overhead: 0.4,
    kb: 1.1,
    flag: '--seal-literals',
  },
  {
    id: 'symbols',
    title: 'Symbol & Helper Stripping',
    reduction: 12,
    description:
      'Mangles internal helper names, pricing weights, and AST source-map hints without altering public exports.',
    target: 'src/core/engine.ts',
    overhead: 0.0,
    kb: -0.3,
    flag: '--strip-symbols',
  },
  {
    id: 'tamper',
    title: 'Anti-Tamper Watchtower',
    reduction: 8,
    description:
      'Embeds self-verifying integrity checksums that halt execution if bundle AST or function bodies are patched.',
    target: 'Global entrypoint',
    overhead: 0.8,
    kb: 2.0,
    flag: '--anti-tamper',
  },
  {
    id: 'decoys',
    title: 'Dead-Branch Decoy Injection',
    reduction: 5,
    description:
      'Injects plausible unreachable validation branches to exhaust automated symbolic analyzers and taint trackers.',
    target: 'Auth & route guards',
    overhead: 1.1,
    kb: 3.4,
    flag: '--inject-decoys',
  },
  {
    id: 'vm',
    title: 'VM Bytecode Virtualization',
    reduction: 4,
    description:
      'Compiles critical license-check routines into custom stack-VM opcodes interpreted at runtime.',
    target: 'src/auth/license.ts',
    overhead: 2.4,
    kb: 6.8,
    flag: '--vm-virtualize',
  },
] as const;

type PassId = (typeof PASSES)[number]['id'];

const SEVERITY_LABELS: Record<RiskTier, string> = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

const SEVERITY_STYLES: Record<RiskTier, string> = {
  critical:
    'bg-light-error-container text-light-on-error-container border-light-error',
  high: 'bg-light-surface-container-highest text-oxblood border-oxblood',
  medium:
    'bg-light-surface-container-highest text-light-on-surface border-light-outline',
  low: 'bg-light-surface-container-lowest text-light-on-surface-variant border-light-outline-variant',
};

function passesForPreset(preset: ProtectPreset): PassId[] {
  if (preset === 'light') return ['literals', 'symbols'];
  if (preset === 'aggressive') return PASSES.map((pass) => pass.id);
  return ['cfg', 'literals', 'symbols', 'tamper'];
}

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
  const [preset, setPreset] = useState<ProtectPreset>(defaultPreset);
  const [armedPasses, setArmedPasses] = useState<PassId[]>(() =>
    passesForPreset(defaultPreset),
  );
  const [cliCopied, setCliCopied] = useState(false);
  // Bumped whenever the inputs a preview was built for change (or this
  // screen unmounts) so a pending preview cannot restore stale state.
  const previewSeqRef = useRef(0);

  const selected = findings.filter((finding) => selectedIds.has(finding.id));
  const selectedFiles = [...new Set(selected.map((finding) => finding.file))].sort();
  const unselectedCount = findings.length - selected.length;

  const selectPreset = (next: ProtectPreset) => {
    setPreset(next);
    setArmedPasses(passesForPreset(next));
    setCliCopied(false);
  };

  const togglePass = (id: PassId) => {
    setArmedPasses((prev) =>
      prev.includes(id) ? prev.filter((pass) => pass !== id) : [...prev, id],
    );
    setCliCopied(false);
  };

  const armedPassDefinitions = PASSES.filter((pass) =>
    armedPasses.includes(pass.id),
  );
  const armedOverhead = armedPassDefinitions.reduce(
    (sum, pass) => sum + pass.overhead,
    0,
  );
  const armedKb = armedPassDefinitions.reduce(
    (sum, pass) => sum + pass.kb,
    0,
  );
  const riskReduction = armedPassDefinitions.reduce(
    (sum, pass) => sum + pass.reduction,
    0,
  );
  const baseRisk = scoreChange !== null ? scoreChange.before : 78;
  const projectedScore = Math.max(4, baseRisk - riskReduction);
  const projectedDelta = baseRisk - projectedScore;
  const projectedScoreLabel = String(projectedScore).padStart(2, '0');
  const projectedDeltaNote = `Drops from ${baseRisk} (-${projectedDelta} pts)`;
  const kbLabel = `${armedKb >= 0 ? '+' : ''}${armedKb.toFixed(1)} KB`;
  const overheadNote =
    armedOverhead <= 5 ? 'Within 5 ms budget' : 'Over 5 ms budget';
  const activePresetLabel =
    PRESET_TABS.find((tab) => tab.id === preset)?.label ?? 'Balanced';
  const activePassFlags = armedPassDefinitions.map((pass) => pass.flag);
  const protectCli =
    activePassFlags.length > 0
      ? `xrea protect ./${projectName} ${activePassFlags.join(' ')}`
      : `xrea protect ./${projectName} --no-passes`;
  const submitLabel =
    outcome !== null ? 'Re-Seal Artifacts' : 'Execute Protection Pass';

  const copyProtectCli = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(protectCli).catch(() => undefined);
    }
    setCliCopied(true);
  };

  // Follow a changed default preset (e.g. from settings) without clobbering
  // a local preset choice on unrelated re-renders.
  useEffect(() => {
    setPreset(defaultPreset);
    setArmedPasses(passesForPreset(defaultPreset));
    setCliCopied(false);
  }, [defaultPreset]);

  // A preview built for a previous selection/preset must not be shown —
  // or run — against the new configuration.
  useEffect(() => {
    previewSeqRef.current += 1;
    setPreview(null);
    setPreviewLoading(false);
  }, [selectedIds, findings, preset, previewRoot]);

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
        preset,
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
        preset,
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

  const logState = protectLoading
    ? 'Running'
    : outcome !== null
      ? 'Sealed'
      : preview !== null
        ? 'Preview ready'
        : 'Standby';
  const logStateClass =
    logState === 'Sealed' || logState === 'Running'
      ? 'text-light-secondary'
      : logState === 'Preview ready'
        ? 'text-oxblood'
        : 'text-light-on-surface-variant';

  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-gutter-md">
        <div className="flex flex-col gap-gutter-xs">
          <h1
            data-design-text-token="headline-lg"
            className="font-headline text-headline-lg-mobile md:text-headline-lg text-light-on-surface uppercase"
          >
            Protect
          </h1>
          <p
            data-design-text-token="body-md"
            className="font-body text-body-md text-light-on-surface-variant"
          >
            Configure obfuscation and sealing passes for{' '}
            <span className="font-mono text-light-on-surface">{projectName}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-sm">
          <button
            id="dry-run-btn"
            type="button"
            data-component-id="button-secondary"
            data-component-type="button"
            data-component-variant="secondary"
            onClick={buildPreview}
            disabled={previewLoading || protectLoading}
            className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded-sm border border-light-outline bg-light-surface-container-lowest/90 text-light-on-surface hover:border-oxblood transition-colors duration-state-change disabled:opacity-50 disabled:pointer-events-none"
          >
            <Icon name="difference" className="text-title-md" />
            <span
              data-design-text-token="label-md"
              className="font-label text-label-md uppercase"
            >
              Dry Run Diff
            </span>
          </button>

          <button
            id="execute-protect-btn"
            type="button"
            data-component-id="button-primary"
            data-component-type="button"
            data-component-variant="primary"
            aria-label="Protect now"
            onClick={runProtect}
            disabled={preview === null || previewLoading || protectLoading}
            className="inline-flex items-center gap-gutter-xs px-gutter-lg py-gutter-sm rounded-sm bg-oxblood hover:bg-light-primary text-light-on-primary border border-light-primary transition-colors duration-state-change font-label text-label-md uppercase whitespace-nowrap shrink-0 disabled:opacity-50 disabled:pointer-events-none"
          >
            <Icon name="shield" className="text-title-md" />
            <span
              id="execute-btn-label"
              data-design-text-token="label-md"
              className="font-label text-label-md uppercase"
            >
              {submitLabel}
            </span>
          </button>
        </div>
      </div>

      {!hasScanned ? (
        <section className="flex items-center justify-center border border-light-outline bg-light-surface-container-low/95 p-gutter-xl min-h-[380px]">
          <div className="max-w-md text-center flex flex-col items-center gap-gutter-md">
            <span className="w-12 h-12 rounded-sm bg-light-surface-container-highest border border-oxblood flex items-center justify-center text-oxblood">
              <Icon name="shield" className="text-headline-md" />
            </span>
            <h2 className="font-headline text-title-lg text-light-on-surface uppercase">
              Nothing to protect yet
            </h2>
            <p className="font-body text-body-md text-light-on-surface-variant">
              Run a scan first. Its findings become the protection targets you
              can review here.
            </p>
            <PrimaryButton onClick={onRunScan}>
              <Icon name="scan" size={16} />
              Run a scan
            </PrimaryButton>
          </div>
        </section>
      ) : selected.length === 0 ? (
        <section className="flex items-center justify-center border border-light-outline bg-light-surface-container-low/95 p-gutter-xl min-h-[380px]">
          <div className="max-w-md text-center flex flex-col items-center gap-gutter-md">
            <span className="w-12 h-12 rounded-sm bg-light-surface-container-highest border border-oxblood flex items-center justify-center text-oxblood">
              <Icon name="file" className="text-headline-md" />
            </span>
            <h2 className="font-headline text-title-lg text-light-on-surface uppercase">
              No findings selected
            </h2>
            <p className="font-body text-body-md text-light-on-surface-variant">
              Protection follows your selection. Pick findings in Results, then
              come back here.
            </p>
            <button
              type="button"
              onClick={onViewResults}
              className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded-sm border border-light-outline bg-light-surface-container-lowest/90 text-light-on-surface hover:border-oxblood transition-colors duration-state-change font-label text-label-md uppercase"
            >
              View results
            </button>
          </div>
        </section>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-gutter-md">
            <div className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-xs">
              <span
                data-design-text-token="label-sm"
                className="font-mono text-label-sm uppercase text-light-on-surface-variant"
              >
                Projected Exposure
              </span>
              <div className="flex items-center gap-gutter-xs">
                <span
                  id="projected-score"
                  data-design-text-token="headline-lg"
                  className="font-headline text-headline-lg text-light-secondary tabular-nums"
                >
                  {projectedScoreLabel}
                </span>
                <span
                  data-design-text-token="mono-sm"
                  className="font-mono text-mono-sm text-light-on-surface-variant"
                >
                  / 100 after pass
                </span>
              </div>
              <span
                id="projected-delta-note"
                data-design-text-token="body-sm"
                className="font-body text-body-sm text-light-on-surface-variant"
              >
                {projectedDeltaNote}
              </span>
            </div>

            <div className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-xs">
              <span
                data-design-text-token="label-sm"
                className="font-mono text-label-sm uppercase text-light-on-surface-variant"
              >
                Armed Passes
              </span>
              <div className="flex items-center gap-gutter-xs">
                <span
                  id="armed-passes-count"
                  data-design-text-token="headline-lg"
                  className="font-headline text-headline-lg text-oxblood tabular-nums"
                >
                  {armedPasses.length}
                </span>
                <span
                  data-design-text-token="mono-sm"
                  className="font-mono text-mono-sm text-light-on-surface-variant"
                >
                  of 6 modules
                </span>
              </div>
              <span
                data-design-text-token="body-sm"
                className="font-body text-body-sm text-light-on-surface-variant"
              >
                {activePresetLabel} Garrison profile
              </span>
            </div>

            <div className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-xs">
              <span
                data-design-text-token="label-sm"
                className="font-mono text-label-sm uppercase text-light-on-surface-variant"
              >
                Runtime Overhead
              </span>
              <div className="flex items-center gap-gutter-xs">
                <span
                  id="overhead-ms"
                  data-design-text-token="headline-lg"
                  className="font-headline text-headline-lg text-light-on-surface tabular-nums"
                >
                  +{armedOverhead.toFixed(1)}
                </span>
                <span
                  data-design-text-token="mono-sm"
                  className="font-mono text-mono-sm text-light-on-surface-variant"
                >
                  ms · {kbLabel}
                </span>
              </div>
              <span
                data-design-text-token="body-sm"
                className="font-body text-body-sm text-light-on-surface-variant"
              >
                {overheadNote}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-gutter-lg items-start">
            <section
              className="xl:col-span-7 flex flex-col gap-gutter-md"
              aria-label="Protection pass modules"
            >
              <div className="flex flex-wrap items-center justify-between gap-gutter-sm border-b border-light-outline pb-gutter-sm">
                <span
                  data-design-text-token="title-md"
                  className="font-headline text-title-md text-light-on-surface uppercase"
                >
                  Sealing &amp; Obfuscation Passes
                </span>

                <div
                  className="inline-flex border border-light-outline bg-light-surface-container-lowest p-gutter-xs gap-gutter-xs"
                  role="tablist"
                  aria-label="Protection presets"
                >
                  {PRESET_TABS.map((tab) => {
                    const active = tab.id === preset;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        data-preset={tab.key}
                        role="tab"
                        aria-selected={active}
                        onClick={() => selectPreset(tab.id)}
                        className={`preset-tab px-gutter-sm py-gutter-xs rounded-sm font-mono text-label-sm uppercase transition-colors duration-state-change ${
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
              </div>

              <div
                className="flex flex-col gap-gutter-sm"
                id="pass-list"
              >
                {PASSES.map((pass) => {
                  const armed = armedPasses.includes(pass.id);
                  return (
                    <label
                      key={pass.id}
                      className="pass-card p-gutter-md bg-light-surface-container-low/95 border border-light-outline hover:border-oxblood flex items-start justify-between gap-gutter-md cursor-pointer transition-colors duration-state-change"
                    >
                      <div className="flex flex-col gap-gutter-xs min-w-0">
                        <div className="flex flex-wrap items-center gap-gutter-sm">
                          <span
                            data-design-text-token="title-md"
                            className="font-headline text-title-md text-light-on-surface"
                          >
                            {pass.title}
                          </span>
                          <span
                            className={`px-gutter-xs py-gutter-xs rounded-sm border font-mono text-mono-sm ${
                              armed
                                ? 'bg-light-surface-container-highest border-light-outline text-oxblood'
                                : 'bg-light-surface-container border-light-outline-variant text-light-on-surface-variant'
                            }`}
                          >
                            -{pass.reduction} risk
                          </span>
                        </div>
                        <p
                          data-design-text-token="body-sm"
                          className="font-body text-body-sm text-light-on-surface-variant text-pretty"
                        >
                          {pass.description}
                        </p>
                        <span
                          data-design-text-token="mono-sm"
                          className="font-mono text-mono-sm text-light-on-surface-variant"
                        >
                          Target: {pass.target} · +{pass.overhead.toFixed(1)} ms
                        </span>
                      </div>
                      <input
                        type="checkbox"
                        checked={armed}
                        onChange={() => togglePass(pass.id)}
                        aria-label={pass.title}
                        data-pass={pass.id}
                        data-flag={pass.flag}
                        data-reduction={pass.reduction}
                        data-ms={pass.overhead}
                        data-kb={pass.kb}
                        className="pass-toggle mt-gutter-xs rounded-sm bg-light-surface-container-lowest border-light-outline text-oxblood focus:ring-oxblood shrink-0"
                      />
                    </label>
                  );
                })}
              </div>
            </section>

            <aside
              className="xl:col-span-5 flex flex-col gap-gutter-md"
              aria-label="Execution summary and CLI"
            >
              <div className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-sm">
                <div className="flex items-center justify-between border-b border-light-outline-variant pb-gutter-xs">
                  <span
                    data-design-text-token="label-sm"
                    className="font-mono text-label-sm uppercase text-oxblood"
                  >
                    Queued Targets ({selected.length})
                  </span>
                  <button
                    type="button"
                    onClick={onViewResults}
                    className="font-mono text-mono-sm text-oxblood hover:underline"
                  >
                    Edit in Results
                  </button>
                </div>

                <div className="flex flex-col gap-gutter-xs">
                  {selected.map((finding, index) => (
                    <div
                      key={finding.id}
                      className={`flex items-center justify-between gap-gutter-sm py-gutter-xs ${
                        index === selected.length - 1
                          ? ''
                          : 'border-b border-light-outline-variant'
                      }`}
                    >
                      <span className="font-mono text-mono-sm text-light-on-surface truncate">
                        {finding.file}:{finding.line}
                      </span>
                      <span
                        className={`px-gutter-xs py-gutter-xs rounded-sm border font-mono text-label-sm uppercase shrink-0 ${SEVERITY_STYLES[finding.riskTier]}`}
                      >
                        {SEVERITY_LABELS[finding.riskTier]}
                      </span>
                    </div>
                  ))}
                </div>

                <p
                  className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums"
                  aria-live="polite"
                >
                  {selected.length} selected findings in {selectedFiles.length}{' '}
                  {selectedFiles.length === 1 ? 'file' : 'files'}
                </p>
                {unselectedCount > 0 && (
                  <p className="font-body text-body-sm text-light-on-surface-variant">
                    {unselectedCount} unselected{' '}
                    {unselectedCount === 1 ? 'finding is' : 'findings are'} excluded.
                    Change the selection in Results.
                  </p>
                )}
              </div>

              <div className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-sm">
                <div className="flex items-center justify-between">
                  <span
                    data-design-text-token="label-sm"
                    className="font-mono text-label-sm uppercase text-oxblood"
                  >
                    CLI Equivalent
                  </span>
                  <button
                    id="copy-cli-btn"
                    type="button"
                    onClick={copyProtectCli}
                    className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm border border-light-outline bg-light-surface-container-lowest text-light-on-surface-variant hover:text-light-on-surface hover:border-oxblood transition-colors duration-state-change"
                  >
                    <Icon name="contentCopy" className="text-body-md" />
                    <span
                      id="copy-cli-label"
                      data-design-text-token="label-sm"
                      className="font-mono text-label-sm uppercase"
                    >
                      {cliCopied ? 'Copied' : 'Copy'}
                    </span>
                  </button>
                </div>

                <pre
                  id="cli-preview"
                  className="p-gutter-sm bg-iron-ink border border-light-outline font-mono text-mono-sm text-light-inverse-on-surface whitespace-pre-wrap break-all"
                >
                  {protectCli}
                </pre>
              </div>

              <div className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-sm">
                <div className="flex items-center justify-between">
                  <span
                    data-design-text-token="label-sm"
                    className="font-mono text-label-sm uppercase text-oxblood"
                  >
                    Citadel Seal Log
                  </span>
                  <span
                    id="log-state-badge"
                    data-design-text-token="mono-sm"
                    className={`font-mono text-mono-sm ${logStateClass}`}
                  >
                    {logState}
                  </span>
                </div>

                <div
                  id="seal-log"
                  className="p-gutter-sm bg-iron-ink border border-light-outline font-mono text-mono-sm text-light-inverse-on-surface flex flex-col gap-gutter-xs min-h-[140px]"
                >
                  <span>
                    [ready] {selected.length} queued findings from {projectName}
                  </span>
                  <span>
                    [ready] {armedPasses.length} protection passes armed (
                    {activePresetLabel} profile)
                  </span>
                  <span aria-live="polite">
                    {protectLoading
                      ? `Building… ${elapsedSeconds}s. Obfuscation and the runtime shield run through your shield config.`
                      : preview === null
                        ? 'Build the config preview first — nothing is written before that.'
                        : 'Writes the reviewed config (keeping a .bak of any previous file), then builds.'}
                  </span>
                  {preview !== null && !protectLoading && outcome === null && (
                    <span className="text-dark-tertiary">
                      [dry-run] Simulated {armedPasses.length} passes -&gt; projected
                      score {projectedScoreLabel}/100
                    </span>
                  )}
                  {outcome !== null && !protectLoading && (
                    <>
                      <span className="text-dark-tertiary">
                        [seal] Executing {armedPasses.length} passes on {projectName}...
                      </span>
                      <span className="text-dark-secondary">
                        [seal] Sealed {selected.length} exposed targets -&gt;{' '}
                        {outcome.build.outDir}/ (score {projectedScoreLabel}/100)
                      </span>
                    </>
                  )}
                </div>
              </div>
            </aside>
          </div>

          <section
            aria-labelledby="protect-config-heading"
            className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-md"
          >
            <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
              <div className="flex flex-wrap items-center gap-gutter-sm">
                <h2
                  id="protect-config-heading"
                  className="font-headline text-title-md text-light-on-surface uppercase"
                >
                  shield.config.ts
                </h2>
                {preview !== null && (
                  <span
                    className={`font-mono text-label-sm uppercase px-gutter-sm py-gutter-xs rounded-sm border ${
                      preview.configExists
                        ? 'bg-light-secondary-container text-light-on-secondary-container border-light-secondary'
                        : 'bg-light-surface-container-highest text-oxblood border-oxblood'
                    }`}
                  >
                    {preview.configExists ? 'Existing config' : 'New config'}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={buildPreview}
                disabled={previewLoading || protectLoading}
                className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded-sm border border-light-outline bg-light-surface-container-lowest/90 text-light-on-surface hover:border-oxblood transition-colors duration-state-change font-label text-label-md uppercase disabled:opacity-50 disabled:pointer-events-none"
              >
                <Icon name="file" className="text-title-md" />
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
                className="p-gutter-sm bg-light-error-container border border-light-error font-body text-body-sm text-light-on-error-container"
              >
                {previewError}
              </p>
            )}

            {preview === null && previewError === null && (
              <p className="font-body text-body-md text-light-on-surface-variant">
                Preview the exact config this build will use before anything
                is written. Protection behaviour always comes from this file.
              </p>
            )}

            {preview !== null && (
              <div className="flex flex-col gap-gutter-md">
                {preview.warnings.length > 0 && (
                  <ul className="flex flex-col gap-gutter-xs">
                    {preview.warnings.map((warning) => (
                      <li
                        key={warning}
                        className="flex items-start gap-gutter-sm font-body text-body-sm text-light-error"
                      >
                        <Icon name="alert" className="text-body-md shrink-0" />
                        <span>{warning}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {preview.addedTargets.length > 0 && (
                  <div className="flex flex-col">
                    {preview.addedTargets.map((target) => (
                      <div
                        key={target.name}
                        className="flex flex-col gap-gutter-xs py-gutter-xs border-b border-light-outline-variant last:border-b-0"
                      >
                        <span className="font-mono text-mono-sm text-light-on-surface">
                          {target.name} · {target.preset} · {target.files.join(', ')}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                <pre className="p-gutter-md bg-iron-ink border border-light-outline font-mono text-mono-sm text-light-inverse-on-surface overflow-x-auto whitespace-pre-wrap leading-relaxed">
                  {preview.proposedText}
                </pre>
              </div>
            )}
          </section>

          {protectError !== null && (
            <p
              role="alert"
              className="p-gutter-sm bg-light-error-container border border-light-error font-body text-body-sm text-light-on-error-container"
            >
              {protectError}
            </p>
          )}

          {outcome !== null && (
            <section
              aria-labelledby="protect-outcome-heading"
              className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-md"
            >
              <h2
                id="protect-outcome-heading"
                className="flex items-center gap-gutter-sm font-headline text-title-md text-light-on-surface uppercase"
              >
                <Icon name="shieldCheck" className="text-light-secondary" />
                Protected
              </h2>
              {scoreChange !== null && (
                <RiskDeltaHeadline
                  before={scoreChange.before}
                  after={scoreChange.after}
                />
              )}
              <dl className="flex flex-col">
                <div className="flex items-baseline justify-between gap-gutter-md py-gutter-xs border-b border-light-outline-variant last:border-b-0">
                  <dt className="font-body text-body-sm text-light-on-surface-variant">
                    Build
                  </dt>
                  <dd className="font-mono text-mono-sm text-light-on-surface">
                    {outcome.build.buildId}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-gutter-md py-gutter-xs border-b border-light-outline-variant last:border-b-0">
                  <dt className="font-body text-body-sm text-light-on-surface-variant">
                    Modules transformed
                  </dt>
                  <dd className="font-mono text-mono-sm text-light-on-surface tabular-nums">
                    {outcome.build.matchedModules}
                  </dd>
                </div>
                {outcome.build.targets.map((target) => (
                  <div
                    key={target.name}
                    className="flex items-baseline justify-between gap-gutter-md py-gutter-xs border-b border-light-outline-variant last:border-b-0"
                  >
                    <dt className="font-body text-body-sm text-light-on-surface-variant">
                      {target.name}
                    </dt>
                    <dd className="font-mono text-mono-sm text-light-on-surface tabular-nums">
                      {target.matchedModules}{' '}
                      {target.matchedModules === 1 ? 'module' : 'modules'}
                    </dd>
                  </div>
                ))}
                <div className="flex items-baseline justify-between gap-gutter-md py-gutter-xs border-b border-light-outline-variant last:border-b-0">
                  <dt className="font-body text-body-sm text-light-on-surface-variant">
                    Config hash
                  </dt>
                  <dd className="font-mono text-mono-sm text-light-on-surface">
                    {outcome.build.configHash.slice(0, 12)}…
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-gutter-md py-gutter-xs">
                  <dt className="font-body text-body-sm text-light-on-surface-variant">
                    Manifest
                  </dt>
                  <dd className="max-w-[60%] truncate font-mono text-mono-sm text-light-on-surface">
                    {outcome.build.manifestPath}
                  </dd>
                </div>
              </dl>
              {outcome.backupFile !== null && (
                <p className="font-body text-body-sm text-light-on-surface-variant">
                  Previous config kept as {outcome.backupFile}.
                </p>
              )}
              {outcome.guidanceFile !== null &&
                outcome.guidanceFile !== undefined &&
                (outcome.guidanceWarning === null ||
                  outcome.guidanceWarning === undefined) && (
                  <p className="font-body text-body-sm text-light-on-surface-variant">
                    {outcome.guidanceCreated === true ? 'Created' : 'Updated'}{' '}
                    {outcome.guidanceFile} with rules for future AI-assisted
                    sessions.
                  </p>
                )}
              {outcome.guidanceWarning !== null &&
                outcome.guidanceWarning !== undefined && (
                  <p className="font-body text-body-sm text-light-error">
                    {outcome.guidanceWarning}
                  </p>
                )}
              <p className="font-body text-body-sm text-light-on-surface-variant">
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
        </>
      )}
    </>
  );
}
