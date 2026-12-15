import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { runCommand } from './commandRunner.js';
import type { CommandRunner } from './commandRunner.js';
import {
  createItemId,
  normalizeReportPath,
  sortItems,
} from './result.js';
import { resolveToolCommand } from './toolPath.js';
import type { AnalysisItem, ToolOutcome } from './result.js';

const DEFAULT_TIMEOUT_MS = 120_000;

/**
 * The fields we read from a gitleaks JSON entry. Everything else — notably
 * `Secret` and `Match` — is dropped by the schema and never reaches a
 * report, a log line, or the UI.
 */
const gitleaksEntrySchema = z.object({
  RuleID: z.string().min(1),
  Description: z.string(),
  StartLine: z.number().int().positive(),
  StartColumn: z.number().int().positive().optional(),
  File: z.string().min(1),
});

export function parseGitleaksReport(raw: unknown, root: string): AnalysisItem[] {
  if (raw === null) {
    return [];
  }
  const entries = z.array(gitleaksEntrySchema).parse(raw);

  return sortItems(
    entries.map((entry) => {
      const file = normalizeReportPath(root, entry.File);
      const line = entry.StartLine;
      const column = entry.StartColumn ?? null;
      return {
        id: createItemId({ kind: 'secret', tool: 'gitleaks', rule: entry.RuleID, file, line, column }),
        kind: 'secret' as const,
        severity: 'critical' as const,
        tool: 'gitleaks' as const,
        rule: entry.RuleID,
        title: entry.Description.trim().length > 0 ? entry.Description.trim() : entry.RuleID,
        file,
        line,
        column,
      };
    }),
  );
}

export interface GitleaksScanOptions {
  timeoutMs?: number;
}

export async function runGitleaksScan(
  root: string,
  runner: CommandRunner = runCommand,
  options: GitleaksScanOptions = {},
): Promise<ToolOutcome> {
  const reportPath = join(tmpdir(), `xrea-gitleaks-${randomUUID()}.json`);

  try {
    const result = await runner({
      command: resolveToolCommand('gitleaks'),
      args: [
        'detect',
        '--source',
        root,
        '--no-git',
        '--report-format',
        'json',
        '--report-path',
        reportPath,
        '--redact',
        '--exit-code',
        '0',
      ],
      cwd: root,
      timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    });

    if (result.timedOut) {
      return {
        tool: 'gitleaks',
        status: 'timeout',
        items: [],
        durationMs: result.durationMs,
        message: 'gitleaks timed out before finishing the scan.',
        filesScanned: null,
      };
    }
    if (result.spawnError === 'ENOENT') {
      return {
        tool: 'gitleaks',
        status: 'unavailable',
        items: [],
        durationMs: result.durationMs,
        message: 'gitleaks is not installed or is not on PATH.',
        filesScanned: null,
      };
    }
    if (result.spawnError !== null) {
      return {
        tool: 'gitleaks',
        status: 'error',
        items: [],
        durationMs: result.durationMs,
        message: 'gitleaks could not be started.',
        filesScanned: null,
      };
    }

    let raw: unknown;
    try {
      const text = readFileSync(reportPath, 'utf8');
      raw = JSON.parse(text) as unknown;
    } catch {
      return {
        tool: 'gitleaks',
        status: 'error',
        items: [],
        durationMs: result.durationMs,
        message: 'gitleaks produced no readable report.',
        filesScanned: null,
      };
    }

    try {
      const items = parseGitleaksReport(raw, root);
      return {
        tool: 'gitleaks',
        status: 'ok',
        items,
        durationMs: result.durationMs,
        message: null,
        filesScanned: null,
      };
    } catch {
      return {
        tool: 'gitleaks',
        status: 'error',
        items: [],
        durationMs: result.durationMs,
        message: 'gitleaks report had an unexpected shape.',
        filesScanned: null,
      };
    }
  } finally {
    rmSync(reportPath, { force: true });
  }
}
