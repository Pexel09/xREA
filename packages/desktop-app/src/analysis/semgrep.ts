import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { EXCLUDED_DIRECTORIES } from './listProjectFiles.js';
import { DEFAULT_RULES_YAML } from './rulesText.js';
import { runCommand } from './commandRunner.js';
import type { CommandRunner } from './commandRunner.js';
import {
  createItemId,
  normalizeReportPath,
  sortItems,
} from './result.js';
import { resolveToolCommand } from './toolPath.js';
import type { AnalysisItem, Severity, ToolOutcome } from './result.js';

const DEFAULT_TIMEOUT_MS = 300_000;

const semgrepEntrySchema = z.object({
  path: z.string().min(1),
  start: z.object({
    line: z.number().int().positive(),
    col: z.number().int().positive().optional(),
  }),
  check_id: z.string().min(1),
  extra: z.object({
    message: z.string(),
    severity: z.string().optional(),
  }),
});

const semgrepReportSchema = z.object({
  results: z.array(semgrepEntrySchema),
  errors: z.array(z.unknown()).optional(),
  paths: z
    .object({
      scanned: z.array(z.unknown()).optional(),
    })
    .optional(),
});

export interface ParsedSemgrepReport {
  items: AnalysisItem[];
  filesScanned: number | null;
  errorCount: number;
}

/**
 * Semgrep prefixes local rule IDs with the config path (e.g.
 * `src.analysis.rules.xrea.dangerous-eval`). Strip everything before our
 * `xrea.` namespace so packaged and dev runs report the same rule names.
 * Rule IDs from other configs pass through unchanged.
 */
function normalizeRuleId(checkId: string): string {
  const marker = '.xrea.';
  const index = checkId.lastIndexOf(marker);
  return index >= 0 ? checkId.slice(index + 1) : checkId;
}

function mapSeverity(rawSeverity: string | undefined): Severity {
  switch ((rawSeverity ?? '').toUpperCase()) {
    case 'ERROR':
      return 'high';
    case 'WARNING':
      return 'medium';
    case 'INFO':
      return 'low';
    default:
      return 'low';
  }
}

export function parseSemgrepReport(raw: unknown, root: string): ParsedSemgrepReport {
  const report = semgrepReportSchema.parse(raw);

  const items = sortItems(
    report.results.map((entry) => {
      const file = normalizeReportPath(root, entry.path);
      const line = entry.start.line;
      const column = entry.start.col ?? null;
      const rule = normalizeRuleId(entry.check_id);
      const title = entry.extra.message.replace(/\s+/g, ' ').trim() || rule;
      return {
        id: createItemId({ kind: 'vulnerability', tool: 'semgrep', rule, file, line, column }),
        kind: 'vulnerability' as const,
        severity: mapSeverity(entry.extra.severity),
        tool: 'semgrep' as const,
        rule,
        title,
        file,
        line,
        column,
      };
    }),
  );

  return {
    items,
    filesScanned: report.paths?.scanned?.length ?? null,
    errorCount: report.errors?.length ?? 0,
  };
}

let cachedRulesPath: string | null = null;

/**
 * Materializes the bundled ruleset (embedded text, so the compiled sidecar
 * needs no adjacent files) into a fresh per-process temp directory and
 * returns its path. The directory is created with mkdtempSync rather than
 * trusting a predictable shared path another local user/process could
 * pre-plant. Offline by construction: no registry calls ever.
 */
export function defaultRulesPath(): string {
  if (cachedRulesPath !== null) return cachedRulesPath;
  const dir = mkdtempSync(join(tmpdir(), 'xrea-rules-'));
  const path = join(dir, 'rules.yaml');
  writeFileSync(path, DEFAULT_RULES_YAML, { flag: 'wx' });
  cachedRulesPath = path;
  return path;
}

export interface SemgrepScanOptions {
  timeoutMs?: number;
  rulesPath?: string;
}

export async function runSemgrepScan(
  root: string,
  runner: CommandRunner = runCommand,
  options: SemgrepScanOptions = {},
): Promise<ToolOutcome> {
  const result = await runner({
    command: resolveToolCommand('semgrep'),
    args: [
      'scan',
      '--json',
      '--quiet',
      '--disable-version-check',
      '--metrics=off',
      // Scan the files on disk, including untracked ones: a pre-ship scanner
      // that skipped uncommitted files would miss exactly the leaks it exists
      // to catch. Heavy/generated trees are excluded explicitly instead.
      // Note: semgrep's built-in default ignores still skip test/ trees —
      // secrets there are still covered by the gitleaks pass.
      '--no-git-ignore',
      // Same exclusions as project enumeration, so the scanned set stays
      // aligned with `listProjectFiles` (including `.cache` and `target`).
      ...[...EXCLUDED_DIRECTORIES].map((dir) => `--exclude=${dir}`),
      '--config',
      options.rulesPath ?? defaultRulesPath(),
      root,
    ],
    cwd: root,
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  });

  if (result.timedOut) {
    return {
      tool: 'semgrep',
      status: 'timeout',
      items: [],
      durationMs: result.durationMs,
      message: 'semgrep timed out before finishing the scan.',
      filesScanned: null,
    };
  }
  if (result.spawnError === 'ENOENT') {
    return {
      tool: 'semgrep',
      status: 'unavailable',
      items: [],
      durationMs: result.durationMs,
      message: 'semgrep is not installed or is not on PATH.',
      filesScanned: null,
    };
  }
  if (result.spawnError !== null) {
    return {
      tool: 'semgrep',
      status: 'error',
      items: [],
      durationMs: result.durationMs,
      message: 'semgrep could not be started.',
      filesScanned: null,
    };
  }

  let parsed: ParsedSemgrepReport;
  try {
    parsed = parseSemgrepReport(JSON.parse(result.stdout) as unknown, root);
  } catch {
    return {
      tool: 'semgrep',
      status: 'error',
      items: [],
      durationMs: result.durationMs,
      message: 'semgrep output could not be parsed.',
      filesScanned: null,
    };
  }

  if (parsed.errorCount > 0 && parsed.items.length === 0) {
    return {
      tool: 'semgrep',
      status: 'error',
      items: [],
      durationMs: result.durationMs,
      message: 'semgrep reported errors and produced no results.',
      filesScanned: parsed.filesScanned,
    };
  }

  return {
    tool: 'semgrep',
    status: 'ok',
    items: parsed.items,
    durationMs: result.durationMs,
    message: null,
    filesScanned: parsed.filesScanned,
  };
}
