export type KpiTone = 'ink' | 'negative' | 'warning' | 'notice' | 'positive';

export interface KpiItem {
  label: string;
  value: string;
  tone?: KpiTone;
  unit?: string;
  sub?: string;
}

const TONE_STYLES: Record<KpiTone, string> = {
  ink: 'text-light-on-surface',
  negative: 'text-oxblood',
  warning: 'text-oxblood',
  notice: 'text-light-on-surface',
  positive: 'text-light-secondary',
};

export interface KpiStripProps {
  items: KpiItem[];
}

/**
 * Headline figures as one container split by hairlines — label over value,
 * tabular figures, colour only where a count needs a decision.
 */
export function KpiStrip({ items }: KpiStripProps) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-gutter-md">
      {items.map((item) => (
        <div
          key={item.label}
          className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-xs"
        >
          <p className="font-mono text-label-sm uppercase text-light-on-surface-variant">
            {item.label}
          </p>
          <div className="flex items-center gap-gutter-xs">
            <span
              className={`font-headline text-headline-lg tabular-nums ${TONE_STYLES[item.tone ?? 'ink']}`}
            >
              {item.value}
            </span>
            {item.unit !== undefined && (
              <span className="font-mono text-mono-sm text-light-on-surface-variant">
                {item.unit}
              </span>
            )}
          </div>
          {item.sub !== undefined && (
            <p className="font-body text-body-sm text-light-on-surface-variant">
              {item.sub}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}
