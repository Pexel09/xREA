import { Icon } from './Icon';

export interface DragDropOverlayProps {
  visible: boolean;
}

/** Full-window drop target hint while a folder is dragged over the app. */
export function DragDropOverlay({ visible }: DragDropOverlayProps) {
  if (!visible) return null;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-50 bg-light-surface-container/90 flex items-center justify-center p-gutter-lg"
    >
      <div className="border-2 border-oxblood bg-light-surface-container-low p-gutter-xl flex flex-col items-center gap-gutter-md text-center max-w-md">
        <Icon name="shield" className="text-headline-lg text-oxblood" />
        <p className="font-headline text-title-lg text-light-on-surface uppercase">
          Drop a project folder
        </p>
        <p className="font-body text-body-md text-light-on-surface-variant">
          It is added to your project list. Nothing is scanned automatically.
        </p>
      </div>
    </div>
  );
}
