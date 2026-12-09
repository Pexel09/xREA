import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { runCommand } from './commandRunner.js';
import type { CommandRunner } from './commandRunner.js';
import { runGitleaksScan } from './gitleaks.js';
import { listProjectFiles } from './listProjectFiles.js';
import { runSemgrepScan } from './semgrep.js';
import { filterIgnoredItems, loadIgnoreFile } from './xreaIgnore.js';
import {
  scanReportSchema,
  sortItems,
  summarizeItems,
} from './result.js';
import type { ScanReport, ToolOutcome, ToolStatus } from './result.js';
import { checkAllTools } from './toolAvailability.js';

export type ScanInputErrorCode = 'root_missing' | 'root_not_directory';

export class ScanInputError extends Error {
  readonly code: ScanInputErrorCode;

  constructor(code: ScanInputErrorCode, message: string) {
    super(message);
    this.name = 'ScanInputError';
    this.code = code;
  }
}

export type ScanProgressEvent =
  | { type: 'files-enumerated'; files: string[] }
  | { type: 'analyzers-started' };

export interface ScanProjectOptions {
  runner?: CommandRunner;
  gitleaksTimeoutMs?: number;
  semgrepTimeoutMs?: number;
  semgrepRulesPath?: string;
  onProgress?: (event: ScanProgressEvent) => void;
}

async function assertScanRoot(root: string): Promise<void> {
  let stats;
  try {
    stats = await stat(root);
  } catch {
    throw new ScanInputError(
      'root_missing',
      `Scan root does not exist or cannot be read: ${root}`,
    );
  }
  if (!stats.isDirectory()) {
    throw new ScanInputError(
      'root_not_directory',
      `Scan root is not a directory: ${root}`,
    );
  }
}

function toToolStatus(outcome: ToolOutcome, version: string | null): ToolStatus {
  return {
    tool: outcome.tool,
    status: outcome.status,
    version,
    itemCount: outcome.items.length,
    durationMs: outcome.durationMs,
    message: outcome.message,
  };
}

/**
 * Runs the local analyzers (gitleaks for secrets, semgrep for vulnerable
 * patterns) over a project directory and merges them into one validated,
 * secret-free report. A missing tool degrades to an `unavailable` status
 * instead of failing the scan. No network access is performed.
 */
export async function scanProject(
  rootInput: string,
  options: ScanProjectOptions = {},
): Promise<ScanReport> {
  const startedAt = new Date();
  const startedMs = Date.now();
  const root = resolve(rootInput);
  const runner = options.runner ?? runCommand;

  await assertScanRoot(root);

  const onProgress = options.onProgress;
  const warnings: string[] = [];
  const files = await listProjectFiles(root, {
    onTruncated: (maxFiles) =>
      warnings.push(
        `The project has more than ${maxFiles} files; only the first ${maxFiles} were enumerated, so the file ledger is incomplete. See the analyzer tool statuses for what ran.`,
      ),
  });
  onProgress?.({ type: 'files-enumerated', files });
  // No per-file events: the analyzers run over the whole tree in batch and
  // report no per-file progress, so none is invented here.
  onProgress?.({ type: 'analyzers-started' });

  const availability = await checkAllTools(runner);
  const byTool = new Map(availability.map((entry) => [entry.tool, entry]));

  const gitleaksAvailability = byTool.get('gitleaks');
  const semgrepAvailability = byTool.get('semgrep');

  const gitleaksOutcome: Promise<ToolOutcome> =
    gitleaksAvailability?.available
      ? runGitleaksScan(root, runner, { timeoutMs: options.gitleaksTimeoutMs })
      : Promise.resolve({
          tool: 'gitleaks' as const,
          status: 'unavailable' as const,
          items: [],
          durationMs: 0,
          message: 'gitleaks is not installed or is not on PATH.',
          filesScanned: null,
        });

  const semgrepOutcome: Promise<ToolOutcome> =
    semgrepAvailability?.available
      ? runSemgrepScan(root, runner, {
          timeoutMs: options.semgrepTimeoutMs,
          rulesPath: options.semgrepRulesPath,
        })
      : Promise.resolve({
          tool: 'semgrep' as const,
          status: 'unavailable' as const,
          items: [],
          durationMs: 0,
          message: 'semgrep is not installed or is not on PATH.',
          filesScanned: null,
        });

  const [gitleaks, semgrep] = await Promise.all([gitleaksOutcome, semgrepOutcome]);

  const items = sortItems([...gitleaks.items, ...semgrep.items]);
  // Suppression is only honoured for entries that carry a reason; a bare
  // pattern is left in the report and surfaced as an ignore warning.
  const ignore = await loadIgnoreFile(root);
  const { kept, ignored } = filterIgnoredItems(items, ignore.entries, {
    // Windows paths are case-insensitive; elsewhere keep exact matching.
    caseInsensitive: process.platform === 'win32',
  });

  const report: ScanReport = {
    schemaVersion: 1,
    root,
    startedAt: startedAt.toISOString(),
    durationMs: Date.now() - startedMs,
    filesEnumerated: files.length,
    items: kept,
    warnings,
    ignoredItems: ignored,
    ignoreWarnings: [
      ...ignore.warnings,
      ...(ignore.readWarning === null ? [] : [ignore.readWarning]),
    ],
    tools: [
      toToolStatus(gitleaks, gitleaksAvailability?.version ?? null),
      toToolStatus(semgrep, semgrepAvailability?.version ?? null),
    ],
    summary: summarizeItems(kept, semgrep.filesScanned),
  };

  return scanReportSchema.parse(report);
}
