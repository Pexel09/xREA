import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CliError } from './errors.js';
import {
  sha256Hex,
  writeBuildArtifacts,
  type BuildManifest,
  type BuildReport,
} from './manifest.js';

const TMP_ROOT = path.join(process.cwd(), '.tmp');

function manifest(): BuildManifest {
  return {
    schemaVersion: 1,
    buildId: '0123456789abcdef',
    toolVersion: '0.0.0',
    configHash: 'a'.repeat(64),
    seed: 42,
    seedFingerprint: 'b'.repeat(16),
    injection: 'external',
    runtimeAsset: 'xr-' + 'c'.repeat(16) + '.js',
    targets: [{ name: 'licensing', preset: 'balanced', matchedModules: 2 }],
    assets: [{ fileName: 'assets/app.js', sha256: 'd'.repeat(64) }],
    integrity: [{ u: '/assets/app.js', h: 'd'.repeat(64) }],
    createdAt: '2026-12-08T00:00:00.000Z',
  };
}

function report(): BuildReport {
  return {
    schemaVersion: 1,
    buildId: '0123456789abcdef',
    status: 'success',
    totals: {
      matchedModules: 2,
      unmatchedModules: 1,
      overlapWarnings: 0,
      durationMs: 123,
    },
    targets: [{ name: 'licensing', matchedModules: 2, durationMs: 100, overlaps: 0 }],
    warnings: [],
  };
}

describe('sha256Hex', () => {
  it('hashes text and bytes deterministically', () => {
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(sha256Hex(new TextEncoder().encode('abc'))).toBe(sha256Hex('abc'));
  });
});

describe('writeBuildArtifacts', () => {
  let root: string;

  beforeEach(async () => {
    await mkdir(TMP_ROOT, { recursive: true });
    root = await mkdtemp(path.join(TMP_ROOT, 'manifest-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('writes manifest.json and report.json under .xrea/builds/<buildId>', async () => {
    const written = await writeBuildArtifacts({
      root,
      buildId: '0123456789abcdef',
      manifest: manifest(),
      report: report(),
    });

    expect(written.directory).toBe(path.join(root, '.xrea', 'builds', '0123456789abcdef'));
    expect(written.manifestPath).toBe(path.join(written.directory, 'manifest.json'));
    expect(written.reportPath).toBe(path.join(written.directory, 'report.json'));

    const writtenManifest = JSON.parse(await readFile(written.manifestPath, 'utf8')) as BuildManifest;
    const writtenReport = JSON.parse(await readFile(written.reportPath, 'utf8')) as BuildReport;

    expect(writtenManifest).toEqual(manifest());
    expect(writtenReport).toEqual(report());
  });

  it('rejects a build ID that could escape the builds directory', async () => {
    await expect(
      writeBuildArtifacts({
        root,
        buildId: '../escape',
        manifest: manifest(),
        report: report(),
      }),
    ).rejects.toBeInstanceOf(CliError);
  });
});
