import type { ReactNode } from 'react';

export interface PrimaryButtonProps {
  children: ReactNode;
  onClick: () => void;
}

/** The one filled control per screen: inverted white pill, black label. */
export function PrimaryButton({ children, onClick }: PrimaryButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex h-9 shrink-0 items-center gap-2 rounded-full bg-white px-4 text-sm font-medium whitespace-nowrap text-black transition-colors hover:bg-neutral-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
    >
      {children}
    </button>
  );
}
