import type { ReactNode } from 'react';

export interface PrimaryButtonProps {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}

/** The one filled control per screen: inverted white pill, black label. */
export function PrimaryButton({
  children,
  onClick,
  disabled = false,
}: PrimaryButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex h-9 shrink-0 items-center gap-2 rounded-full bg-white px-4 text-sm font-medium whitespace-nowrap text-black transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
        disabled
          ? 'cursor-not-allowed opacity-50'
          : 'hover:bg-neutral-300'
      }`}
    >
      {children}
    </button>
  );
}
