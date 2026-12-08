import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { CompiledIntegrityEntry } from '@xrea/runtime-shield';
import { CliError } from './errors.js';

export interface ManifestTarget {
  readonly name: string;
  readonly preset: 'light' | 'balanced' | 'aggressive';
  readonly matchedModules: number;
}

export interface ManifestAsset {
  readonly fileName: string;
  readonly sha256: string;
}

export interface BuildManifest {
  readonly schemaVersion: 1;
  readonly buildId: string;
  readonly toolVersion: string;
  readonly configHash: string;
  readonly seed: number;
  readonly seedFingerprint: string;
  readonly injection: 'external' | 'inline';
  readonly runtimeAsset: string | null;
  readonly targets: readonly ManifestTarget[];
  readonly assets: readonly ManifestAsset[];
  readonly integrity: readonly CompiledIntegrityEntry[];
  readonly createdAt: string;
}

export interface ReportTarget {
  readonly name: string;
  readonly matchedModules: number;
  readonly durationMs: number;
  readonly overlaps: number;
}

export interface BuildReport {
  readonly schemaVersion: 1;
  readonly buildId: string;
  readonly status: 'success';
  readonly totals: {
    readonly matchedModules: number;
    readonly unmatchedModules: number;
    readonly overlapWarnings: number;
    readonly durationMs: number;
  };
  readonly targets: readonly ReportTarget[];
  readonly warnings: readonly string[];
}

export interface WriteBuildArtifactsInput {
  readonly root: string;
  readonly buildId: string;
  readonly manifest: BuildManifest;
  readonly report: BuildReport;
}

export interface WrittenBuildArtifacts {
  readonly directory: string;
  readonly manifestPath: string;
  readonly reportPath: string;
}

const BUILD_ID_PATTERN = /^[0-9a-f]{16}$/;

export function sha256Hex(input: string | Uint8Array): string {
  return createHash('sha256').update(input).digest('hex');
}

/**
 * Writes the integrity manifest and human-readable report after the bundle has
 * been emitted. Paths stay inside .xrea/builds; failures fail the build.
 */
export async function writeBuildArtifacts(
  input: WriteBuildArtifactsInput,
): Promise<WrittenBuildArtifacts> {
  if (!BUILD_ID_PATTERN.test(input.buildId)) {
    throw new CliError('MANIFEST', 'Refusing to write xREA metadata for an invalid build ID.');
  }

  const directory = path.join(path.resolve(input.root), '.xrea', 'builds', input.buildId);
  const manifestPath = path.join(directory, 'manifest.json');
  const reportPath = path.join(directory, 'report.json');

  try {
    await mkdir(directory, { recursive: true });
    await writeFile(manifestPath, `${JSON.stringify(input.manifest, null, 2)}\n`, 'utf8');
    await writeFile(reportPath, `${JSON.stringify(input.report, null, 2)}\n`, 'utf8');
  } catch {
    throw new CliError(
      'MANIFEST',
      'Failed to write xREA build metadata.',
      ['Check that .xrea is writable and not blocked by another process.'],
    );
  }

  return { directory, manifestPath, reportPath };
}
