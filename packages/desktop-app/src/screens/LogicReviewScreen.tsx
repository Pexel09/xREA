import { useEffect, useRef, useState } from 'react';
import { Icon } from '../components/Icon';
import { PrimaryButton } from '../components/PrimaryButton';
import { useLlmConsent } from '../hooks/useLlmConsent';
import { LLM_PROVIDERS, getProvider } from '../llm/providers';
import type { LlmProvider, LlmProviderId } from '../llm/providers';
import type { PreviewPayload } from '../llm/preview';
import type { PreviewTransport } from '../bridge/previewClient';
import type { LogicTransport } from '../bridge/logicClient';
import type { FindingView } from '../results/findingView';

export interface LogicReviewScreenProps {
  hasScanned: boolean;
  projectName: string;
  projectKey: string;
  previewRoot: string | null;
  findings: readonly FindingView[];
  previewTransport: PreviewTransport;
  logicTransport: LogicTransport;
  initialProviderId?: LlmProviderId;
  initialModel?: string;
  onLogicFindings: (
    findings: FindingView[],
    info: { providerId: LlmProviderId; modelId: string; durationMs: number },
  ) => void;
  onRunScan: () => void;
}

function formatConsentDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

/**
 * LLM consent flow (Phase 5): pick a provider (local Ollama by default),
 * review exactly which excerpts would be sent, and record per-project
 * consent before anything can leave the device. The local Ollama pass runs
 * only with matching saved consent and a reviewed preview; cloud providers
 * stay disabled until Phase 7 key storage.
 */
export function LogicReviewScreen({
  hasScanned,
  projectName,
  projectKey,
  previewRoot,
  findings,
  previewTransport,
  logicTransport,
  initialProviderId,
  initialModel,
  onLogicFindings,
  onRunScan,
}: LogicReviewScreenProps) {
  const [providerId, setProviderId] = useState<LlmProviderId>(() =>
    initialProviderId !== undefined && getProvider(initialProviderId) !== undefined
      ? initialProviderId
      : 'ollama',
  );
  const provider: LlmProvider = getProvider(providerId) ?? LLM_PROVIDERS[0]!;
  const [model, setModel] = useState<string>(
    () => initialModel ?? provider.defaultModel,
  );
  const [keyConfigured, setKeyConfigured] = useState<boolean | null>(null);
  const [cloudChecked, setCloudChecked] = useState(false);
  const [preview, setPreview] = useState<PreviewPayload | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [logicFindings, setLogicFindings] = useState<FindingView[] | null>(null);
  const [logicLoading, setLogicLoading] = useState(false);
  const [logicError, setLogicError] = useState<string | null>(null);
  // Bumped whenever the review inputs change (or a new preview/run starts)
  // so completions from stale inputs can be ignored.
  const inputsSeqRef = useRef(0);
  const logicSeqRef = useRef(0);

  // This screen does not remount when projectKey/findings change while it
  // stays open, so reset review state explicitly instead of showing —
  // or sending under consent — excerpts/results for the previous scan.
  useEffect(() => {
    inputsSeqRef.current += 1;
    logicSeqRef.current += 1;
    setPreview(null);
    setPreviewError(null);
    setPreviewLoading(false);
    setLogicFindings(null);
    setLogicError(null);
    setLogicLoading(false);
  }, [projectKey, previewRoot, findings]);

  // Invalidate any pending preview/pass on unmount so neither can
  // publish into App (findings/history) after leaving this screen.
  useEffect(
    () => () => {
      inputsSeqRef.current += 1;
      logicSeqRef.current += 1;
    },
    [],
  );

  useEffect(() => {
    if (provider.kind === 'local') {
      setKeyConfigured(true);
      return;
    }
    // Unknown until the check resolves; keeps Run disabled meanwhile.
    setKeyConfigured(null);
    let cancelled = false;
    logicTransport
      .hasApiKey(providerId)
      .then((configured) => {
        if (!cancelled) setKeyConfigured(configured);
      })
      .catch(() => {
        if (!cancelled) setKeyConfigured(false);
      });
    return () => {
      cancelled = true;
    };
  }, [provider.kind, providerId, logicTransport]);

  const consent = useLlmConsent(projectKey);
  const recordForProvider =
    consent.record?.providerId === providerId ? consent.record : null;

  const selectProvider = (next: LlmProvider) => {
    // Invalidate any in-flight pass for the previous provider.
    logicSeqRef.current += 1;
    setLogicLoading(false);
    setProviderId(next.id);
    setModel(next.defaultModel);
    setCloudChecked(false);
    setLogicFindings(null);
    setLogicError(null);
  };

  const changeModel = (value: string) => {
    // Invalidate any in-flight pass for the previous model and clear its
    // results, matching selectProvider; the preview itself is preserved.
    logicSeqRef.current += 1;
    setLogicLoading(false);
    setLogicFindings(null);
    setLogicError(null);
    setModel(value);
  };

  const canSaveConsent =
    provider.kind === 'local' ? model.trim().length > 0 : cloudChecked && model.trim().length > 0;

  const saveConsent = () => {
    consent.save(provider.id, model.trim());
  };

  const buildPreview = async () => {
    const seq = ++inputsSeqRef.current;
    // The previous preview (and results from it) must not remain runnable
    // while its replacement is being built.
    setPreview(null);
    setLogicFindings(null);
    setLogicError(null);
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const payload = await previewTransport.buildPreview(
        previewRoot,
        findings.map((finding) => ({
          file: finding.file,
          line: finding.line,
          column: finding.column,
          title: finding.title,
          category: finding.category,
        })),
      );
      if (seq !== inputsSeqRef.current) return;
      setPreview(payload);
    } catch (error) {
      if (seq !== inputsSeqRef.current) return;
      setPreviewError(
        typeof error === 'string'
          ? error
          : error instanceof Error
            ? error.message
            : 'The preview could not be built.',
      );
    } finally {
      if (seq === inputsSeqRef.current) {
        setPreviewLoading(false);
      }
    }
  };

  const consentMatchesModel =
    recordForProvider !== null && recordForProvider.modelId === model.trim();
  const canRun =
    (provider.kind === 'local' || keyConfigured === true) &&
    consentMatchesModel &&
    preview !== null &&
    !previewLoading;

  const runReason = !hasScanned
    ? null
    : logicLoading
      ? 'Running the logic pass…'
      : previewLoading
        ? 'Building the preview…'
        : provider.kind === 'cloud' && keyConfigured !== true
      ? `Add an API key for ${provider.name} in Settings first.`
      : recordForProvider === null
        ? 'Save project consent first.'
        : !consentMatchesModel
          ? 'Model changed since consent was saved. Save again.'
          : preview === null
            ? 'Build the preview first.'
            : `Sends only the preview above, to ${provider.name}.`;

  const runLogicPass = async () => {
    if (preview === null || !canRun || logicLoading) return;
    const seq = inputsSeqRef.current;
    const logicSeq = ++logicSeqRef.current;
    setLogicLoading(true);
    setLogicError(null);
    const startedAt = Date.now();
    try {
      const results = await logicTransport.runLogicPass({
        providerId: provider.id,
        model: model.trim(),
        payload: preview,
      });
      if (seq !== inputsSeqRef.current || logicSeq !== logicSeqRef.current) return;
      setLogicFindings(results);
      onLogicFindings(results, {
        providerId: provider.id,
        modelId: model.trim(),
        durationMs: Date.now() - startedAt,
      });
    } catch (error) {
      if (seq !== inputsSeqRef.current || logicSeq !== logicSeqRef.current) return;
      setLogicError(
        typeof error === 'string'
          ? error
          : error instanceof Error
            ? error.message
            : 'The logic pass could not finish.',
      );
    } finally {
      if (logicSeq === logicSeqRef.current) {
        setLogicLoading(false);
      }
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl leading-7 font-semibold">Logic review</h1>
        <p className="mt-1 max-w-2xl text-sm leading-6 text-muted">
          A semantic pass over {projectName} that flags exposed business logic a
          cloning tool could rebuild. Only the excerpts you approve below are
          ever candidates to send — secrets are never sent.
        </p>
      </div>

      {!hasScanned ? (
        <section className="rounded-[20px] bg-panel p-5">
          <div className="rounded-lg border border-dashed border-line px-6 py-10 text-center">
            <p className="flex justify-center text-faint">
              <Icon name="eye" size={22} />
            </p>
            <h2 className="mt-3 text-base font-medium">No scan to review yet</h2>
            <p className="mx-auto mt-1.5 max-w-md text-sm leading-6 text-muted">
              Logic review works from a scan’s findings. Run a scan first, then
              choose exactly what a model may see.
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
        <div className="grid items-start gap-6 lg:grid-cols-[380px_1fr]">
          <div className="space-y-6">
            <section
              aria-labelledby="provider-heading"
              className="rounded-[20px] bg-panel p-5"
            >
              <h2 id="provider-heading" className="text-base font-medium">
                Model provider
              </h2>
              <div
                role="radiogroup"
                aria-label="Model provider"
                className="mt-4 space-y-2.5"
              >
                {LLM_PROVIDERS.map((option) => {
                  const selected = option.id === providerId;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => selectProvider(option)}
                      className={`w-full rounded-[14px] p-3.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-white ${
                        selected
                          ? 'bg-raised ring-1 ring-white/50'
                          : 'bg-ground ring-1 ring-line hover:ring-faint'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <span className="text-sm font-medium">{option.name}</span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] leading-4 font-medium ${
                            option.kind === 'local'
                              ? 'bg-positivedim text-positive'
                              : 'bg-warningdim text-warning'
                          }`}
                        >
                          {option.kind === 'local' ? 'Local' : 'Cloud'}
                        </span>
                      </span>
                      <span className="mt-1 block text-xs leading-5 text-faint">
                        {option.blurb}
                      </span>
                    </button>
                  );
                })}
              </div>

              <label htmlFor="llm-model" className="mt-5 block text-sm font-medium">
                Model
              </label>
              <input
                id="llm-model"
                type="text"
                value={model}
                onChange={(event) => changeModel(event.target.value)}
                placeholder={provider.modelPlaceholder}
                className="mt-2 h-10 w-full rounded-lg border border-line bg-raised px-3 text-sm text-ink placeholder:text-faint focus-visible:outline-2 focus-visible:outline-white"
              />
              <p className="mt-1.5 text-xs text-faint">{provider.endpointLabel}</p>
            </section>

            <section
              aria-labelledby="consent-heading"
              className="rounded-[20px] bg-panel p-5"
            >
              <h2 id="consent-heading" className="text-base font-medium">
                Project consent
              </h2>

              {recordForProvider !== null ? (
                <div className="mt-3">
                  <p className="flex items-start gap-2.5 text-sm">
                    <Icon
                      name="shieldCheck"
                      size={18}
                      className="mt-0.5 shrink-0 text-positive"
                    />
                    <span>
                      <span className="font-medium">Saved for this project</span>
                      <span className="mt-0.5 block text-xs leading-5 text-faint">
                        {provider.name} · {recordForProvider.modelId} ·{' '}
                        {formatConsentDate(recordForProvider.consentedAt)}. Scope:
                        flagged excerpts only.
                      </span>
                    </span>
                  </p>
                  <button
                    type="button"
                    onClick={consent.revoke}
                    className="mt-3 text-sm text-muted transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-white"
                  >
                    Revoke consent
                  </button>
                </div>
              ) : provider.kind === 'local' ? (
                <div className="mt-3">
                  <p className="text-sm leading-6 text-muted">
                    {provider.retentionSummary} Saving records that this project
                    opted in — it sends nothing by itself.
                  </p>
                  {canSaveConsent ? (
                    <p className="mt-4">
                      <PrimaryButton onClick={saveConsent}>
                        Save for this project
                      </PrimaryButton>
                    </p>
                  ) : (
                    <button
                      type="button"
                      disabled
                      aria-disabled="true"
                      className="mt-4 inline-flex h-9 cursor-not-allowed items-center rounded-full border border-line px-4 text-sm text-muted"
                    >
                      Save for this project
                    </button>
                  )}
                </div>
              ) : (
                <div className="mt-3">
                  <div className="rounded-lg bg-warningdim px-4 py-3">
                    <p className="flex items-start gap-2.5 text-sm leading-6 text-warning">
                      <Icon name="alert" size={16} className="mt-1 shrink-0" />
                      <span>{provider.retentionSummary}</span>
                    </p>
                  </div>
                  <label className="mt-4 flex cursor-pointer items-start gap-2.5 text-sm leading-6 text-muted">
                    <input
                      type="checkbox"
                      checked={cloudChecked}
                      onChange={(event) => setCloudChecked(event.target.checked)}
                      className="mt-1 size-[18px] shrink-0 cursor-pointer rounded accent-white"
                    />
                    <span>
                      I understand flagged excerpts from {projectName} will be
                      sent to {provider.name} when I run the logic pass.
                    </span>
                  </label>
                  {canSaveConsent ? (
                    <p className="mt-4">
                      <PrimaryButton onClick={saveConsent}>
                        Save consent for this project
                      </PrimaryButton>
                    </p>
                  ) : (
                    <button
                      type="button"
                      disabled
                      aria-disabled="true"
                      className="mt-4 inline-flex h-9 cursor-not-allowed items-center rounded-full border border-line px-4 text-sm text-muted"
                    >
                      Save consent for this project
                    </button>
                  )}
                  {provider.requiresApiKey && (
                    <p className="mt-2.5 text-xs text-faint">
                      Keys live in Windows Credential Manager — manage them in
                      Settings. This screen never stores a key.
                    </p>
                  )}
                </div>
              )}
            </section>
          </div>

          <div className="space-y-6">
            <section
              aria-labelledby="preview-heading"
              className="rounded-[20px] bg-panel p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 id="preview-heading" className="text-base font-medium">
                  What would be sent
                </h2>
                <button
                  type="button"
                  onClick={() => void buildPreview()}
                  disabled={previewLoading}
                  className="inline-flex h-9 items-center gap-2 rounded-full border border-line px-4 text-sm text-muted transition-colors hover:border-faint hover:text-white disabled:cursor-wait disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                >
                  <Icon name="eye" size={16} />
                  {previewLoading ? 'Building…' : 'Build preview'}
                </button>
              </div>

              {previewError !== null && (
                <p role="alert" className="mt-4 text-sm text-negative">
                  {previewError}
                </p>
              )}

              {preview === null && previewError === null && (
                <div className="mt-4 rounded-lg border border-dashed border-line px-6 py-8 text-center">
                  <p className="text-sm leading-6 text-muted">
                    Build the preview to see the exact text a model would
                    receive. Building it sends nothing anywhere — secret lines
                    inside excerpts are replaced with a redaction marker.
                  </p>
                </div>
              )}

              {preview !== null && preview.files.length === 0 && (
                <p className="mt-4 text-sm leading-6 text-muted">
                  No non-secret findings to preview. Secrets are never sent to a
                  model.
                </p>
              )}

              {preview !== null && preview.files.length > 0 && (
                <div className="mt-4">
                  <p className="text-sm text-muted tabular-nums" aria-live="polite">
                    {preview.files.length}{' '}
                    {preview.files.length === 1 ? 'file' : 'files'} ·{' '}
                    {preview.findingsCount}{' '}
                    {preview.findingsCount === 1 ? 'finding' : 'findings'} ·{' '}
                    {preview.totalChars.toLocaleString('en-GB')} characters · ≈
                    {preview.estimatedTokens.toLocaleString('en-GB')} tokens
                  </p>
                  <div className="mt-4 space-y-4">
                    {preview.files.map((file) => (
                      <div key={file.file}>
                        <p className="font-mono text-[13px] font-medium">{file.file}</p>
                        {file.excerpts.map((excerpt, index) => (
                          <pre
                            key={index}
                            className="mt-2 overflow-x-auto rounded-lg bg-ground p-3.5 font-mono text-xs leading-5"
                          >
                            {excerpt.lines.map((line) => (
                              <span
                                key={line.lineNumber}
                                className={`block whitespace-pre ${
                                  line.redacted ? 'text-faint italic' : 'text-muted'
                                }`}
                              >
                                <span className="text-faint tabular-nums">
                                  {String(line.lineNumber).padStart(3, ' ')} |{' '}
                                </span>
                                {line.text}
                              </span>
                            ))}
                          </pre>
                        ))}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {logicError !== null && (
              <p
                role="alert"
                className="rounded-lg bg-negativedim px-4 py-3 text-sm leading-6 text-negative"
              >
                {logicError}
              </p>
            )}

            {logicFindings !== null && (
              <section
                aria-labelledby="logic-findings-heading"
                className="rounded-[20px] bg-panel p-5"
              >
                <h2 id="logic-findings-heading" className="text-base font-medium">
                  Logic findings ({logicFindings.length})
                </h2>
                {logicFindings.length === 0 ? (
                  <p className="mt-3 text-sm leading-6 text-muted">
                    The model found no exposed logic in these excerpts.
                  </p>
                ) : (
                  <ul className="mt-3 divide-y divide-line/60">
                    {logicFindings.map((finding) => (
                      <li key={finding.id} className="py-3 first:pt-1 last:pb-0">
                        <p className="text-sm text-ink">{finding.explanation}</p>
                        <p className="mt-1 font-mono text-xs text-faint">
                          {finding.file}:{finding.line} · {finding.severity} ·{' '}
                          {finding.sourceLabel}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="max-w-md text-sm leading-6 text-muted">{runReason}</p>
              {logicLoading ? (
                <button
                  type="button"
                  disabled
                  aria-disabled="true"
                  title={runReason ?? undefined}
                  className="inline-flex h-9 cursor-wait items-center gap-2 rounded-full border border-line px-4 text-sm text-muted"
                >
                  <Icon name="eye" size={16} />
                  Running…
                </button>
              ) : canRun ? (
                <PrimaryButton onClick={() => void runLogicPass()}>
                  <Icon name="eye" size={16} />
                  Run logic pass
                </PrimaryButton>
              ) : (
                <button
                  type="button"
                  disabled
                  aria-disabled="true"
                  title={runReason ?? undefined}
                  className="inline-flex h-9 cursor-not-allowed items-center gap-2 rounded-full border border-line px-4 text-sm text-muted"
                >
                  <Icon name="eye" size={16} />
                  Run logic pass
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
