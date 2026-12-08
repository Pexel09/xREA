import { useEffect, useRef, useState } from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';

/**
 * Native drag-and-drop for adding projects. Tauri reports absolute paths for
 * dropped folders; the hook only decides when the overlay is visible and
 * hands the paths to the caller. Browser preview has no real filesystem
 * paths, so callers pass `enabled: false` there.
 */

export interface DragDropPayload {
  type: string;
  paths?: string[];
}

export type DragDropSubscribe = (
  handler: (payload: DragDropPayload) => void,
) => Promise<() => void>;

export interface UseProjectDragDropOptions {
  enabled: boolean;
  onDropPaths: (paths: string[]) => void;
  subscribe?: DragDropSubscribe;
}

function defaultSubscribe(
  handler: (payload: DragDropPayload) => void,
): Promise<() => void> {
  return getCurrentWebview().onDragDropEvent((event) =>
    handler(event.payload as DragDropPayload),
  );
}

export function useProjectDragDrop(
  options: UseProjectDragDropOptions,
): boolean {
  const [dragging, setDragging] = useState(false);
  const onDropRef = useRef(options.onDropPaths);
  onDropRef.current = options.onDropPaths;

  useEffect(() => {
    if (!options.enabled) {
      setDragging(false);
      return;
    }
    let disposed = false;
    let unlisten: (() => void) | null = null;
    const subscribe = options.subscribe ?? defaultSubscribe;

    void subscribe((payload) => {
      if (disposed) return;
      if (payload.type === 'enter' || payload.type === 'over') {
        setDragging(true);
      } else if (payload.type === 'leave') {
        setDragging(false);
      } else if (payload.type === 'drop') {
        setDragging(false);
        const paths = payload.paths ?? [];
        if (paths.length > 0) onDropRef.current(paths);
      }
    })
      .then((stop) => {
        if (disposed) stop();
        else unlisten = stop;
      })
      .catch(() => {
        // Drag-and-drop is unavailable: the picker still adds projects.
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [options.enabled, options.subscribe]);

  return dragging;
}
