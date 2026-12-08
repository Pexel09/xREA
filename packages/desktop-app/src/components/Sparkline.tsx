export interface SparklineProps {
  /** Scores in chronological order, each 0-100. */
  values: readonly number[];
  width?: number;
  height?: number;
  className?: string;
  label?: string;
}

/**
 * Clone-risk trend as a bare polyline: one point per stored scan, score on
 * the vertical axis (lower is safer, so a falling line is an improvement).
 * No axes, no tooltip, no invented data - an empty history draws nothing.
 */
export function Sparkline({
  values,
  width = 168,
  height = 44,
  className,
  label = 'Clone-risk trend',
}: SparklineProps) {
  const padding = 3;
  const innerWidth = Math.max(1, width - padding * 2);
  const innerHeight = Math.max(1, height - padding * 2);
  const points = values.map((value, index) => {
    const x =
      values.length === 1
        ? width - padding
        : padding + (index / (values.length - 1)) * innerWidth;
    const clamped = Math.max(0, Math.min(100, value));
    // Risk is the value: 100 sits at the top, so a falling line reads as
    // risk going down (the good direction).
    const y = padding + ((100 - clamped) / 100) * innerHeight;
    return { x, y };
  });
  const polyline = points.map((point) => `${point.x},${point.y}`).join(' ');
  const last = points[points.length - 1];

  return (
    <svg
      role="img"
      aria-label={`${label}: ${values.length === 0 ? 'no scans yet' : values.join(' → ')}`}
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      className={className}
      fill="none"
    >
      {points.length > 1 && (
        <polyline
          points={polyline}
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {last !== undefined && (
        <circle cx={last.x} cy={last.y} r="2.4" fill="currentColor" />
      )}
    </svg>
  );
}
