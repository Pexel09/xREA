export interface BrandMarkProps {
  size?: number;
  className?: string;
}

/**
 * The xREA shield mark, copied path-for-path from the stitch desktop
 * sidebar brand SVG (viewBox 0 0 42 46): oxblood shield, blood-red X,
 * parchment inner X. Paired with the wordmark in Cinzel wherever used.
 */
export function BrandMark({ size = 34, className }: BrandMarkProps) {
  return (
    <svg
      width={size}
      height={(size * 46) / 42}
      viewBox="0 0 42 46"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M21 2L4 9V21.5C4 32.2 11.2 41.5 21 44.5C30.8 41.5 38 32.2 38 21.5V9L21 2Z"
        fill="#5A1E1B"
        stroke="#211B10"
        strokeWidth="1.4"
      />
      <path
        d="M13.5 14L28.5 30M28.5 14L13.5 30"
        stroke="#9E1B1B"
        strokeWidth="4.5"
        strokeLinecap="square"
      />
      <path
        d="M13.5 14L28.5 30M28.5 14L13.5 30"
        stroke="#FFF8F3"
        strokeWidth="1.4"
        strokeLinecap="square"
        strokeOpacity="0.85"
      />
    </svg>
  );
}
