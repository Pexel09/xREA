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
      className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-ground/80 p-6"
    >
      <div className="rounded-[20px] border-2 border-dashed border-accent/60 bg-panel px-10 py-8 text-center">
        <p className="flex justify-center text-accent">
          <Icon name="plus" size={22} />
        </p>
        <p className="mt-2 text-base font-medium">Drop a project folder</p>
        <p className="mt-1 text-sm text-muted">
          It is added to your project list. Nothing is scanned automatically.
        </p>
      </div>
    </div>
  );
}
