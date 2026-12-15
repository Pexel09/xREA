import { describe, expect, it, vi } from 'vitest';
import {
  createNoopProjectWatch,
  createTauriProjectWatch,
} from './projectWatch';

function setup() {
  const calls: Array<{ command: string; args?: Record<string, unknown> }> = [];
  const handlers = new Set<(payload: unknown) => void>();
  let unlistened = 0;

  const invokeFn = vi.fn(
    async (command: string, args?: Record<string, unknown>) => {
      calls.push({ command, args });
      if (command === 'path_is_directory') return true;
      if (command === 'project_fingerprint') {
        return {
          exists: true,
          isDirectory: true,
          fileCount: 2,
          totalBytes: 20,
          newestMtimeMs: 5,
          digest: 'abc123',
          truncated: false,
        };
      }
      return undefined;
    },
  );
  const listenFn = vi.fn(
    async (_event: string, next: (payload: unknown) => void) => {
      handlers.add(next);
      return () => {
        unlistened += 1;
        handlers.delete(next);
      };
    },
  );

  return {
    invokeFn,
    listenFn,
    calls,
    emit: (payload: unknown) => {
      for (const handler of [...handlers]) handler(payload);
    },
    unlistened: () => unlistened,
  };
}

describe('createTauriProjectWatch', () => {
  it('validates the native fingerprint before it reaches state', async () => {
    const fake = setup();
    const watch = createTauriProjectWatch({
      invokeFn: fake.invokeFn,
      listenFn: fake.listenFn,
    });

    expect(await watch.fingerprint('C:\\Work\\App')).toEqual({
      exists: true,
      isDirectory: true,
      fileCount: 2,
      totalBytes: 20,
      newestMtimeMs: 5,
      digest: 'abc123',
      truncated: false,
    });
    expect(fake.calls[0]).toEqual({
      command: 'project_fingerprint',
      args: { root: 'C:\\Work\\App' },
    });
  });

  it('returns null for a malformed fingerprint or a failed path check', async () => {
    const watch = createTauriProjectWatch({
      invokeFn: async (command) => {
        if (command === 'project_fingerprint') return { exists: 'yes' };
        throw new Error('no access');
      },
      listenFn: async () => () => {},
    });

    expect(await watch.fingerprint('C:\\Work\\App')).toBeNull();
    expect(await watch.pathIsDirectory('C:\\Work\\App')).toBe(false);
  });

  it('only forwards events for the watched root and stops cleanly', async () => {
    const fake = setup();
    const watch = createTauriProjectWatch({
      invokeFn: fake.invokeFn,
      listenFn: fake.listenFn,
    });
    const onChanged = vi.fn();
    const stop = await watch.watch('C:\\Work\\App', onChanged);

    fake.emit({ root: 'C:\\Work\\Other' });
    expect(onChanged).not.toHaveBeenCalled();
    fake.emit({ root: 'C:\\Work\\App' });
    expect(onChanged).toHaveBeenCalledTimes(1);

    stop();
    expect(fake.unlistened()).toBe(1);
    expect(fake.invokeFn).toHaveBeenCalledWith('unwatch_project');
  });

  it('does not let an older cleanup stop the newer watch', async () => {
    const fake = setup();
    const watch = createTauriProjectWatch({
      invokeFn: fake.invokeFn,
      listenFn: fake.listenFn,
    });
    const first = vi.fn();
    const second = vi.fn();

    const stopFirst = await watch.watch('C:\\Work\\A', first);
    await watch.watch('C:\\Work\\B', second);
    stopFirst();

    expect(fake.unlistened()).toBe(1);
    expect(fake.invokeFn).not.toHaveBeenCalledWith('unwatch_project');
    fake.emit({ root: 'C:\\Work\\B' });
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });
});

describe('createNoopProjectWatch', () => {
  it('treats the browser preview as present with no fingerprint', async () => {
    const watch = createNoopProjectWatch();
    expect(await watch.pathIsDirectory('preview://sample-web-app')).toBe(true);
    expect(await watch.fingerprint('preview://sample-web-app')).toBeNull();
    const stop = await watch.watch('preview://sample-web-app', () => {});
    stop();
  });
});
