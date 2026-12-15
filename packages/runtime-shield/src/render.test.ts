import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { renderRuntime, type CompiledRuntimePolicy } from './index.js';
import { runtimeEntry } from './runtime.js';

function policy(): CompiledRuntimePolicy {
  return {
    v: 1,
    b: '0123456789abcdef',
    p: [1, 1, 1, 0, 3],
    d: [3000, 45_000],
    c: 21_600_000,
    a: [
      { k: 0, s: 0, p: 1, c: 1 },
      { k: 2, s: 70, p: 0.5, c: 1, t: 'Notice', m: 'Contact support.' },
      { k: 3, s: 90, p: 1, c: 1, u: 'https://example.com/support' },
    ],
    i: [{ u: '/assets/x.js', h: 'a'.repeat(64) }],
  };
}

describe('renderRuntime', () => {
  it('renders one self-contained IIFE with the policy embedded', () => {
    const source = renderRuntime({ policy: policy() });

    expect(source.startsWith('(function(){')).toBe(true);
    expect(source.endsWith('}());')).toBe(true);
    expect(source).toContain('"b":"0123456789abcdef"');
    expect(source).toContain('"d":[3000,45000]');
  });

  it('is deterministic for the same policy', () => {
    expect(renderRuntime({ policy: policy() })).toBe(renderRuntime({ policy: policy() }));
  });

  it('does not mutate the input policy', () => {
    const input = policy();
    const snapshot = JSON.stringify(input);

    renderRuntime({ policy: input });

    expect(JSON.stringify(input)).toBe(snapshot);
  });

  it('escapes script-breaking and line-separator characters', () => {
    const source = renderRuntime({
      policy: {
        ...policy(),
        a: [{ k: 2, s: 50, p: 1, c: 1, t: '</script><script>', m: 'a\u2028b\u2029c&d' }],
      },
    });

    expect(source).not.toContain('</script>');
    expect(source).not.toContain('<script>');
    expect(source).toContain('\\u003c/script\\u003e\\u003cscript\\u003e');
    expect(source).toContain('\\u2028');
    expect(source).toContain('\\u2029');
    expect(source).toContain('\\u0026');
  });

  it('contains no imports, requires, console calls, or source map markers', () => {
    const source = renderRuntime({ policy: policy() });

    expect(source).not.toMatch(/\bimport\b/);
    expect(source).not.toMatch(/\brequire\s*\(/);
    expect(source).not.toContain('console.');
    expect(source).not.toContain('sourceMappingURL');
  });

  it('uses only opaque policy keys in shipped output', () => {
    const source = renderRuntime({ policy: policy() });

    for (const banned of [
      'isDevToolsOpen',
      'tamperCheck',
      'detectDebugger',
      'devtools',
      'cooldownMs',
      'atScore',
      'probability',
    ]) {
      expect(source).not.toContain(banned);
    }
  });

  it('ships a comment-free runtime body with one debugger statement', () => {
    const body = runtimeEntry.toString();

    expect(body).not.toContain('//');
    expect(body).not.toContain('/*');
    expect(body).not.toContain('console.');
    expect(body).not.toMatch(/\beval\s*\(/);
    expect(body).not.toContain('new Function');
    expect(body).not.toMatch(/\bimport\s*\(/);
    expect(body.match(/\bdebugger\b/g) ?? []).toHaveLength(1);
  });

  it('meets the raw and gzip size budget', () => {
    const source = renderRuntime({ policy: policy() });

    expect(Buffer.byteLength(source, 'utf8')).toBeLessThanOrEqual(15 * 1024);
    expect(gzipSync(source).length).toBeLessThanOrEqual(6 * 1024);
  });

  it('executes the rendered IIFE against a minimal host without throwing', () => {
    const source = renderRuntime({ policy: policy() });
    const timers: Array<() => void> = [];
    const document = {
      body: { appendChild: () => undefined },
      documentElement: { appendChild: () => undefined },
      createElement: () => ({ textContent: '', style: { cssText: '' }, appendChild: () => undefined }),
    };
    const window = {
      document,
      setTimeout(handler: () => void) {
        timers.push(handler);

        return timers.length;
      },
      performance: { now: () => 0 },
      location: { reload: () => undefined, assign: () => undefined },
      navigator: {},
      sessionStorage: null,
      outerWidth: 800,
      innerWidth: 800,
      outerHeight: 600,
      innerHeight: 600,
    };
    const run = new Function('window', 'document', source) as (w: unknown, d: unknown) => void;

    expect(() => run(window, document)).not.toThrow();
    expect(timers).toHaveLength(1);
  });
});
