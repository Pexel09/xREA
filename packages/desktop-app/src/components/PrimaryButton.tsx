import type { ReactNode } from 'react';

export interface PrimaryButtonProps {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  /**
   * Accessible name when the visible label is the Citadel copy
   * (e.g. "Run Full Scan") but the established action name stays stable.
   */
  ariaLabel?: string;
}

/** The one filled control per screen: solid oxblood block, parchment label. */
export function PrimaryButton({
  children,
  onClick,
  disabled = false,
  ariaLabel,
}: PrimaryButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      className="inline-flex items-center justify-center gap-gutter-xs px-gutter-lg py-gutter-sm rounded-sm bg-oxblood hover:bg-light-primary text-light-on-primary border border-light-primary transition-colors duration-state-change font-label text-label-md uppercase whitespace-nowrap shrink-0 disabled:opacity-50 disabled:pointer-events-none"
    >
      {children}
    </button>
  );
}
