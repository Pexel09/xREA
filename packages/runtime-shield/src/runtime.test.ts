import { describe, expect, it } from 'vitest';
import type { CompiledRuntimeAction, CompiledRuntimePolicy } from './policy.js';
import {
  runtimeEntry,
  type RuntimeDocument,
  type RuntimeElement,
  type RuntimeStorage,
  type RuntimeWindow,
} from './runtime.js';

interface FakeTimer {
  readonly at: number;
  readonly run: () => void;
}

interface FakeClock {
  now: number;
  nextId: number;
  readonly timers: Map<number, FakeTimer>;
}

interface FakeElement extends RuntimeElement {
  readonly tag: string;
  readonly children: RuntimeElement[];
  textContent: string;
  readonly style: { cssText: string };
  appendChild(child: RuntimeElement): void;
}

interface FakeDocument extends RuntimeDocument {
  readonly created: FakeElement[];
  readonly body: FakeElement;
  readonly documentElement: FakeElement;
}

interface FakeWindow extends RuntimeWindow {
  readonly reloads: number;
  readonly assigned: string[];
  readonly storageData: Map<string, string>;
}

interface WindowOptions {
  readonly outerWidth?: number;
  readonly innerWidth?: number;
  readonly outerHeight?: number;
  readonly innerHeight?: number;
  readonly webdriver?: boolean;
  readonly epoch?: number;
  readonly fetch?: RuntimeWindow['fetch'];
  readonly crypto?: RuntimeWindow['crypto'];
  readonly document?: RuntimeDocument;
}

const EPOCH = 1_700_000_000_000;

function createClock(): FakeClock {
  return { now: 0, nextId: 1, timers: new Map() };
}

function advance(clock: FakeClock, milliseconds: number): void {
  const target = clock.now + milliseconds;

  for (let guard = 0; guard < 1000; guard++) {
    let dueId: number | null = null;
    let due: FakeTimer | null = null;

    for (const [id, timer] of clock.timers) {
      if (timer.at > target) {
        continue;
      }

      if (due === null || timer.at < due.at) {
        due = timer;
        dueId = id;
      }
    }

    if (due === null || dueId === null) {
      break;
    }

    clock.timers.delete(dueId);
    clock.now = Math.max(clock.now, due.at);
    due.run();
  }

  clock.now = target;
}

async function flush(): Promise<void> {
  for (let index = 0; index < 8; index++) {
    await Promise.resolve();
  }
}

function createWindow(clock: FakeClock, options: WindowOptions = {}): FakeWindow {
  const storageData = new Map<string, string>();
  const state = { reloads: 0, assigned: [] as string[] };
  const location = {
    reload(): void {
      state.reloads += 1;
    },
    assign(url: string): void {
      state.assigned.push(url);
    },
  };
  const storage: RuntimeStorage = {
    getItem(key) {
      return storageData.get(key) ?? null;
    },
    setItem(key, value) {
      storageData.set(key, value);
    },
  };

  return {
    document: options.document,
    setTimeout(handler, timeout = 0) {
      const id = clock.nextId;
      clock.nextId += 1;
      clock.timers.set(id, { at: clock.now + timeout, run: handler });

      return id;
    },
    sessionStorage: storage,
    location,
    navigator: { webdriver: options.webdriver ?? false },
    performance: { now: () => clock.now },
    Date: { now: () => (options.epoch ?? EPOCH) + clock.now },
    outerWidth: options.outerWidth ?? 1000,
    innerWidth: options.innerWidth ?? 1000,
    outerHeight: options.outerHeight ?? 800,
    innerHeight: options.innerHeight ?? 800,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    ...(options.crypto === undefined ? {} : { crypto: options.crypto }),
    get reloads() {
      return state.reloads;
    },
    get assigned() {
      return state.assigned;
    },
    storageData,
  };
}

function createNode(tag: string): FakeElement {
  const node: FakeElement = {
    tag,
    textContent: '',
    style: { cssText: '' },
    children: [],
    appendChild(child) {
      node.children.push(child);
    },
  };

  return node;
}

function createDocument(): FakeDocument {
  const body = createNode('body');
  const documentElement = createNode('html');
  const created: FakeElement[] = [];

  return {
    body,
    documentElement,
    created,
    createElement(tag) {
      const node = createNode(tag);
      created.push(node);

      return node;
    },
  };
}

function policy(overrides: Partial<CompiledRuntimePolicy> = {}): CompiledRuntimePolicy {
  return {
    v: 1,
    b: '0123456789abcdef',
    p: [0, 0, 0, 0, 0],
    d: [5000, 5000],
    c: 0,
    a: [{ k: 1, s: 1, p: 1, c: 1 }],
    i: [],
    ...overrides,
  };
}

function suspiciousWindow(clock: FakeClock, options: WindowOptions = {}): FakeWindow {
  return createWindow(clock, {
    outerWidth: 1200,
    innerWidth: 900,
    outerHeight: 900,
    innerHeight: 700,
    ...options,
  });
}

const STORAGE_KEY = 'x0123456789abcdef';

describe('runtimeEntry', () => {
  it('does nothing without a usable environment or policy', () => {
    const clock = createClock();

    expect(() => runtimeEntry(policy(), {} as RuntimeWindow, {} as RuntimeDocument)).not.toThrow();
    expect(() =>
      runtimeEntry({} as CompiledRuntimePolicy, createWindow(clock), createDocument()),
    ).not.toThrow();
  });

  it('waits for the configured delay before acting and persists the action count', () => {
    const clock = createClock();
    const document = createDocument();
    const window = suspiciousWindow(clock);

    runtimeEntry(
      policy({
        p: [1, 0, 0, 0, 0],
        d: [5000, 5000],
        a: [
          { k: 0, s: 0, p: 1, c: 1 },
          { k: 2, s: 99, p: 1, c: 1, m: 'unused' },
          { k: 1, s: 1, p: 1, c: 1 },
        ],
      }),
      window,
      document,
    );

    advance(clock, 0);
    expect(window.reloads).toBe(0);

    advance(clock, 4999);
    expect(window.reloads).toBe(0);

    advance(clock, 1);
    expect(window.reloads).toBe(1);

    const stored = JSON.parse(window.storageData.get(STORAGE_KEY) ?? '{}') as {
      c?: Record<string, number>;
      t?: number;
    };

    expect(stored.c?.['2']).toBe(1);
    expect(stored.t).toBe(EPOCH + 5000);
  });

  it('honours probability zero and probability one', () => {
    for (const [probability, expected] of [
      [0, 0],
      [1, 1],
    ] as const) {
      const clock = createClock();
      const window = suspiciousWindow(clock);

      runtimeEntry(
        policy({
          p: [1, 0, 0, 0, 0],
          d: [0, 0],
          a: [{ k: 1, s: 1, p: probability, c: 1 }],
        }),
        window,
        createDocument(),
      );

      advance(clock, 10_000);
      expect(window.reloads).toBe(expected);
    }
  });

  it('enforces cooldown and per-session caps from session storage', () => {
    const cooldownClock = createClock();
    cooldownClock.now = 2000;
    const cooldownWindow = suspiciousWindow(cooldownClock);

    cooldownWindow.storageData.set(STORAGE_KEY, JSON.stringify({ c: {}, t: EPOCH + 1000 }));
    runtimeEntry(
      policy({
        p: [1, 0, 0, 0, 0],
        d: [0, 0],
        c: 5000,
        a: [{ k: 1, s: 1, p: 1, c: 1 }],
      }),
      cooldownWindow,
      createDocument(),
    );

    advance(cooldownClock, 0);
    expect(cooldownWindow.reloads).toBe(0);

    const capClock = createClock();
    const capWindow = suspiciousWindow(capClock);

    capWindow.storageData.set(STORAGE_KEY, JSON.stringify({ c: { '0': 1 }, t: 0 }));
    runtimeEntry(
      policy({
        p: [1, 0, 0, 0, 0],
        d: [0, 0],
        a: [{ k: 1, s: 1, p: 1, c: 1 }],
      }),
      capWindow,
      createDocument(),
    );

    advance(capClock, 0);
    expect(capWindow.reloads).toBe(0);
  });

  it('applies persisted cooldowns across navigations with a fresh monotonic clock', () => {
    const cooldownPolicy = policy({
      p: [1, 0, 0, 0, 0],
      d: [0, 0],
      c: 5000,
      a: [{ k: 1, s: 1, p: 1, c: 2 }],
    });
    const firstClock = createClock();
    const firstWindow = suspiciousWindow(firstClock);

    runtimeEntry(cooldownPolicy, firstWindow, createDocument());
    advance(firstClock, 0);
    expect(firstWindow.reloads).toBe(1);

    const persisted = firstWindow.storageData.get(STORAGE_KEY) ?? '{}';

    for (const [offset, expected] of [
      [1000, 0],
      [6000, 1],
    ] as const) {
      const resumedClock = createClock();
      const resumedWindow = suspiciousWindow(resumedClock, { epoch: EPOCH + offset });

      resumedWindow.storageData.set(STORAGE_KEY, persisted);
      runtimeEntry(cooldownPolicy, resumedWindow, createDocument());
      advance(resumedClock, 0);

      expect(resumedWindow.reloads).toBe(expected);
    }
  });

  it('applies session caps per configured action, not per action kind', () => {
    const actions: CompiledRuntimeAction[] = [
      { k: 1, s: 1, p: 1, c: 1 },
      { k: 1, s: 20, p: 1, c: 1 },
    ];
    const firstClock = createClock();
    const firstWindow = suspiciousWindow(firstClock, { webdriver: true });

    runtimeEntry(
      policy({ p: [1, 0, 0, 1, 0], d: [0, 0], a: actions }),
      firstWindow,
      createDocument(),
    );
    advance(firstClock, 0);

    expect(firstWindow.reloads).toBe(1);
    const stored = JSON.parse(firstWindow.storageData.get(STORAGE_KEY) ?? '{}') as {
      c?: Record<string, number>;
    };
    expect(stored.c?.['1']).toBe(1);

    const secondClock = createClock();
    const secondWindow = suspiciousWindow(secondClock);
    secondWindow.storageData.set(
      STORAGE_KEY,
      firstWindow.storageData.get(STORAGE_KEY) ?? '{}',
    );

    runtimeEntry(
      policy({ p: [1, 0, 0, 0, 0], d: [0, 0], a: actions }),
      secondWindow,
      createDocument(),
    );
    advance(secondClock, 0);

    expect(secondWindow.reloads).toBe(1);
  });

  it('swallows an action failure without escaping the timer callback', () => {
    const clock = createClock();
    const document = createDocument();
    const window = suspiciousWindow(clock);

    document.body.appendChild = () => {
      throw new Error('blocked');
    };

    runtimeEntry(
      policy({
        p: [1, 0, 0, 0, 0],
        d: [0, 0],
        a: [{ k: 2, s: 1, p: 1, c: 1, m: 'Notice' }],
      }),
      window,
      document,
    );

    expect(() => advance(clock, 0)).not.toThrow();
    expect(window.reloads).toBe(0);
  });

  it('ignores decoys without scoring or scheduling', () => {
    const clock = createClock();
    const document = createDocument();
    const window = suspiciousWindow(clock, { webdriver: true });

    runtimeEntry(
      policy({
        p: [0, 0, 0, 0, 8],
        d: [0, 0],
        a: [{ k: 1, s: 0, p: 1, c: 1 }],
      }),
      window,
      document,
    );

    advance(clock, 10_000);

    expect(window.reloads).toBe(0);
    expect(document.body.children).toHaveLength(0);
    expect(clock.timers.size).toBe(0);
  });

  it('converts an integrity mismatch into a delayed signal', async () => {
    const clock = createClock();
    const calls: string[] = [];
    const window = suspiciousWindow(clock, {
      fetch: (input) => {
        calls.push(input);

        return Promise.resolve({
          ok: true,
          arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)),
        });
      },
      crypto: {
        subtle: {
          digest: () => Promise.resolve(new ArrayBuffer(32)),
        },
      },
    });

    runtimeEntry(
      policy({
        p: [0, 0, 1, 0, 0],
        d: [5000, 5000],
        a: [{ k: 1, s: 1, p: 1, c: 1 }],
        i: [{ u: '/assets/a.js', h: 'a'.repeat(64) }],
      }),
      window,
      createDocument(),
    );

    advance(clock, 0);
    await flush();

    expect(calls).toEqual(['/assets/a.js']);
    expect(window.reloads).toBe(0);

    advance(clock, 4999);
    expect(window.reloads).toBe(0);

    advance(clock, 1);
    expect(window.reloads).toBe(1);
  });

  it('does not signal when an integrity hash matches', async () => {
    const clock = createClock();
    const window = suspiciousWindow(clock, {
      fetch: () =>
        Promise.resolve({
          ok: true,
          arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)),
        }),
      crypto: {
        subtle: {
          digest: () => Promise.resolve(new ArrayBuffer(32)),
        },
      },
    });

    runtimeEntry(
      policy({
        p: [0, 0, 1, 0, 0],
        d: [0, 0],
        a: [{ k: 1, s: 1, p: 1, c: 1 }],
        i: [{ u: '/assets/a.js', h: '00'.repeat(32) }],
      }),
      window,
      createDocument(),
    );

    advance(clock, 0);
    await flush();
    advance(clock, 10_000);

    expect(window.reloads).toBe(0);
  });

  it('never fetches integrity assets when the probe is disabled or unsupported', () => {
    let calls = 0;
    const clock = createClock();
    const window = suspiciousWindow(clock, {
      fetch: () => {
        calls += 1;

        return Promise.resolve({
          ok: true,
          arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)),
        });
      },
    });

    runtimeEntry(
      policy({
        p: [0, 0, 0, 0, 0],
        i: [{ u: '/assets/a.js', h: 'a'.repeat(64) }],
      }),
      window,
      createDocument(),
    );

    advance(clock, 10_000);
    expect(calls).toBe(0);
    expect(window.reloads).toBe(0);

    const unsupportedClock = createClock();
    const unsupportedWindow = suspiciousWindow(unsupportedClock, {
      fetch: () => {
        calls += 1;

        return Promise.resolve({
          ok: true,
          arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)),
        });
      },
    });

    runtimeEntry(
      policy({
        p: [0, 0, 1, 0, 0],
        i: [{ u: '/assets/a.js', h: 'a'.repeat(64) }],
      }),
      unsupportedWindow,
      createDocument(),
    );

    advance(unsupportedClock, 10_000);
    expect(calls).toBe(0);
  });

  it('renders the configured overlay with text content', () => {
    const clock = createClock();
    const document = createDocument();
    const window = suspiciousWindow(clock);

    runtimeEntry(
      policy({
        p: [1, 0, 0, 0, 0],
        d: [0, 0],
        a: [{ k: 2, s: 1, p: 1, c: 1, t: 'Notice', m: 'Contact support.' }],
      }),
      window,
      document,
    );

    advance(clock, 0);

    const box = document.body.children[0] as FakeElement | undefined;
    expect(box).toBeDefined();
    expect(box?.style?.cssText).toContain('position:fixed');
    expect(box?.children).toHaveLength(2);
    expect(box?.children[0]?.textContent).toBe('Notice');
    expect(box?.children[1]?.textContent).toBe('Contact support.');
  });

  it('redirects only after the deferred evaluation', () => {
    const clock = createClock();
    const window = suspiciousWindow(clock);

    runtimeEntry(
      policy({
        p: [1, 0, 0, 0, 0],
        d: [1000, 1000],
        a: [{ k: 3, s: 1, p: 1, c: 1, u: 'https://example.com/support' }],
      }),
      window,
      createDocument(),
    );

    advance(clock, 0);
    expect(window.assigned).toEqual([]);

    advance(clock, 999);
    expect(window.assigned).toEqual([]);

    advance(clock, 1);
    expect(window.assigned).toEqual(['https://example.com/support']);
  });

  it('isolates a failing probe from the rest of the pipeline', () => {
    const clock = createClock();
    const window = createWindow(clock, { webdriver: true });

    Object.defineProperty(window, 'outerWidth', {
      get() {
        throw new Error('blocked');
      },
    });

    runtimeEntry(
      policy({
        p: [1, 0, 0, 1, 0],
        d: [0, 0],
        a: [{ k: 1, s: 1, p: 1, c: 1 }],
      }),
      window,
      createDocument(),
    );

    expect(() => advance(clock, 0)).not.toThrow();
    expect(window.reloads).toBe(1);
  });

  it('swallows storage and timer access failures', () => {
    const window = {
      get sessionStorage(): RuntimeStorage {
        throw new Error('blocked');
      },
      setTimeout() {
        throw new Error('blocked');
      },
    } as unknown as RuntimeWindow;

    expect(() => runtimeEntry(policy(), window, createDocument())).not.toThrow();
  });

  it('supports every compiled action shape without throwing', () => {
    const actions: CompiledRuntimeAction[] = [
      { k: 0, s: 0, p: 1, c: 1 },
      { k: 1, s: 10, p: 0, c: 1 },
      { k: 2, s: 20, p: 0, c: 1, t: 'Notice', m: 'Message' },
      { k: 3, s: 30, p: 0, c: 1, u: 'https://example.com/' },
    ];
    const clock = createClock();
    const window = suspiciousWindow(clock);

    runtimeEntry(
      policy({
        p: [1, 0, 0, 0, 0],
        d: [0, 0],
        a: actions,
      }),
      window,
      createDocument(),
    );

    expect(() => advance(clock, 0)).not.toThrow();
    expect(window.reloads).toBe(0);
    expect(window.assigned).toEqual([]);
  });
});
