import { createHash } from 'node:crypto';
import { isAbsolute, relative } from 'node:path';
import type {
  AnalysisItem,
  AnalysisKind,
  AnalysisTool,
  ToolRunStatus,
} from './reportModel.js';

export * from './reportModel.js';

/** Raw per-tool result before it is merged into a ScanReport. */
export interface ToolOutcome {
  tool: AnalysisTool;
  status: ToolRunStatus;
  items: AnalysisItem[];
  durationMs: number;
  message: string | null;
  filesScanned: number | null;
}

export interface CreateItemIdInput {
  kind: AnalysisKind;
  tool: AnalysisTool;
  rule: string;
  file: string;
  line: number;
  column: number | null;
}

/** Stable ID: identical analyzer output yields identical IDs across runs. */
export function createItemId(input: CreateItemIdInput): string {
  const material = [
    input.kind,
    input.tool,
    input.rule,
    input.file,
    String(input.line),
    input.column === null ? '' : String(input.column),
  ].join('\u0000');
  return createHash('sha256').update(material).digest('hex').slice(0, 20);
}

/**
 * Normalizes a tool-reported path to a portable, root-relative POSIX path.
 * Absolute paths (semgrep on Windows) are made relative to the scan root;
 * backslashes always become forward slashes.
 */
export function normalizeReportPath(root: string, file: string): string {
  let result = file;
  if (isAbsolute(file)) {
    result = relative(root, file);
  }
  result = result.replace(/\\/g, '/');
  while (result.startsWith('./')) {
    result = result.slice(2);
  }
  return result;
}
