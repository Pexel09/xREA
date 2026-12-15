import { useEffect, useState } from 'react';
import { SeverityBadge } from './SeverityBadge';
import type { FixPromptSource } from '../bridge/fixPromptClient';
import type { FindingView } from '../results/findingView';

export interface FindingRowProps {
  finding: FindingView;
  selected: boolean;
  onToggle: (id: string) => void;
  /** When provided, expanding a finding loads its (cached) fix prompt. */
  fixPromptSource?: FixPromptSource;
}

type PromptState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; text: string }
  | { status: 'none' }
  | { status: 'error' };

/**
 * One finding: protection checkbox, severity pill, file:line, and an
 * expandable explanation with its rule, source and severity.
 */
export function FindingRow({
  finding,
  selected,
  onToggle,
  fixPromptSource,
}: FindingRowProps) {
  const [expanded, setExpanded] = useState(false);
  const [prompt, setPrompt] = useState<PromptState>({ status: 'idle' });
  const [copied, setCopied] = useState(false);

  // Build the prompt lazily on first expand; the source caches by finding
  // signature + file hash, so later expands are a lookup.
  useEffect(() => {
    if (!expanded || fixPromptSource === undefined || prompt.status !== 'idle') {
      return;
    }
    let cancelled = false;
    setPrompt({ status: 'loading' });
    fixPromptSource
      .getPromptFor(finding)
      .then((text) => {
        if (!cancelled) {
          setPrompt(text === null ? { status: 'none' } : { status: 'ready', text });
        }
      })
      .catch(() => {
        if (!cancelled) setPrompt({ status: 'error' });
      });
    return () => {
      cancelled = true;
    };
    // prompt.status intentionally gates the one-shot load per row mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded, fixPromptSource, finding]);

  const copyPrompt = () => {
    if (prompt.status !== 'ready') return;
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard
        .writeText(prompt.text)
        .then(() => setCopied(true), () => setCopied(false));
    }
  };
  const location =
    finding.column === null
      ? `${finding.file}:${finding.line}`
      : `${finding.file}:${finding.line}:${finding.column}`;

  const hasPills =
    finding.category === 'dependency' ||
    finding.category === 'architecture' ||
    finding.category === 'invariant';

  return (
    <>
      <tr className="row-in hover:bg-light-surface-container transition-colors duration-state-change">
        <td className="p-gutter-md">
          <input
            type="checkbox"
            checked={selected}
            onChange={() => onToggle(finding.id)}
            aria-label={`Include in protection pass: ${finding.title}`}
            className="finding-check rounded-sm bg-light-surface-container-lowest border-light-outline text-oxblood focus:ring-oxblood"
          />
        </td>
        <td className="p-gutter-md">
          <SeverityBadge tier={finding.riskTier} />
        </td>
        <td className="p-gutter-md">
          <div className="flex flex-col gap-gutter-xs">
            <button
              type="button"
              onClick={() => setExpanded((value) => !value)}
              aria-expanded={expanded}
              data-design-text-token="title-md"
              className="font-headline text-title-md text-light-on-surface hover:text-oxblood transition-colors duration-state-change text-left"
            >
              {finding.title}
            </button>
            <span
              data-design-text-token="body-sm"
              className="font-body text-body-sm text-light-on-surface-variant"
            >
              {finding.sourceLabel} · {finding.rule}
            </span>
            {hasPills && (
              <div className="flex flex-wrap gap-gutter-xs">
                {finding.category === 'dependency' && (
                  <span className="px-gutter-xs py-gutter-xs rounded-sm border border-light-outline bg-light-surface-container font-mono text-mono-sm text-light-on-surface-variant">
                    Known CVE
                  </span>
                )}
                {finding.category === 'architecture' && (
                  <span className="px-gutter-xs py-gutter-xs rounded-sm border border-light-outline bg-light-surface-container font-mono text-mono-sm text-light-on-surface-variant">
                    Architecture
                  </span>
                )}
                {finding.category === 'invariant' && (
                  <span className="px-gutter-xs py-gutter-xs rounded-sm border border-light-outline bg-light-surface-container font-mono text-mono-sm text-light-on-surface-variant">
                    Invariant
                  </span>
                )}
              </div>
            )}
          </div>
        </td>
        <td className="p-gutter-md font-mono text-mono-sm text-oxblood">{location}</td>
        <td className="p-gutter-md text-right">
          <span
            className={`finding-status font-mono text-label-sm uppercase ${
              selected ? 'text-light-secondary' : 'text-light-error'
            }`}
          >
            {selected ? 'Queued' : 'Exposed'}
          </span>
        </td>
      </tr>

      {expanded && (
        <tr>
          <td colSpan={5} className="p-gutter-md bg-light-surface-container">
            <div className="row-in flex flex-col gap-gutter-sm max-w-3xl">
              <p className="font-body text-body-md text-light-on-surface-variant">
                {finding.explanation}
              </p>
              <div className="flex flex-col gap-gutter-xs font-mono text-mono-sm text-light-on-surface-variant">
                <span>
                  Source <span className="text-light-on-surface">{finding.sourceLabel}</span>
                </span>
                <span>
                  Rule <span className="font-mono text-light-on-surface">{finding.rule}</span>
                </span>
                <span className="capitalize">
                  Tier <span className="text-light-on-surface">{finding.riskTier}</span>
                </span>
                <span className="capitalize">
                  Tool severity{' '}
                  <span className="text-light-on-surface">{finding.severity}</span>
                </span>
                {finding.advisoryUrl !== undefined && (
                  <span className="min-w-0">
                    Advisory{' '}
                    <span className="font-mono break-all text-light-on-surface">
                      {finding.advisoryUrl}
                    </span>
                  </span>
                )}
              </div>

              {fixPromptSource !== undefined && (
                <div className="flex flex-col gap-gutter-sm border-t border-light-outline-variant pt-gutter-md">
                  <div className="flex items-center justify-between gap-gutter-md">
                    <span className="font-headline text-title-md text-light-on-surface uppercase">
                      Fix Prompt
                    </span>
                    {prompt.status === 'ready' && (
                      <button
                        type="button"
                        onClick={copyPrompt}
                        className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm border border-light-outline bg-light-surface-container-lowest text-light-on-surface-variant hover:text-light-on-surface hover:border-oxblood transition-colors duration-state-change font-mono text-label-sm uppercase disabled:opacity-40 disabled:pointer-events-none"
                      >
                        {copied ? 'Copied' : 'Copy'}
                      </button>
                    )}
                  </div>
                  {prompt.status === 'loading' && (
                    <p className="font-body text-body-sm text-light-on-surface-variant">
                      Building fix prompt…
                    </p>
                  )}
                  {prompt.status === 'ready' && (
                    <pre className="p-gutter-sm bg-iron-ink border border-light-outline font-mono text-mono-sm text-light-inverse-on-surface overflow-x-auto whitespace-pre-wrap leading-relaxed">
                      {prompt.text}
                    </pre>
                  )}
                  {prompt.status === 'none' && (
                    <p className="font-body text-body-md text-light-on-surface-variant">
                      Fix prompts for logic findings are generated by the specialist
                      agents.
                    </p>
                  )}
                  {prompt.status === 'error' && (
                    <div
                      role="alert"
                      className="p-gutter-sm bg-light-error-container border border-light-error font-body text-body-sm text-light-on-error-container"
                    >
                      The fix prompt could not be built for this finding.
                    </div>
                  )}
                </div>
              )}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
