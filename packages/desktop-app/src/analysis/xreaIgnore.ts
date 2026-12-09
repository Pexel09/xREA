import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { globMatches } from '../shared/glob.js';
import type { GlobMatchOptions } from '../shared/glob.js';
import type { AnalysisItem } from './reportModel.js';

/**
 * `.xreaignore` support.
 *
 * One entry per line: a project-relative path, a glob, or `path:line`,
 * followed by a required inline `# reason`. A bare pattern without a reason
 * is never honoured: it produces a warning and the finding is still
 * reported, so suppression can never be silent.
 */

export const IGNORE_FILE_NAME = '.xreaignore';

export interface IgnoreEntry {
  /** Normalized pattern (forward slashes, no leading `./`). */
  pattern: string;
  /** Line number when the entry was `path:line`, otherwise null. */
  line: number | null;
  reason: string;
  /** 1-based line in the ignore file, for diagnostics. */
  sourceLine: number;
}

export interface IgnoreParseResult {
  entries: IgnoreEntry[];
  warnings: string[];
}

export interface IgnoredItem {
  id: string;
  file: string;
  line: number;
  reason: string;
}

export interface IgnoreFilterResult {
  kept: AnalysisItem[];
  ignored: IgnoredItem[];
}

function normalizePattern(raw: string): string {
  return raw.trim().replace(/\\/g, '/').replace(/^\.\//, '');
}

/** Splits `path:line` on the final numeric suffix only. */
function splitLine(pattern: string): { pattern: string; line: number | null } {
  const match = /^(.*):(\d+)$/.exec(pattern);
  if (match === null) return { pattern, line: null };
  const pathPart = match[1] ?? '';
  if (pathPart.length === 0) return { pattern, line: null };
  return { pattern: pathPart, line: Number(match[2]) };
}

export function parseIgnoreFile(text: string): IgnoreParseResult {
  const entries: IgnoreEntry[] = [];
  const warnings: string[] = [];
  const lines = text.split(/\r?\n/);

  for (const [index, rawLine] of lines.entries()) {
    const sourceLine = index + 1;
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith('#')) continue;

    // `#` starts a comment only at the start of a line or after whitespace,
    // so a path that itself contains `#` is not cut in half.
    const comment = /(^|\s)#/.exec(line);
    const commentAt =
      comment === null ? -1 : comment.index + (comment[1]?.length ?? 0);
    const patternText = normalizePattern(
      commentAt === -1 ? line : line.slice(0, commentAt),
    );
    const reason =
      commentAt === -1 ? '' : line.slice(commentAt + 1).trim();

    if (patternText.length === 0) {
      warnings.push(
        `${IGNORE_FILE_NAME}:${sourceLine}: empty pattern was skipped.`,
      );
      continue;
    }
    if (reason.length === 0) {
      warnings.push(
        `${IGNORE_FILE_NAME}:${sourceLine}: "${patternText}" has no # reason, so the finding is still reported.`,
      );
      continue;
    }

    const { pattern, line: findingLine } = splitLine(patternText);
    entries.push({ pattern, line: findingLine, reason, sourceLine });
  }

  return { entries, warnings };
}

function entryMatches(
  entry: IgnoreEntry,
  item: AnalysisItem,
  options: GlobMatchOptions,
): boolean {
  if (entry.line !== null && entry.line !== item.line) return false;
  const file = normalizePattern(item.file);
  if (!entry.pattern.includes('*') && !entry.pattern.includes('?')) {
    return options.caseInsensitive === true
      ? entry.pattern.toLowerCase() === file.toLowerCase()
      : entry.pattern === file;
  }
  return globMatches(file, entry.pattern, options);
}

/**
 * Splits findings into kept and ignored. Case sensitivity follows the
 * caller's filesystem policy: Windows paths are compared case-insensitively,
 * every other platform stays case-sensitive (the default).
 */
export function filterIgnoredItems(
  items: readonly AnalysisItem[],
  entries: readonly IgnoreEntry[],
  options: GlobMatchOptions = {},
): IgnoreFilterResult {
  const kept: AnalysisItem[] = [];
  const ignored: IgnoredItem[] = [];

  for (const item of items) {
    const match = entries.find((entry) => entryMatches(entry, item, options));
    if (match === undefined) {
      kept.push(item);
    } else {
      ignored.push({
        id: item.id,
        file: item.file,
        line: item.line,
        reason: match.reason,
      });
    }
  }

  return { kept, ignored };
}

/**
 * Reads `.xreaignore` from the scan root. A missing file means no ignores;
 * any other read failure is returned as a warning rather than silently
 * pretending the file was empty.
 */
export async function loadIgnoreFile(
  root: string,
): Promise<IgnoreParseResult & { readWarning: string | null }> {
  try {
    const text = await readFile(join(root, IGNORE_FILE_NAME), 'utf8');
    return { ...parseIgnoreFile(text), readWarning: null };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      return { entries: [], warnings: [], readWarning: null };
    }
    return {
      entries: [],
      warnings: [],
      readWarning: `${IGNORE_FILE_NAME} could not be read; no findings were ignored.`,
    };
  }
}
