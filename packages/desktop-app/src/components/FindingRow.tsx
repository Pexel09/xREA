import { useState } from 'react';
import { Icon } from './Icon';
import { SeverityBadge } from './SeverityBadge';
import type { FindingView } from '../results/findingView';

export interface FindingRowProps {
  finding: FindingView;
  selected: boolean;
  onToggle: (id: string) => void;
}

/**
 * One finding: protection checkbox, severity pill, file:line, and an
 * expandable explanation with its rule, source and severity.
 */
export function FindingRow({ finding, selected, onToggle }: FindingRowProps) {
  const [expanded, setExpanded] = useState(false);
  const location =
    finding.column === null
      ? `${finding.file}:${finding.line}`
      : `${finding.file}:${finding.line}:${finding.column}`;

  return (
    <div className="px-4 py-3 transition-colors hover:bg-raised/50 sm:px-5">
      <div className="flex items-start gap-3">
        <input
          type="checkbox"
          checked={selected}
          onChange={() => onToggle(finding.id)}
          aria-label={`Include in protection pass: ${finding.title}`}
          className="mt-1 size-[18px] shrink-0 cursor-pointer rounded accent-white"
        />
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          aria-expanded={expanded}
          className="min-w-0 flex-1 rounded text-left focus-visible:outline-2 focus-visible:outline-white"
        >
          <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span
              className={`text-sm font-medium ${selected ? 'text-ink' : 'text-muted'}`}
            >
              {finding.title}
            </span>
            <SeverityBadge tier={finding.riskTier} />
          </span>
          <span className="mt-0.5 block truncate font-mono text-xs text-faint">
            {location}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          aria-expanded={expanded}
          aria-label={expanded ? 'Collapse finding detail' : 'Expand finding detail'}
          className="mt-0.5 shrink-0 rounded p-1 text-faint transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-white"
        >
          <span
            className={`block transition-transform ${expanded ? 'rotate-180' : ''}`}
          >
            <Icon name="chevronDown" size={16} />
          </span>
        </button>
      </div>

      {expanded && (
        <div className="row-in pt-2.5 pl-[30px]">
          <p className="max-w-2xl text-sm leading-6 text-muted">{finding.explanation}</p>
          <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-faint">
            <span>
              Source <span className="text-muted">{finding.sourceLabel}</span>
            </span>
            <span>
              Rule <span className="font-mono text-muted">{finding.rule}</span>
            </span>
            <span className="capitalize">
              Tier <span className="text-muted">{finding.riskTier}</span>
            </span>
            <span className="capitalize">
              Tool severity <span className="text-muted">{finding.severity}</span>
            </span>
          </p>
        </div>
      )}
    </div>
  );
}
