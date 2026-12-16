import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { osvEnabled, withOsvFindings } from './bridgeMain.js';
import type { OsvTransport, OsvTransportRequest } from './osvDeps.js';
import {
  scanReportSchema,
  summarizeItems,
  type ScanReport,
} from './reportModel.js';

const tempDirs: string[] = [];

async function projectWithDependency(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'xrea-osv-'));
  tempDirs.push(root);
  await writeFile(
    join(root, 'package.json'),
    JSON.stringify({ dependencies: { 'left-pad': '1.3.0' } }),
    'utf8',
  );
  return root;
}

function baseReport(): ScanReport {
  return scanReportSchema.parse({
    schemaVersion: 1,
    root: 'unused',
    startedAt: new Date(0).toISOString(),
    durationMs: 0,
    filesEnumerated: 1,
    items: [],
    tools: [
      {
        tool: 'gitleaks',
        status: 'ok',
        version: null,
        itemCount: 0,
        durationMs: 0,
        message: null,
      },
      {
        tool: 'semgrep',
        status: 'ok',
        version: null,
        itemCount: 0,
        durationMs: 0,
        message: null,
      },
    ],
    summary: summarizeItems([], 1),
  });
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('OSV scan opt-in', () => {
  it('is disabled unless XREA_OSV=1', () => {
    expect(osvEnabled({})).toBe(false);
    expect(osvEnabled({ XREA_NO_OSV: '1' })).toBe(false);
    expect(osvEnabled({ XREA_OSV: '0' })).toBe(false);
    expect(osvEnabled({ XREA_OSV: '1' })).toBe(true);
  });

  it('makes no outbound call by default even when dependencies are pinned', async () => {
    const root = await projectWithDependency();
    const report = baseReport();
    let calls = 0;
    const transport: OsvTransport = async () => {
      calls += 1;
      throw new Error('transport must not be called without opt-in');
    };

    const result = await withOsvFindings(report, root, { env: {}, transport });

    expect(result).toBe(report);
    expect(calls).toBe(0);
  });

  it('queries OSV with exact coordinates only when explicitly enabled', async () => {
    const root = await projectWithDependency();
    const requests: OsvTransportRequest[] = [];
    const transport: OsvTransport = async (request) => {
      requests.push(request);
      if (request.url.endsWith('/querybatch')) {
        return {
          status: 200,
          json: async () => ({ results: [{ vulns: [{ id: 'GHSA-test-0001' }] }] }),
        };
      }
      if (request.url.endsWith('/vulns/GHSA-test-0001')) {
        return {
          status: 200,
          json: async () => ({
            id: 'GHSA-test-0001',
            summary: 'Example vulnerability',
            aliases: ['CVE-2026-0001'],
            database_specific: { severity: 'HIGH' },
          }),
        };
      }
      return { status: 404, json: async () => ({}) };
    };

    const result = await withOsvFindings(baseReport(), root, {
      env: { XREA_OSV: '1' },
      transport,
    });

    expect(requests[0]?.method).toBe('POST');
    expect(requests[0]?.url).toBe('https://api.osv.dev/v1/querybatch');
    expect(requests[0]?.body).toEqual({
      queries: [
        {
          package: { name: 'left-pad', ecosystem: 'npm' },
          version: '1.3.0',
        },
      ],
    });
    expect(result.items).toEqual([
      expect.objectContaining({
        kind: 'dependency',
        tool: 'osv',
        rule: 'CVE-2026-0001',
        severity: 'high',
        file: 'package.json',
      }),
    ]);
    expect(result.warnings).toEqual([]);
  });
});
