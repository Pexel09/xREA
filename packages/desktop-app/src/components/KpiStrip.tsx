export type KpiTone = 'ink' | 'negative' | 'warning' | 'notice' | 'positive';

export interface KpiItem {
  label: string;
  value: string;
  tone?: KpiTone;
}

const TONE_STYLES: Record<KpiTone, string> = {
  ink: 'text-ink',
  negative: 'text-negative',
  warning: 'text-warning',
  notice: 'text-notice',
  positive: 'text-positive',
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
    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-[20px] bg-line lg:grid-cols-4">
      {items.map((item) => (
        <div key={item.label} className="bg-panel px-5 py-4">
          <p className="text-xs text-muted">{item.label}</p>
          <p
            className={`mt-1 text-2xl font-normal tabular-nums ${TONE_STYLES[item.tone ?? 'ink']}`}
          >
            {item.value}
          </p>
        </div>
      ))}
    </div>
  );
}
