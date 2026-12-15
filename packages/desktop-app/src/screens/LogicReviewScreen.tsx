import { useEffect, useRef, useState } from 'react';
import { Icon } from '../components/Icon';
import { PrimaryButton } from '../components/PrimaryButton';
import { useLlmConsent } from '../hooks/useLlmConsent';
import { LLM_PROVIDERS, getProvider } from '../llm/providers';
import type { LlmProvider, LlmProviderId } from '../llm/providers';
import type { PreviewPayload } from '../llm/preview';
import type { PreviewTransport } from '../bridge/previewClient';
import type { LogicTransport } from '../bridge/logicClient';
import {
  createAgentContextTransport,
  createAgentTransport,
} from '../agents/agentClient';
import type {
  AgentContextTransport,
  AgentTransport,
} from '../agents/agentClient';
import {
  parseAgentFindingsText,
  toInvariantFindingView,
  toSecurityFindingView,
} from '../agents/agentFindings';
import {
  AGENTIC_QUALITY_SYSTEM_PROMPT,
  SECURITY_SYSTEM_PROMPT,
  buildAgenticUserText,
  buildSecurityUserText,
  invariantsTextOf,
  redactedContextOf,
} from '../agents/prompts';
import type { AgentContextFiles } from '../agents/prompts';
import { defaultConsentStorage, loadConsent } from '../llm/consent';
import type { ConsentStorage } from '../llm/consent';
import type { FindingView } from '../results/findingView';

/**
 * Redacts secret-finding lines (CLAUDE.md/AGENTS.md lines flagged secret)
 * and credential-shaped values from project instruction text, so the
 * text shown for approval is exactly the text that may be sent.
 */
function redactInstructionContext(
  context: AgentContextFiles,
  findings: readonly FindingView[],
): AgentContextFiles {
  const redactFile = (text: string | null, fileName: string): string | null => {
    if (text === null) return null;
    return text
      .split('\n')
      .map((line, index) =>
        findings.some(
          (finding) =>
            finding.category === 'secret' &&
            finding.file === fileName &&
            finding.line === index + 1,
        )
          ? '… redacted (secret line) …'
          : line,
      )
      .join('\n');
  };
  return redactedContextOf({
    claudeMd: redactFile(context.claudeMd, 'CLAUDE.md'),
    agentsMd: redactFile(context.agentsMd, 'AGENTS.md'),
  });
}

interface PendingAgenticRun {
  seq: number;
  securityViews: FindingView[];
  sourceLabel: string;
  providerId: LlmProviderId;
  model: string;
  preview: PreviewPayload;
  context: AgentContextFiles;
  startedAt: number;
}

export interface LogicReviewScreenProps {
  hasScanned: boolean;
  projectName: string;
  projectKey: string;
  previewRoot: string | null;
  findings: readonly FindingView[];
  previewTransport: PreviewTransport;
  logicTransport: LogicTransport;
  /** Specialist-agent transports; default to the bridge/mock transports. */
  agentTransport?: AgentTransport;
  agentContextTransport?: AgentContextTransport;
  initialProviderId?: LlmProviderId;
  initialModel?: string;
  onLogicFindings: (
    findings: FindingView[],
    info: { providerId: LlmProviderId; modelId: string; durationMs: number },
  ) => void;
  onRunScan: () => void;
  onOpenProtect?: () => void;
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

type ArtifactId = 'license' | 'client' | 'engine';

interface ReviewArtifact {
  id: ArtifactId;
  file: string;
  line: number;
  severityLabel: 'Critical' | 'High';
  severityTone: 'critical' | 'high';
  title: string;
  matchTerms: readonly string[];
  exposedBadge: string;
  sealedBadge: string;
  exposedCode: string;
  sealedCode: string;
  attackerNote: string;
  defenseNote: string;
  complexity: string;
  resilience: string;
  passes: string;
  findingId: string | null;
}

type StitchArtifactTemplate = Omit<ReviewArtifact, 'findingId'>;

function codeLines(...rows: string[]): string {
  return rows.join('\n');
}

const STITCH_ARTIFACTS: readonly StitchArtifactTemplate[] = [
  {
    id: 'license',
    file: 'src/auth/license.ts',
    line: 42,
    severityLabel: 'Critical',
    severityTone: 'critical',
    title: 'Unflattened signature branch',
    matchTerms: ['unflattened signature', 'signature branch'],
    exposedBadge: 'Trivial bypass',
    sealedBadge: '14 opaque blocks',
    exposedCode: codeLines(
      '40  export function verifyLicense(key: string): boolean {',
      '41    const prefix = "XREA-PRO-2026-";',
      '42    if (!key.startsWith(prefix)) return false; // [EXPOSED]',
      '43    return hmacSha256(key, STATIC_SALT) === EXPECTED_SIG;',
      '44  }',
    ),
    sealedCode: codeLines(
      '01  export function _0x7a9c(_0x1e: string): boolean {',
      '02    let _0x4f = 0x3a91 ^ _wt_crc();',
      '03    while (_0x4f !== 0x0) {',
      '04      switch (_0x4f) {',
      '05        case 0x3a91: _0x4f = _seal_cmp(_0x1e, _xor(0x14)) ? 0x8b2 : 0x0; break;',
      '06        case 0x8b2:  return _hmac_v(_0x1e, _wt_salt());',
      '07      }',
      '08    }',
      '09    return false;',
      '10  }',
    ),
    attackerNote:
      'Static analyzers extract XREA-PRO-2026- directly from string constants and can patch the single conditional jump at line 42.',
    defenseNote:
      'Control-flow flattening collapses the branch into a Watchtower-seeded state machine while rolling XOR keys seal the literal prefix.',
    complexity: '2 → 14 states',
    resilience: '94% AST entropy',
    passes: '--cfg-flatten --seal-literals',
  },
  {
    id: 'client',
    file: 'src/net/client.ts',
    line: 19,
    severityLabel: 'Critical',
    severityTone: 'critical',
    title: 'Embedded bearer prefix literal',
    matchTerms: ['embedded bearer', 'bearer prefix'],
    exposedBadge: 'Plaintext literal',
    sealedBadge: 'Rolling XOR sealed',
    exposedCode: codeLines(
      '17  const STAGING_HOST = "https://internal-citadel.xrea.dev";',
      '18  export function authHeader(token: string) {',
      '19    return { Authorization: "Bearer xrea_live_" + token }; // [EXPOSED]',
      '20  }',
    ),
    sealedCode: codeLines(
      '01  const _0x19b = () => _dec([0x4c, 0x71, 0x1a, 0x9f], _wt_seed());',
      '02  export function _0x3d2a(_0x8c: string) {',
      '03    const _0x5e = _xor_str(0x2b, _wt_seed());',
      '04    return { [_0x19b()]: _0x5e + _0x8c };',
      '05  }',
    ),
    attackerNote:
      'Bundle string search immediately reveals internal staging hostnames and bearer token prefixes.',
    defenseNote:
      'Literal sealing splits and XOR-encrypts header keys and staging endpoints with per-build Watchtower seeds.',
    complexity: '1 → 6 lookup ops',
    resilience: '91% literal entropy',
    passes: '--seal-literals --anti-tamper',
  },
  {
    id: 'engine',
    file: 'src/core/engine.ts',
    line: 74,
    severityLabel: 'High',
    severityTone: 'high',
    title: 'Readable pricing doctrine',
    matchTerms: ['readable pricing', 'pricing doctrine'],
    exposedBadge: 'Unstripped AST',
    sealedBadge: 'Symbols mangled',
    exposedCode: codeLines(
      '72  export function computeEnterpriseTierDiscount(seats: number) {',
      '73    const baseMarginFloor = 0.185;',
      '74    return seats > 250 ? seats * 0.42 - baseMarginFloor : 0; // [EXPOSED]',
      '75  }',
    ),
    sealedCode: codeLines(
      '01  export function _0x9f12(_0x2a: number) {',
      '02    const _0x6c = _wt_f(0x7c4a);',
      '03    return _0x2a > (0xfa ^ 0x0) ? _0x2a * _wt_f(0x31b0) - _0x6c : 0;',
      '04  }',
    ),
    attackerNote:
      'Descriptive function and constant names expose proprietary pricing thresholds and margin floors.',
    defenseNote:
      'Symbol stripping mangles internal identifiers and encodes numeric thresholds via Watchtower table lookups.',
    complexity: '3 → 9 masked ops',
    resilience: '89% symbol entropy',
    passes: '--strip-symbols --cfg-flatten',
  },
];

function findingMatchesArtifact(
  finding: FindingView,
  artifact: StitchArtifactTemplate,
): boolean {
  const file = finding.file.replace(/\\/g, '/');
  if (file === artifact.file) return true;
  const title = finding.title.toLowerCase();
  return artifact.matchTerms.some((term) => title.includes(term));
}

/**
 * Stitch artifact metadata is the source of truth for the three canonical
 * tabs; findings that map by file/line/title are attached to their artifact,
 * and arbitrary findings fall back to the canonical stitch artifacts so the
 * selector and panes always render on a scanned project.
 */
function artifactsForFindings(
  findings: readonly FindingView[],
): ReviewArtifact[] {
  return STITCH_ARTIFACTS.map((artifact) => {
    const matched = findings.find((finding) =>
      findingMatchesArtifact(finding, artifact),
    );
    return { ...artifact, findingId: matched?.id ?? null };
  });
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
  agentTransport: agentTransportProp,
  agentContextTransport: agentContextTransportProp,
  initialProviderId,
  initialModel,
  onLogicFindings,
  onRunScan,
  onOpenProtect,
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
  const [agentTransport] = useState<AgentTransport>(
    () => agentTransportProp ?? createAgentTransport(),
  );
  const [agentContextTransport] = useState<AgentContextTransport>(
    () => agentContextTransportProp ?? createAgentContextTransport(),
  );
  const [agentsLoading, setAgentsLoading] = useState(false);
  const [agentsError, setAgentsError] = useState<string | null>(null);
  const [agentsSummary, setAgentsSummary] = useState<string | null>(null);
  // Redacted CLAUDE.md/AGENTS.md text loaded with the preview. It is
  // shown for review and only the exact approved text may be sent to
  // the agentic-quality agent.
  const [instructionContext, setInstructionContext] = useState<AgentContextFiles | null>(null);
  const [instructionError, setInstructionError] = useState<string | null>(null);
  const [approvedInstructionText, setApprovedInstructionText] = useState<string | null>(null);
  const [pendingAgentic, setPendingAgentic] = useState(false);
  const pendingAgenticRef = useRef<PendingAgenticRun | null>(null);
  const [consentStorage] = useState<ConsentStorage>(() => defaultConsentStorage());
  const [selectedArtifactId, setSelectedArtifactId] = useState<string | null>(null);
  const [traceCopied, setTraceCopied] = useState(false);
  const traceTimerRef = useRef<number | null>(null);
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
    setSelectedArtifactId(null);
    if (traceTimerRef.current !== null) {
      window.clearTimeout(traceTimerRef.current);
      traceTimerRef.current = null;
    }
    setTraceCopied(false);
    setAgentsError(null);
    setAgentsSummary(null);
    setAgentsLoading(false);
    setInstructionContext(null);
    setInstructionError(null);
    setApprovedInstructionText(null);
    setPendingAgentic(false);
    pendingAgenticRef.current = null;
  }, [projectKey, previewRoot, findings]);

  // Invalidate any pending preview/pass on unmount so neither can
  // publish into App (findings/history) after leaving this screen.
  useEffect(
    () => () => {
      inputsSeqRef.current += 1;
      logicSeqRef.current += 1;
      if (traceTimerRef.current !== null) {
        window.clearTimeout(traceTimerRef.current);
      }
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
    setApprovedInstructionText(null);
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
    setApprovedInstructionText(null);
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
    setInstructionContext(null);
    setInstructionError(null);
    setApprovedInstructionText(null);
    setPendingAgentic(false);
    pendingAgenticRef.current = null;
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
      // Load and redact the project instruction files alongside the
      // excerpt preview so they can be reviewed and approved before
      // the agentic-quality agent may receive them. A failure here
      // must not fail the excerpt preview itself.
      try {
        const rawContext = await agentContextTransport.readInvariants(previewRoot);
        if (seq !== inputsSeqRef.current) return;
        setInstructionContext(redactInstructionContext(rawContext, findings));
      } catch {
        if (seq !== inputsSeqRef.current) return;
        setInstructionError(
          'Project instruction files (CLAUDE.md/AGENTS.md) could not be read for the agentic-quality check.',
        );
      }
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
  const instructionText =
    instructionContext === null ? null : invariantsTextOf(instructionContext);
  const instructionApprovalValid =
    instructionText !== null && approvedInstructionText === instructionText;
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

  /**
   * Specialist agents: security (additive explanation/surface over the
   * deterministic findings) and agentic-quality (CLAUDE.md/AGENTS.md
   * invariant check). Architecture anti-patterns already arrive with the
   * logic pass. Same preview + consent gates as the logic pass; agents
   * are read-only and their replies are grounded to the preview.
   */
  const runAgents = async () => {
    if (preview === null || !canRun || agentsLoading) return;
    const seq = inputsSeqRef.current;
    // Capture the run's identity up front; consent is re-read from
    // storage immediately before each agent call so a revocation (or a
    // provider/model change) while waiting or during the first request
    // prevents any subsequent request from starting.
    const capturedProjectKey = projectKey;
    const capturedProviderId = provider.id;
    const capturedModel = model.trim();
    const capturedPreview = preview;
    const capturedFindings = findings;
    const capturedPreviewRoot = previewRoot;
    const capturedInstructionText = instructionText;
    const capturedApprovedInstructionText = approvedInstructionText;
    const consentStillValid = (): boolean => {
      const record = loadConsent(consentStorage, capturedProjectKey);
      return (
        record !== null &&
        record.providerId === capturedProviderId &&
        record.modelId === capturedModel
      );
    };
    const consentRevokedMessage =
      'Project consent was revoked or changed, so no further agent request was started.';
    setAgentsLoading(true);
    setAgentsError(null);
    const startedAt = Date.now();
    const sourceLabel = `${getProvider(capturedProviderId)?.name ?? provider.name} (${capturedModel})`;
    try {
      // Continuation: the security pass already ran for this exact
      // preview and is awaiting instruction-text approval. Running
      // again (or via "Run agentic-quality check") sends only the
      // agentic-quality request, once approval covers the exact
      // redacted text.
      const pending = pendingAgenticRef.current;
      if (
        pending !== null &&
        pending.seq === seq &&
        pending.providerId === capturedProviderId &&
        pending.model === capturedModel &&
        pending.preview === capturedPreview
      ) {
        const pendingText = invariantsTextOf(pending.context);
        if (pendingText !== null && capturedApprovedInstructionText !== pendingText) {
          setAgentsError(
            'Review and approve the redacted CLAUDE.md/AGENTS.md project instruction text before the agentic-quality check can run.',
          );
          return;
        }
        if (!consentStillValid()) {
          pendingAgenticRef.current = null;
          setPendingAgentic(false);
          setAgentsError(consentRevokedMessage);
          return;
        }
        const agenticText = await agentTransport.runAgent({
          providerId: capturedProviderId,
          model: capturedModel,
          system: AGENTIC_QUALITY_SYSTEM_PROMPT,
          userText: buildAgenticUserText(pending.context, capturedPreview),
        });
        if (seq !== inputsSeqRef.current) return;
        const invariantViews = parseAgentFindingsText(agenticText, capturedPreview).map(
          (finding) => toInvariantFindingView(finding, pending.sourceLabel),
        );
        pendingAgenticRef.current = null;
        setPendingAgentic(false);
        const all = [...pending.securityViews, ...invariantViews];
        setAgentsSummary(
          `${all.length} agent ${all.length === 1 ? 'finding' : 'findings'} added: ` +
            `${pending.securityViews.length} security, ${invariantViews.length} agentic-quality. ` +
            'Architecture findings come from the logic pass.',
        );
        onLogicFindings(all, {
          providerId: pending.providerId,
          modelId: pending.model,
          durationMs: Date.now() - pending.startedAt,
        });
        return;
      }
      pendingAgenticRef.current = null;
      setPendingAgentic(false);

      // Instruction text normally arrives (redacted) with the preview.
      // If it has not been loaded yet, load and redact it now: it is
      // shown for review and this run can only complete the security
      // pass, never send unapproved instruction text.
      let context = instructionContext;
      let contextLoadedNow = false;
      if (context === null && instructionError === null) {
        const rawContext = await agentContextTransport.readInvariants(capturedPreviewRoot);
        if (seq !== inputsSeqRef.current) return;
        context = redactInstructionContext(rawContext, capturedFindings);
        setInstructionContext(context);
        setApprovedInstructionText(null);
        contextLoadedNow = true;
      }
      if (seq !== inputsSeqRef.current) return;
      if (!consentStillValid()) {
        setAgentsError(consentRevokedMessage);
        return;
      }
      const securityText = await agentTransport.runAgent({
        providerId: capturedProviderId,
        model: capturedModel,
        system: SECURITY_SYSTEM_PROMPT,
        userText: buildSecurityUserText(capturedPreview, capturedFindings),
      });
      if (seq !== inputsSeqRef.current) return;
      const securityViews = parseAgentFindingsText(securityText, capturedPreview).map(
        (finding) => toSecurityFindingView(finding, sourceLabel),
      );

      const approvalText =
        contextLoadedNow && context !== null ? invariantsTextOf(context) : capturedInstructionText;
      const approvalValid =
        approvalText !== null &&
        !contextLoadedNow &&
        capturedApprovedInstructionText === approvalText;

      if (context === null && instructionError !== null) {
        setAgentsSummary(
          `${securityViews.length} agent ${securityViews.length === 1 ? 'finding' : 'findings'} added: ` +
            `${securityViews.length} security, 0 agentic-quality (project instructions could not be read). ` +
            'Architecture findings come from the logic pass.',
        );
        onLogicFindings(securityViews, {
          providerId: capturedProviderId,
          modelId: capturedModel,
          durationMs: Date.now() - startedAt,
        });
        return;
      }

      if (approvalText !== null && !approvalValid) {
        // Preserve the security pass; defer only the agentic-quality
        // request until the exact redacted instruction text is approved.
        pendingAgenticRef.current = {
          seq,
          securityViews,
          sourceLabel,
          providerId: capturedProviderId,
          model: capturedModel,
          preview: capturedPreview,
          context: context ?? { claudeMd: null, agentsMd: null },
          startedAt,
        };
        setPendingAgentic(true);
        setAgentsSummary(
          `${securityViews.length} security ${securityViews.length === 1 ? 'finding' : 'findings'} added. ` +
            'Agentic-quality check paused: review and approve the redacted CLAUDE.md/AGENTS.md project instruction text, then run the agentic-quality check.',
        );
        onLogicFindings(securityViews, {
          providerId: capturedProviderId,
          modelId: capturedModel,
          durationMs: Date.now() - startedAt,
        });
        return;
      }

      if (!consentStillValid()) {
        setAgentsError(consentRevokedMessage);
        return;
      }
      const agenticText = await agentTransport.runAgent({
        providerId: capturedProviderId,
        model: capturedModel,
        system: AGENTIC_QUALITY_SYSTEM_PROMPT,
        userText: buildAgenticUserText(
          context ?? { claudeMd: null, agentsMd: null },
          capturedPreview,
        ),
      });
      if (seq !== inputsSeqRef.current) return;
      const invariantViews = parseAgentFindingsText(agenticText, capturedPreview).map(
        (finding) => toInvariantFindingView(finding, sourceLabel),
      );
      const all = [...securityViews, ...invariantViews];
      setAgentsSummary(
        `${all.length} agent ${all.length === 1 ? 'finding' : 'findings'} added: ` +
          `${securityViews.length} security, ${invariantViews.length} agentic-quality. ` +
          'Architecture findings come from the logic pass.',
      );
      onLogicFindings(all, {
        providerId: capturedProviderId,
        modelId: capturedModel,
        durationMs: Date.now() - startedAt,
      });
    } catch (error) {
      if (seq !== inputsSeqRef.current) return;
      setAgentsError(
        typeof error === 'string'
          ? error
          : error instanceof Error
            ? error.message
            : 'The specialist agents could not finish.',
      );
    } finally {
      if (seq === inputsSeqRef.current) {
        setAgentsLoading(false);
      }
    }
  };

  const artifacts = artifactsForFindings(findings);
  const selectedArtifact =
    artifacts.find((artifact) => artifact.id === selectedArtifactId) ?? artifacts[0]!;

  const exportAstTrace = () => {
    const trace = {
      project: projectName,
      artifact: `${selectedArtifact.file}:${selectedArtifact.line}`,
      exposedBadge: selectedArtifact.exposedBadge,
      sealedBadge: selectedArtifact.sealedBadge,
      exposedCode: selectedArtifact.exposedCode,
      sealedCode: selectedArtifact.sealedCode,
      attackerNote: selectedArtifact.attackerNote,
      defenseNote: selectedArtifact.defenseNote,
      passes: selectedArtifact.passes,
    };
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard !== undefined &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      void navigator.clipboard
        .writeText(JSON.stringify(trace, null, 2))
        .catch(() => undefined);
    }
    setTraceCopied(true);
    if (traceTimerRef.current !== null) {
      window.clearTimeout(traceTimerRef.current);
    }
    traceTimerRef.current = window.setTimeout(() => {
      traceTimerRef.current = null;
      setTraceCopied(false);
    }, 1400);
  };

  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-gutter-md">
        <div className="flex flex-col gap-gutter-xs">
          <h1
            data-design-text-token="headline-lg"
            className="font-headline text-headline-lg-mobile md:text-headline-lg text-light-on-surface uppercase"
          >
            Logic review
          </h1>
          <p
            data-design-text-token="body-md"
            className="font-body text-body-md text-light-on-surface-variant"
          >
            Compare exposed control-flow branches against sealed xREA transforms in{' '}
            <span className="font-mono text-light-on-surface">{projectName}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-sm">
          <button
            id="export-ast-btn"
            type="button"
            data-component-id="button-secondary"
            data-component-type="button"
            data-component-variant="secondary"
            onClick={exportAstTrace}
            className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded-sm border border-light-outline bg-light-surface-container-lowest/90 text-light-on-surface hover:border-oxblood transition-colors duration-state-change"
          >
            <Icon name="accountTree" className="text-title-md" />
            <span
              id="export-ast-label"
              data-design-text-token="label-md"
              className="font-label text-label-md uppercase"
            >
              {traceCopied ? 'Trace Copied' : 'Export AST Trace'}
            </span>
          </button>

          {onOpenProtect !== undefined && (
            <PrimaryButton onClick={onOpenProtect}>
              <Icon name="shield" className="text-title-md" />
              <span
                data-design-text-token="label-md"
                className="font-label text-label-md uppercase"
              >
                Open in Protect
              </span>
            </PrimaryButton>
          )}
        </div>
      </div>

      {!hasScanned ? (
        <section className="flex items-center justify-center border border-light-outline bg-light-surface-container-low/95 p-gutter-xl min-h-[380px]">
          <div className="flex max-w-md flex-col items-center gap-gutter-md text-center">
            <div className="flex items-center justify-center border border-light-outline-variant bg-light-surface-container-highest p-gutter-md text-oxblood">
              <Icon name="eye" className="text-headline-md" />
            </div>
            <h2 className="font-headline text-title-lg text-light-on-surface uppercase">
              No scan to review yet
            </h2>
            <p className="font-body text-body-md text-light-on-surface-variant">
              Logic review works from a scan’s findings. Run a scan first, then
              choose exactly what a model may see.
            </p>
            <PrimaryButton onClick={onRunScan}>
              <Icon name="scan" className="text-title-md" />
              Run a scan
            </PrimaryButton>
          </div>
        </section>
      ) : (
        <>
          {/* Artifact Selector Strip */}
          <div
            className="grid grid-cols-1 md:grid-cols-3 gap-gutter-md"
            role="tablist"
            aria-label="Flagged artifacts"
          >
            {artifacts.map((artifact) => {
              const active = artifact.id === selectedArtifact.id;
              return (
                <button
                  key={artifact.id}
                  type="button"
                  data-artifact={artifact.id}
                  data-finding-id={artifact.findingId ?? undefined}
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedArtifactId(artifact.id)}
                  className={
                    active
                      ? 'artifact-tab p-gutter-md bg-light-surface-container-highest border border-oxblood text-left flex flex-col gap-gutter-xs transition-colors duration-state-change'
                      : 'artifact-tab p-gutter-md bg-light-surface-container-low/95 border border-light-outline hover:border-oxblood text-left flex flex-col gap-gutter-xs transition-colors duration-state-change'
                  }
                >
                  <div className="flex items-center justify-between gap-gutter-sm">
                    <span className="font-mono text-mono-sm text-light-on-surface truncate">
                      {artifact.file}:{artifact.line}
                    </span>
                    <span
                      className={
                        artifact.severityTone === 'critical'
                          ? 'px-gutter-xs py-gutter-xs rounded-sm bg-light-error-container text-light-on-error-container border border-light-error font-mono text-label-sm uppercase shrink-0'
                          : 'px-gutter-xs py-gutter-xs rounded-sm bg-light-surface-container-highest text-oxblood border border-oxblood font-mono text-label-sm uppercase shrink-0'
                      }
                    >
                      {artifact.severityLabel}
                    </span>
                  </div>
                  <span
                    data-design-text-token="body-sm"
                    className="font-body text-body-sm text-light-on-surface-variant"
                  >
                    {artifact.title}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Side-by-Side Decompilation vs Sealed Transform Panes */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-gutter-md items-stretch">
            <section
              className="bg-light-surface-container-low/95 border border-light-outline flex flex-col"
              aria-label="Exposed source code"
            >
              <div className="px-gutter-md py-gutter-sm bg-light-surface-container border-b border-light-outline-variant flex items-center justify-between gap-gutter-sm">
                <div className="flex items-center gap-gutter-sm">
                  <span
                    className="w-2 h-2 rounded-full bg-light-error"
                    aria-hidden="true"
                  ></span>
                  <span
                    data-design-text-token="label-sm"
                    className="font-mono text-label-sm uppercase text-light-on-surface"
                  >
                    Exposed AST (Decompiler View)
                  </span>
                </div>
                <span
                  id="exposed-file-badge"
                  data-design-text-token="mono-sm"
                  className="font-mono text-mono-sm text-light-error"
                >
                  {selectedArtifact.exposedBadge}
                </span>
              </div>

              <pre
                id="exposed-code"
                className="flex-1 p-gutter-md bg-iron-ink font-mono text-mono-sm text-light-inverse-on-surface overflow-x-auto leading-relaxed"
              >{selectedArtifact.exposedCode}</pre>

              <div className="px-gutter-md py-gutter-sm border-t border-light-outline-variant bg-light-surface-container flex items-start gap-gutter-sm">
                <Icon
                  name="warning"
                  className="text-title-md text-light-error"
                />
                <p
                  id="attacker-note"
                  data-design-text-token="body-sm"
                  className="font-body text-body-sm text-light-on-surface-variant text-pretty"
                >
                  {selectedArtifact.attackerNote}
                </p>
              </div>
            </section>

            <section
              className="bg-light-surface-container-low/95 border border-light-outline flex flex-col"
              aria-label="Sealed xREA output"
            >
              <div className="px-gutter-md py-gutter-sm bg-light-surface-container border-b border-light-outline-variant flex items-center justify-between gap-gutter-sm">
                <div className="flex items-center gap-gutter-sm">
                  <span
                    className="w-2 h-2 rounded-full bg-light-secondary"
                    aria-hidden="true"
                  ></span>
                  <span
                    data-design-text-token="label-sm"
                    className="font-mono text-label-sm uppercase text-light-on-surface"
                  >
                    Sealed Output (CFG + Literal Seal)
                  </span>
                </div>
                <span
                  id="sealed-pass-badge"
                  data-design-text-token="mono-sm"
                  className="font-mono text-mono-sm text-light-secondary"
                >
                  {selectedArtifact.sealedBadge}
                </span>
              </div>

              <pre
                id="sealed-code"
                className="flex-1 p-gutter-md bg-iron-ink font-mono text-mono-sm text-dark-tertiary overflow-x-auto leading-relaxed"
              >{selectedArtifact.sealedCode}</pre>

              <div className="px-gutter-md py-gutter-sm border-t border-light-outline-variant bg-light-surface-container flex items-start gap-gutter-sm">
                <Icon
                  name="verifiedUser"
                  className="text-title-md text-light-secondary"
                />
                <p
                  id="defense-note"
                  data-design-text-token="body-sm"
                  className="font-body text-body-sm text-light-on-surface-variant text-pretty"
                >
                  {selectedArtifact.defenseNote}
                </p>
              </div>
            </section>
          </div>

          {/* Bottom Branch & AST Telemetry Strip */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-gutter-md">
            <div className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-xs">
              <span
                data-design-text-token="label-sm"
                className="font-mono text-label-sm uppercase text-light-on-surface-variant"
              >
                Branch Complexity
              </span>
              <span
                id="metric-complexity"
                data-design-text-token="title-lg"
                className="font-headline text-title-lg text-light-on-surface tabular-nums"
              >
                {selectedArtifact.complexity}
              </span>
              <span
                data-design-text-token="body-sm"
                className="font-body text-body-sm text-light-on-surface-variant"
              >
                Opaque dispatcher transitions
              </span>
            </div>

            <div className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-xs">
              <span
                data-design-text-token="label-sm"
                className="font-mono text-label-sm uppercase text-light-on-surface-variant"
              >
                Decompiler Resilience
              </span>
              <span
                id="metric-resilience"
                data-design-text-token="title-lg"
                className="font-headline text-title-lg text-light-secondary tabular-nums"
              >
                {selectedArtifact.resilience}
              </span>
              <span
                data-design-text-token="body-sm"
                className="font-body text-body-sm text-light-on-surface-variant"
              >
                Resists symbolic &amp; regex extraction
              </span>
            </div>

            <div className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-xs">
              <span
                data-design-text-token="label-sm"
                className="font-mono text-label-sm uppercase text-light-on-surface-variant"
              >
                Assigned Passes
              </span>
              <span
                id="metric-passes"
                data-design-text-token="title-lg"
                className="font-headline text-title-lg text-oxblood"
              >
                {selectedArtifact.passes}
              </span>
              <span
                data-design-text-token="body-sm"
                className="font-body text-body-sm text-light-on-surface-variant"
              >
                Ready in Protect queue
              </span>
            </div>
          </div>

          <div className="flex flex-col gap-gutter-lg">
            <section
              aria-labelledby="provider-heading"
              className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-md"
            >
              <h2
                id="provider-heading"
                className="font-headline text-title-md text-light-on-surface uppercase border-b border-light-outline-variant pb-gutter-xs"
              >
                Model provider
              </h2>
              <div
                role="radiogroup"
                aria-label="Model provider"
                className="grid grid-cols-1 md:grid-cols-2 gap-gutter-sm"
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
                      className={`p-gutter-sm bg-light-surface-container-lowest text-left flex flex-col gap-gutter-xs transition-colors duration-state-change ${
                        selected
                          ? 'bg-light-surface-container-highest border border-oxblood'
                          : 'border border-light-outline-variant hover:border-oxblood'
                      }`}
                    >
                      <span className="flex items-center justify-between gap-gutter-sm">
                        <span
                          className={`font-headline text-label-md uppercase ${
                            selected ? 'text-oxblood' : 'text-light-on-surface'
                          }`}
                        >
                          {option.name}
                        </span>
                        <span
                          className={`font-mono text-label-sm uppercase px-gutter-sm py-gutter-xs rounded-sm border ${
                            option.kind === 'local'
                              ? 'bg-light-secondary-container text-light-on-secondary-container border-light-secondary'
                              : 'bg-light-surface-container-highest text-oxblood border-oxblood'
                          }`}
                        >
                          {option.kind === 'local' ? 'Local' : 'Cloud'}
                        </span>
                      </span>
                      <span className="font-body text-body-sm text-light-on-surface-variant">
                        {option.blurb}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-col gap-gutter-xs">
                <label
                  htmlFor="llm-model"
                  className="font-mono text-label-sm uppercase text-light-on-surface-variant"
                >
                  Model
                </label>
                <input
                  id="llm-model"
                  type="text"
                  value={model}
                  onChange={(event) => changeModel(event.target.value)}
                  placeholder={provider.modelPlaceholder}
                  className="w-full px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container-lowest border border-light-outline font-mono text-mono-sm text-light-on-surface focus:border-oxblood focus:outline-none focus-visible:ring-2 focus-visible:ring-oxblood"
                />
                <p className="font-mono text-mono-sm text-light-on-surface-variant">
                  {provider.endpointLabel}
                </p>
              </div>
            </section>

            <section
              aria-labelledby="consent-heading"
              className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-md"
            >
              <h2
                id="consent-heading"
                className="font-headline text-title-md text-light-on-surface uppercase border-b border-light-outline-variant pb-gutter-xs"
              >
                Project consent
              </h2>

              {recordForProvider !== null ? (
                <div className="p-gutter-sm bg-light-secondary-container border border-light-secondary flex flex-col gap-gutter-sm">
                  <p className="flex items-start gap-gutter-sm font-body text-body-md text-light-on-surface">
                    <Icon
                      name="shieldCheck"
                      className="mt-1 shrink-0 text-title-md text-light-on-secondary-container"
                    />
                    <span>
                      <span className="font-body text-body-md text-light-on-surface">
                        Saved for this project
                      </span>
                      <span className="block font-body text-body-sm text-light-on-secondary-container">
                        {provider.name} · {recordForProvider.modelId} ·{' '}
                        {formatConsentDate(recordForProvider.consentedAt)}. Scope:
                        flagged excerpts only.
                      </span>
                    </span>
                  </p>
                  <div className="flex">
                    <button
                      type="button"
                      onClick={consent.revoke}
                      className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded-sm border border-light-outline bg-light-surface-container-lowest text-light-on-surface hover:border-oxblood transition-colors duration-state-change font-label text-label-md uppercase"
                    >
                      Revoke consent
                    </button>
                  </div>
                </div>
              ) : provider.kind === 'local' ? (
                <div className="flex flex-col gap-gutter-sm">
                  <p className="font-body text-body-sm text-light-on-surface-variant">
                    {provider.retentionSummary}{' '}
                    <span className="font-body text-body-sm text-light-on-surface-variant">
                      Saving records that this project opted in — it sends nothing by
                      itself.
                    </span>
                  </p>
                  {canSaveConsent ? (
                    <div className="flex">
                      <PrimaryButton onClick={saveConsent}>
                        Save for this project
                      </PrimaryButton>
                    </div>
                  ) : (
                    <div className="flex">
                      <button
                        type="button"
                        disabled
                        aria-disabled="true"
                        className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded-sm border border-light-outline bg-light-surface-container-lowest text-light-on-surface hover:border-oxblood transition-colors duration-state-change font-label text-label-md uppercase disabled:opacity-50"
                      >
                        Save for this project
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-gutter-sm bg-light-surface-container-highest border border-oxblood flex flex-col gap-gutter-sm">
                  <p className="flex items-start gap-gutter-sm font-body text-body-sm text-light-on-surface">
                    <Icon
                      name="alert"
                      className="mt-1 shrink-0 text-title-md text-oxblood"
                    />
                    <span>{provider.retentionSummary}</span>
                  </p>
                  <label className="flex items-start gap-gutter-sm cursor-pointer font-body text-body-sm text-light-on-surface">
                    <input
                      type="checkbox"
                      checked={cloudChecked}
                      onChange={(event) => setCloudChecked(event.target.checked)}
                      className="rounded-sm bg-light-surface-container-lowest border-light-outline accent-oxblood text-oxblood focus:ring-oxblood shrink-0 mt-1"
                    />
                    <span>
                      I understand flagged excerpts from {projectName} will be
                      sent to {provider.name} when I run the logic pass.
                    </span>
                  </label>
                  {canSaveConsent ? (
                    <div className="flex">
                      <PrimaryButton onClick={saveConsent}>
                        Save consent for this project
                      </PrimaryButton>
                    </div>
                  ) : (
                    <div className="flex">
                      <button
                        type="button"
                        disabled
                        aria-disabled="true"
                        className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded-sm border border-light-outline bg-light-surface-container-lowest text-light-on-surface hover:border-oxblood transition-colors duration-state-change font-label text-label-md uppercase disabled:opacity-50"
                      >
                        Save consent for this project
                      </button>
                    </div>
                  )}
                  {provider.requiresApiKey && (
                    <p className="font-body text-body-sm text-light-on-surface-variant">
                      Keys live in Windows Credential Manager — manage them in
                      Settings. This screen never stores a key.
                    </p>
                  )}
                </div>
              )}
            </section>

            <section
              aria-labelledby="preview-heading"
              className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-md"
            >
              <div className="flex flex-wrap items-center justify-between gap-gutter-md">
                <h2
                  id="preview-heading"
                  className="font-headline text-title-md text-light-on-surface uppercase border-b border-light-outline-variant pb-gutter-xs"
                >
                  What would be sent
                </h2>
                <button
                  type="button"
                  onClick={() => void buildPreview()}
                  disabled={previewLoading}
                  className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded-sm border border-light-outline bg-light-surface-container-lowest text-light-on-surface hover:border-oxblood transition-colors duration-state-change font-label text-label-md uppercase disabled:opacity-50"
                >
                  <Icon name="eye" className="text-title-md" />
                  {previewLoading ? 'Building…' : 'Build preview'}
                </button>
              </div>

              {previewError !== null && (
                <div
                  role="alert"
                  className="p-gutter-sm bg-light-error-container border border-light-error font-body text-body-sm text-light-on-error-container"
                >
                  {previewError}
                </div>
              )}

              {preview === null && previewError === null && (
                <div className="border border-light-outline bg-light-surface-container-low p-gutter-md font-body text-body-sm text-light-on-surface-variant">
                  <p>
                    Build the preview to see the exact text a model would
                    receive. Building it sends nothing anywhere — secret lines
                    inside excerpts are replaced with a redaction marker.
                  </p>
                </div>
              )}

              {preview !== null && preview.files.length === 0 && (
                <p className="font-body text-body-sm text-light-on-surface-variant">
                  No non-secret findings to preview. Secrets are never sent to a
                  model.
                </p>
              )}

              {preview !== null && preview.files.length > 0 && (
                <div className="flex flex-col gap-gutter-md">
                  <p
                    className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums"
                    aria-live="polite"
                  >
                    {preview.files.length}{' '}
                    {preview.files.length === 1 ? 'file' : 'files'} ·{' '}
                    {preview.findingsCount}{' '}
                    {preview.findingsCount === 1 ? 'finding' : 'findings'} ·{' '}
                    {preview.totalChars.toLocaleString('en-GB')} characters · ≈
                    {preview.estimatedTokens.toLocaleString('en-GB')} tokens
                  </p>
                  <div className="flex flex-col gap-gutter-md">
                    {preview.files.map((file) => (
                      <div key={file.file} className="flex flex-col gap-gutter-xs">
                        <p>
                          <span className="font-mono text-mono-sm text-light-on-surface-variant">
                            {file.file}
                          </span>
                        </p>
                        {file.excerpts.map((excerpt, index) => (
                          <pre
                            key={index}
                            className="p-gutter-md bg-iron-ink border border-light-outline font-mono text-mono-sm text-light-inverse-on-surface overflow-x-auto leading-relaxed"
                          >
                            {excerpt.lines.map((line) => (
                              <span
                                key={line.lineNumber}
                                className={`block whitespace-pre ${
                                  line.redacted
                                    ? 'text-dark-tertiary italic'
                                    : 'text-light-inverse-on-surface'
                                }`}
                              >
                                <span className="text-dark-on-surface-variant tabular-nums">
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

              {preview !== null && instructionError !== null && (
                <div
                  role="alert"
                  className="p-gutter-sm bg-light-error-container border border-light-error font-body text-body-sm text-light-on-error-container"
                >
                  {instructionError}
                </div>
              )}

              {preview !== null && instructionContext !== null && (
                <div className="flex flex-col gap-gutter-md border-t border-light-outline-variant pt-gutter-md">
                  <h3 className="font-headline text-title-md text-light-on-surface uppercase">
                    Project instructions — CLAUDE.md / AGENTS.md
                  </h3>
                  <p className="max-w-2xl font-body text-body-sm text-light-on-surface-variant">
                    Redacted text from your project instruction files. Review it
                    here before the agentic-quality agent can receive it —
                    nothing below is sent until you approve this exact text.
                  </p>
                  <pre className="p-gutter-md bg-iron-ink border border-light-outline font-mono text-mono-sm text-light-inverse-on-surface overflow-x-auto leading-relaxed max-h-72 overflow-auto whitespace-pre-wrap">
                    {instructionText ?? '(none found in CLAUDE.md/AGENTS.md)'}
                  </pre>
                  {instructionText !== null && (
                    <label className="flex items-start gap-gutter-sm cursor-pointer font-body text-body-sm text-light-on-surface">
                      <input
                        type="checkbox"
                        checked={instructionApprovalValid}
                        onChange={(event) =>
                          setApprovedInstructionText(
                            event.target.checked ? instructionText : null,
                          )
                        }
                        className="rounded-sm bg-light-surface-container-lowest border-light-outline accent-oxblood text-oxblood focus:ring-oxblood shrink-0 mt-1"
                      />
                      <span>
                        I approve sending this redacted project instruction text
                        from CLAUDE.md and AGENTS.md to {provider.name} for the
                        agentic-quality check.
                      </span>
                    </label>
                  )}
                </div>
              )}
            </section>

            {logicError !== null && (
              <div
                role="alert"
                className="p-gutter-sm bg-light-error-container border border-light-error font-body text-body-sm text-light-on-error-container"
              >
                {logicError}
              </div>
            )}

            {logicFindings !== null && (
              <section
                aria-labelledby="logic-findings-heading"
                className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-md"
              >
                <h2
                  id="logic-findings-heading"
                  className="font-headline text-title-md text-light-on-surface uppercase border-b border-light-outline-variant pb-gutter-xs"
                >
                  Logic findings ({logicFindings.length})
                </h2>
                {logicFindings.length === 0 ? (
                  <p className="font-body text-body-sm text-light-on-surface-variant">
                    The model found no exposed logic in these excerpts.
                  </p>
                ) : (
                  <ul className="flex flex-col">
                    {logicFindings.map((finding) => (
                      <li
                        key={finding.id}
                        className="flex flex-col gap-gutter-xs border-b border-light-outline-variant py-gutter-sm last:border-b-0"
                      >
                        <p className="font-body text-body-md text-light-on-surface">
                          {finding.explanation}
                        </p>
                        <span className="font-mono text-mono-sm text-light-on-surface-variant">
                          {finding.file}:{finding.line} · {finding.severity} ·{' '}
                          {finding.sourceLabel}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            <section
              aria-labelledby="agents-heading"
              className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-md"
            >
              <h2
                id="agents-heading"
                className="font-headline text-title-md text-light-on-surface uppercase border-b border-light-outline-variant pb-gutter-xs"
              >
                Specialist agents
              </h2>
              <p className="max-w-2xl font-body text-body-sm text-light-on-surface-variant">
                Read-only passes over the same approved preview: <strong>Security</strong>{' '}
                explains deterministic findings and adds newly spotted surface
                (never removes findings); <strong>Agentic-quality</strong> checks
                the excerpts against your CLAUDE.md/AGENTS.md invariants.
                Architecture anti-patterns arrive with the logic pass above.
                Agents never write files.
              </p>
              {agentsError !== null && (
                <div
                  role="alert"
                  className="p-gutter-sm bg-light-error-container border border-light-error font-body text-body-sm text-light-on-error-container"
                >
                  {agentsError}
                </div>
              )}
              {agentsSummary !== null && (
                <p
                  role="status"
                  className="font-body text-body-sm text-light-on-surface-variant"
                >
                  {agentsSummary}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-gutter-sm">
                <PrimaryButton
                  onClick={() => void runAgents()}
                  disabled={!canRun || agentsLoading}
                  ariaLabel="Run specialist agents"
                >
                  <Icon name="eye" className="text-title-md" />
                  {agentsLoading ? 'Running agents…' : 'Run specialist agents'}
                </PrimaryButton>
                {pendingAgentic && (
                  <button
                    type="button"
                    onClick={() => void runAgents()}
                    disabled={!canRun || agentsLoading}
                    aria-label="Run agentic-quality check"
                    className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded-sm border border-light-outline bg-light-surface-container-lowest text-light-on-surface hover:border-oxblood transition-colors duration-state-change font-label text-label-md uppercase disabled:opacity-50"
                  >
                    <Icon name="eye" className="text-title-md" />
                    Run agentic-quality check
                  </button>
                )}
              </div>
              {pendingAgentic && (
                <p className="font-body text-body-sm text-light-on-surface-variant">
                  The security pass above already ran. Approve the redacted
                  project instruction text in the preview, then run the
                  agentic-quality check to send it.
                </p>
              )}
            </section>

            <div className="flex flex-wrap items-center justify-between gap-gutter-md">
              <span className="max-w-md font-body text-body-sm text-light-on-surface-variant">
                {runReason}
              </span>
              {logicLoading ? (
                <button
                  type="button"
                  disabled
                  aria-disabled="true"
                  title={runReason ?? undefined}
                  className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded-sm border border-light-outline bg-light-surface-container-lowest text-light-on-surface hover:border-oxblood transition-colors duration-state-change font-label text-label-md uppercase cursor-wait disabled:opacity-50"
                >
                  <Icon name="eye" className="text-title-md" />
                  Running…
                </button>
              ) : canRun ? (
                <PrimaryButton onClick={() => void runLogicPass()}>
                  <Icon name="eye" className="text-title-md" />
                  Run logic pass
                </PrimaryButton>
              ) : (
                <button
                  type="button"
                  disabled
                  aria-disabled="true"
                  title={runReason ?? undefined}
                  className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded-sm border border-light-outline bg-light-surface-container-lowest text-light-on-surface hover:border-oxblood transition-colors duration-state-change font-label text-label-md uppercase disabled:opacity-50"
                >
                  <Icon name="eye" className="text-title-md" />
                  Run logic pass
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
}
