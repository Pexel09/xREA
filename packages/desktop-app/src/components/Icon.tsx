import type { ReactNode } from 'react';

export type IconName =
  | 'mark'
  | 'overview'
  | 'scan'
  | 'results'
  | 'shield'
  | 'shieldCheck'
  | 'lock'
  | 'check'
  | 'chevronDown'
  | 'alert'
  | 'file'
  | 'play'
  | 'gear'
  | 'chart'
  | 'key'
  | 'eye'
  | 'plus'
  | 'x'
  | 'more'
  | 'grip';

const GLYPHS: Record<Exclude<IconName, 'mark'>, ReactNode> = {
  overview: (
    <>
      <rect x="4" y="4" width="7" height="7" rx="1.5" />
      <rect x="13" y="4" width="7" height="7" rx="1.5" />
      <rect x="4" y="13" width="7" height="7" rx="1.5" />
      <rect x="13" y="13" width="7" height="7" rx="1.5" />
    </>
  ),
  scan: (
    <>
      <path d="M4 8V6a2 2 0 0 1 2-2h2" />
      <path d="M16 4h2a2 2 0 0 1 2 2v2" />
      <path d="M20 16v2a2 2 0 0 1-2 2h-2" />
      <path d="M8 20H6a2 2 0 0 1-2-2v-2" />
      <path d="M7 12h10" />
    </>
  ),
  results: (
    <>
      <path d="M9 6h11" />
      <path d="M9 12h11" />
      <path d="M9 18h11" />
      <circle cx="4.5" cy="6" r="0.5" fill="currentColor" />
      <circle cx="4.5" cy="12" r="0.5" fill="currentColor" />
      <circle cx="4.5" cy="18" r="0.5" fill="currentColor" />
    </>
  ),
  shield: <path d="M12 3l7 2.8V11c0 4.6-3 7.8-7 9.2C8 18.8 5 15.6 5 11V5.8z" />,
  shieldCheck: (
    <>
      <path d="M12 3l7 2.8V11c0 4.6-3 7.8-7 9.2C8 18.8 5 15.6 5 11V5.8z" />
      <path d="M9 11.8l2 2 4-4.3" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10.5" width="14" height="9.5" rx="1.5" />
      <path d="M8.5 10.5V7.8a3.5 3.5 0 0 1 7 0v2.7" />
      <circle cx="12" cy="15.2" r="1.4" />
    </>
  ),
  check: <path d="M4.5 12.5l5 5L19.5 7" />,
  chevronDown: <path d="M6 9.5l6 6 6-6" />,
  alert: (
    <>
      <path d="M12 4L2.8 20h18.4z" />
      <path d="M12 10v4.2" />
      <circle cx="12" cy="17.2" r="0.5" fill="currentColor" />
    </>
  ),
  file: (
    <>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4" />
    </>
  ),
  play: <path d="M8 5.2v13.6L19 12z" />,
  gear: (
    <>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M12 3v2.4M12 18.6V21M3 12h2.4M18.6 12H21M5.6 5.6l1.7 1.7M16.7 16.7l1.7 1.7M18.4 5.6l-1.7 1.7M7.3 16.7l-1.7 1.7" />
    </>
  ),
  chart: (
    <>
      <path d="M5 20V11" />
      <path d="M12 20V4.8" />
      <path d="M19 20v-6.5" />
    </>
  ),
  key: (
    <>
      <circle cx="8" cy="15" r="4.2" />
      <path d="M11 12L20 3" />
      <path d="M16.5 6.5L19 9" />
      <path d="M13.8 9.2l2.5 2.5" />
    </>
  ),
  eye: (
    <>
      <path d="M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  plus: (
    <>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </>
  ),
  x: (
    <>
      <path d="M6 6l12 12" />
      <path d="M18 6L6 18" />
    </>
  ),
  more: (
    <>
      <circle cx="5" cy="12" r="1" fill="currentColor" />
      <circle cx="12" cy="12" r="1" fill="currentColor" />
      <circle cx="19" cy="12" r="1" fill="currentColor" />
    </>
  ),
  grip: (
    <>
      <circle cx="9" cy="6" r="1" fill="currentColor" />
      <circle cx="15" cy="6" r="1" fill="currentColor" />
      <circle cx="9" cy="12" r="1" fill="currentColor" />
      <circle cx="15" cy="12" r="1" fill="currentColor" />
      <circle cx="9" cy="18" r="1" fill="currentColor" />
      <circle cx="15" cy="18" r="1" fill="currentColor" />
    </>
  ),
};

export interface IconProps {
  name: IconName;
  size?: number;
  className?: string;
}

/** One outline icon set, 1.8px stroke. `mark` is the filled xREA tile. */
export function Icon({ name, size = 16, className }: IconProps) {
  if (name === 'mark') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        aria-hidden="true"
        className={className}
      >
        <rect x="2.5" y="2.5" width="19" height="19" rx="4.5" fill="#2f81f7" />
        <path
          d="M8 8l8 8M16 8l-8 8"
          stroke="#0b0c0e"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {GLYPHS[name]}
    </svg>
  );
}
