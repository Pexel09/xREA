import { invoke as tauriInvoke } from '@tauri-apps/api/core';
import { listen as tauriListen } from '@tauri-apps/api/event';
import { z } from 'zod';
import { hasTauriInternals } from '../bridge/appVersion';

/**
 * Native project-shell transport: path existence, file fingerprint for
 * stale detection, and the debounced recursive watcher. Browser preview has
 * no filesystem access, so it reports the folder as present and never marks
 * anything stale.
 */

export const projectFingerprintSchema = z.object({
  exists: z.boolean(),
  isDirectory: z.boolean(),
  fileCount: z.number().int().nonnegative(),
  totalBytes: z.number().int().nonnegative(),
  newestMtimeMs: z.number().int().nonnegative(),
  digest: z.string(),
  /** The walk hit its entry limit; the digest is not a complete snapshot. */
  truncated: z.boolean(),
});
export type ProjectFingerprint = z.infer<typeof projectFingerprintSchema>;

const fsChangedSchema = z.object({ root: z.string() });

export interface ProjectWatchTransport {
  dataSource: 'native' | 'none';
  pathIsDirectory: (path: string) => Promise<boolean>;
  fingerprint: (root: string) => Promise<ProjectFingerprint | null>;
  /** Resolves to a stop function. Calling it stops the OS watch. */
  watch: (root: string, onChanged: () => void) => Promise<() => void>;
  unwatch: () => Promise<void>;
  /** Opens the folder in the OS file manager (desktop only). */
  reveal: (path: string) => Promise<void>;
}

type InvokeFn = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
type ListenFn = (
  event: string,
  handler: (payload: unknown) => void,
) => Promise<() => void>;

export function createNoopProjectWatch(): ProjectWatchTransport {
  return {
    dataSource: 'none',
    async pathIsDirectory() {
      return true;
    },
    async fingerprint() {
      return null;
    },
    async watch() {
      return () => {};
    },
    async unwatch() {},
    async reveal() {},
  };
}

export interface TauriProjectWatchDeps {
  invokeFn?: InvokeFn;
  listenFn?: ListenFn;
}

export function createTauriProjectWatch(
  deps: TauriProjectWatchDeps = {},
): ProjectWatchTransport {
  const invokeFn: InvokeFn =
    deps.invokeFn ?? ((cmd, args) => tauriInvoke(cmd, args));
  const listenFn: ListenFn =
    deps.listenFn ??
    ((event, handler) =>
      tauriListen(event, (tauriEvent) => handler(tauriEvent.payload)));

  // Overlapping watch() calls must not let an old cleanup unwatch the new
  // project: every watch owns a sequence number and only the current one
  // may stop the native watcher. Native transitions are also serialized,
  // because `watch_project` replaces the previous watcher: an older call
  // completing late must never replace (or clear) a newer one.
  let watchSeq = 0;
  let nativeTail: Promise<unknown> = Promise.resolve();
  let nativePending = 0;

  function runNative<T>(operation: () => Promise<T>): Promise<T> {
    if (nativePending === 0) {
      // Nothing queued: start immediately so a plain stop stays synchronous.
      nativePending += 1;
      const started = operation();
      nativeTail = started.then(
        () => {
          nativePending -= 1;
        },
        () => {
          nativePending -= 1;
        },
      );
      return started;
    }
    const queued = nativeTail.then(operation, operation);
    nativePending += 1;
    nativeTail = queued.then(
      () => {
        nativePending -= 1;
      },
      () => {
        nativePending -= 1;
      },
    );
    return queued;
  }

  return {
    dataSource: 'native',

    async pathIsDirectory(path) {
      try {
        return (await invokeFn('path_is_directory', { path })) === true;
      } catch {
        // Unreadable is treated as missing: the UI offers relocate instead
        // of pretending the project is fine.
        return false;
      }
    },

    async fingerprint(root) {
      try {
        const raw = await invokeFn('project_fingerprint', { root });
        const parsed = projectFingerprintSchema.safeParse(raw);
        return parsed.success ? parsed.data : null;
      } catch {
        return null;
      }
    },

    async watch(root, onChanged) {
      const run = ++watchSeq;
      const stopListening = await listenFn('project-fs-changed', (payload) => {
        const parsed = fsChangedSchema.safeParse(payload);
        if (parsed.success && parsed.data.root === root) onChanged();
      });
      if (run !== watchSeq) {
        stopListening();
        return () => {};
      }
      try {
        await runNative(async () => {
          // A newer watch or an unwatch may have superseded this one while
          // it waited in the queue; the newer queued transition settles the
          // native watcher, so there is nothing to start here.
          if (run !== watchSeq) return;
          await invokeFn('watch_project', { root });
        });
      } catch (error) {
        stopListening();
        throw error;
      }
      if (run !== watchSeq) {
        // Overtaken while the native call was in flight. The newer
        // transition is queued behind this one and owns cleanup; clearing
        // the watcher here could stop the newer project's watch.
        stopListening();
        return () => {};
      }
      return () => {
        // Always drop this listener; only the current watch owns the
        // native watcher, so an older cleanup must not stop a newer one.
        stopListening();
        if (run !== watchSeq) return;
        watchSeq += 1;
        void runNative(() => invokeFn('unwatch_project')).catch(() => {});
      };
    },

    async unwatch() {
      watchSeq += 1;
      try {
        // Queued behind any pending watch so it stops whatever native
        // watcher that transition left behind.
        await runNative(() => invokeFn('unwatch_project'));
      } catch {
        // Nothing to stop if the watcher is already gone.
      }
    },

    async reveal(path) {
      // Not queued with watch transitions: opening Explorer is independent
      // of which project is currently watched.
      await invokeFn('reveal_project', { path });
    },
  };
}

export function createProjectWatchTransport(): ProjectWatchTransport {
  const inTauri =
    typeof window !== 'undefined' && hasTauriInternals(window);
  return inTauri ? createTauriProjectWatch() : createNoopProjectWatch();
}
