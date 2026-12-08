import { Icon } from './Icon';
import type { IconName } from './Icon';

interface ScanCheck {
  icon: IconName;
  name: string;
  source: string;
  description: string;
  dotClass: string;
}

const CHECKS: ScanCheck[] = [
  {
    icon: 'key',
    name: 'Secrets',
    source: 'gitleaks',
    description:
      'Hardcoded keys, tokens and internal URLs that would ship inside the JavaScript bundle.',
    dotClass: 'bg-negative',
  },
  {
    icon: 'alert',
    name: 'Vulnerabilities',
    source: 'semgrep',
    description:
      'Known-dangerous patterns such as eval, innerHTML sinks and weak hashes, flagged where they sit.',
    dotClass: 'bg-warning',
  },
  {
    icon: 'eye',
    name: 'Logic flags',
    source: 'Local model · Phase 5',
    description:
      'Exposed business rules a cloning tool could rebuild: pricing, auth and other readable logic.',
    dotClass: 'bg-notice',
  },
];

/** What every scan checks, in the order findings are reported. */
export function ScanChecksPanel() {
  return (
    <section
      aria-labelledby="scan-checks-heading"
      className="rounded-[20px] bg-panel p-5"
    >
      <h2 id="scan-checks-heading" className="text-base font-medium">
        What a scan checks
      </h2>
      <ul className="mt-2 divide-y divide-line/60">
        {CHECKS.map((check) => (
          <li key={check.name} className="flex items-start gap-3.5 py-3.5">
            <span className="mt-0.5 shrink-0 text-muted">
              <Icon name={check.icon} size={18} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                <span
                  aria-hidden="true"
                  className={`size-2 shrink-0 rounded-full ${check.dotClass}`}
                />
                <span className="text-sm font-medium">{check.name}</span>
                <span className="text-xs text-faint">{check.source}</span>
              </p>
              <p className="mt-1 max-w-2xl text-sm leading-6 text-muted">
                {check.description}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
