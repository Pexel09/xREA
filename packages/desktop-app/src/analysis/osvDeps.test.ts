import { describe, expect, it, vi } from 'vitest';
import {
  osvFindingsToItems,
  osvSeverityOf,
  parseExactDependencies,
  runOsvPrePass,
} from './osvDeps';
import type { OsvTransport, OsvTransportRequest } from './osvDeps';
import { countFindingViews } from '../results/findingView';
import { toFindingView } from '../results/findingView';

function fakeTransport(
  handler: (req: OsvTransportRequest) => { status: number; body: unknown },
): { transport: OsvTransport; calls: OsvTransportRequest[] } {
  const calls: OsvTransportRequest[] = [];
  const transport: OsvTransport = async (req) => {
    calls.push(req);
    const { status, body } = handler(req);
    return { status, json: async () => body };
  };
  return { transport, calls };
}

const BATCH_OK = {
  results: [{ vulns: [{ id: 'GHSA-abcd-1234' }] }, {}, { vulns: [{ id: 'GHSA-abcd-1234' }] }],
};

const DETAIL = {
  id: 'GHSA-abcd-1234',
  summary: 'Prototype pollution in widget',
  aliases: ['CVE-2024-9999'],
  database_specific: { severity: 'HIGH' },
  references: [
    { type: 'ADVISORY', url: 'https://github.com/advisories/GHSA-abcd-1234' },
  ],
};

describe('parseExactDependencies', () => {
  it('collects exact versions from a lockfile v3 packages map, incl. scoped names', () => {
    const lock = {
      lockfileVersion: 3,
      packages: {
        '': { name: 'root' },
        'node_modules/lodash': { version: '4.17.21' },
        'node_modules/@scope/pkg': { version: '1.2.3' },
        'node_modules/lodash/node_modules/nested': { version: '0.0.1' },
      },
    };
    const deps = parseExactDependencies({}, lock);
    expect(deps).toEqual([
      { name: '@scope/pkg', version: '1.2.3', sourceFile: 'package-lock.json' },
      { name: 'lodash', version: '4.17.21', sourceFile: 'package-lock.json' },
      { name: 'nested', version: '0.0.1', sourceFile: 'package-lock.json' },
    ]);
  });

  it('collects nested v1 lockfile dependencies', () => {
    const lock = {
      lockfileVersion: 1,
      dependencies: {
        react: { version: '18.2.0', dependencies: { scheduler: { version: '0.23.0' } } },
      },
    };
    expect(parseExactDependencies({}, lock).map((d) => d.name)).toEqual([
      'react',
      'scheduler',
    ]);
  });

  it('falls back to exact pins in package.json and ignores ranges', () => {
    const pkg = {
      dependencies: { pinned: '1.0.0', ranged: '^2.0.0', star: '*' },
      devDependencies: { exact: '3.4.5-beta.1' },
      peerDependencies: { ignored: '9.9.9' },
    };
    const deps = parseExactDependencies(pkg, null);
    expect(deps).toEqual([
      { name: 'exact', version: '3.4.5-beta.1', sourceFile: 'package.json' },
      { name: 'pinned', version: '1.0.0', sourceFile: 'package.json' },
    ]);
  });

  it('lockfile version wins over a conflicting package.json pin', () => {
    const deps = parseExactDependencies(
      { dependencies: { a: '1.0.0' } },
      { lockfileVersion: 3, packages: { 'node_modules/a': { version: '1.0.1' } } },
    );
    expect(deps).toEqual([
      { name: 'a', version: '1.0.1', sourceFile: 'package-lock.json' },
    ]);
  });

  it('returns nothing for junk input', () => {
    expect(parseExactDependencies(null, 'nope')).toEqual([]);
    expect(parseExactDependencies({ dependencies: { a: 42 } }, { packages: [] })).toEqual([]);
  });
});

describe('osvSeverityOf', () => {
  it('maps database_specific severities', () => {
    expect(osvSeverityOf({ database_specific: { severity: 'CRITICAL' } })).toBe('critical');
    expect(osvSeverityOf({ database_specific: { severity: 'MODERATE' } })).toBe('medium');
    expect(osvSeverityOf({ database_specific: { severity: 'LOW' } })).toBe('low');
  });

  it('defaults to medium when no severity is reported', () => {
    expect(osvSeverityOf({})).toBe('medium');
    expect(osvSeverityOf(null)).toBe('medium');
  });
});

describe('runOsvPrePass', () => {
  const deps = [
    { name: 'widget', version: '1.0.0', sourceFile: 'package-lock.json' },
    { name: 'clean', version: '2.0.0', sourceFile: 'package-lock.json' },
    { name: 'widget', version: '1.0.0', sourceFile: 'package-lock.json' },
  ];

  it('queries querybatch once per dependency and fetches each vuln once', async () => {
    const { transport, calls } = fakeTransport((req) =>
      req.url.endsWith('/querybatch')
        ? { status: 200, body: BATCH_OK }
        : { status: 200, body: DETAIL },
    );
    const { findings, warning } = await runOsvPrePass(deps, transport);

    expect(warning).toBeNull();
    expect(calls).toHaveLength(2); // one batch + one detail (deduped)
    const batch = calls[0]!;
    expect(batch.method).toBe('POST');
    expect(batch.body).toEqual({
      queries: [
        { package: { name: 'widget', ecosystem: 'npm' }, version: '1.0.0' },
        { package: { name: 'clean', ecosystem: 'npm' }, version: '2.0.0' },
      ],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      packageName: 'widget',
      version: '1.0.0',
      vulnId: 'GHSA-abcd-1234',
      cveId: 'CVE-2024-9999',
      severity: 'high',
      advisoryUrl: 'https://github.com/advisories/GHSA-abcd-1234',
      summary: 'Prototype pollution in widget',
    });
  });

  it('makes no network call when there are no exact dependencies', async () => {
    const transport = vi.fn(async () => ({ status: 200, json: async () => ({}) }));
    const { findings, warning } = await runOsvPrePass([], transport);
    expect(findings).toEqual([]);
    expect(warning).toBeNull();
    expect(transport).not.toHaveBeenCalled();
  });

  it('fails open with a warning when the transport throws', async () => {
    const transport: OsvTransport = async () => {
      throw new Error('network down');
    };
    const { findings, warning } = await runOsvPrePass(deps, transport);
    expect(findings).toEqual([]);
    expect(warning).toMatch(/OSV/);
    expect(warning).toMatch(/network down/);
  });

  it('fails open with a warning on a non-200 batch response', async () => {
    const { transport } = fakeTransport(() => ({ status: 503, body: {} }));
    const { findings, warning } = await runOsvPrePass(deps, transport);
    expect(findings).toEqual([]);
    expect(warning).toMatch(/503/);
  });

  it('degrades a failed detail fetch to a minimal finding, not a dropped one', async () => {
    const { transport } = fakeTransport((req) =>
      req.url.endsWith('/querybatch')
        ? { status: 200, body: { results: [{ vulns: [{ id: 'CVE-2025-1111' }] }] } }
        : { status: 500, body: {} },
    );
    const { findings, warning } = await runOsvPrePass(
      [{ name: 'widget', version: '1.0.0', sourceFile: 'package.json' }],
      transport,
    );
    expect(warning).toBeNull();
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      vulnId: 'CVE-2025-1111',
      cveId: 'CVE-2025-1111',
      severity: 'medium',
      advisoryUrl: 'https://osv.dev/vulnerability/CVE-2025-1111',
    });
  });
});

describe('osvFindingsToItems + finding view mapping', () => {
  it('builds dependency items that map to a critical-tier Known CVE view', () => {
    const items = osvFindingsToItems([
      {
        packageName: 'widget',
        version: '1.0.0',
        vulnId: 'GHSA-abcd-1234',
        cveId: 'CVE-2024-9999',
        severity: 'critical',
        advisoryUrl: 'https://github.com/advisories/GHSA-abcd-1234',
        summary: 'Prototype pollution in widget',
        sourceFile: 'package-lock.json',
      },
    ]);
    expect(items).toHaveLength(1);
    const item = items[0]!;
    expect(item).toMatchObject({
      kind: 'dependency',
      tool: 'osv',
      rule: 'CVE-2024-9999',
      file: 'package-lock.json',
      line: 1,
      column: null,
      advisoryUrl: 'https://github.com/advisories/GHSA-abcd-1234',
    });

    const view = toFindingView(item);
    expect(view.category).toBe('dependency');
    expect(view.riskTier).toBe('critical');
    expect(view.sourceLabel).toBe('OSV');
    expect(view.explanation).toContain('Prototype pollution');

    const counts = countFindingViews([view]);
    expect(counts.dependencies).toBe(1);
    expect(counts.logicFlags).toBe(0);
    expect(counts.total).toBe(1);
  });
});
