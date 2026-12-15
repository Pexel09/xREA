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
    dotClass: 'bg-light-error',
  },
  {
    icon: 'alert',
    name: 'Vulnerabilities',
    source: 'semgrep',
    description:
      'Known-dangerous patterns such as eval, innerHTML sinks and weak hashes, flagged where they sit.',
    dotClass: 'bg-oxblood',
  },
  {
    icon: 'eye',
    name: 'Logic flags',
    source: 'Local model · Phase 5',
    description:
      'Exposed business rules a cloning tool could rebuild: pricing, auth and other readable logic.',
    dotClass: 'bg-light-tertiary',
  },
];

/** What every scan checks, in the order findings are reported. */
export function ScanChecksPanel() {
  return (
    <section
      aria-labelledby="scan-checks-heading"
      className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-md"
    >
      <h2
        id="scan-checks-heading"
        className="font-headline text-title-md text-light-on-surface uppercase"
      >
        What a scan checks
      </h2>
      <ul className="divide-y divide-light-outline-variant">
        {CHECKS.map((check) => (
          <li key={check.name} className="flex items-start gap-gutter-sm py-gutter-sm">
            <span className="mt-1 shrink-0 text-light-on-surface-variant">
              <Icon name={check.icon} size={18} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-x-gutter-sm gap-y-gutter-xs">
                <span
                  aria-hidden="true"
                  className={`w-2 h-2 rounded-full shrink-0 mt-1 ${check.dotClass}`}
                />
                <span className="font-body text-body-md text-light-on-surface">
                  {check.name}
                </span>
                <span className="font-mono text-mono-sm text-light-on-surface-variant">
                  {check.source}
                </span>
              </p>
              <p className="font-body text-body-sm text-light-on-surface-variant max-w-2xl">
                {check.description}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
