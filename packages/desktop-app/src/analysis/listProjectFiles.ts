import { readdir } from 'node:fs/promises';
import { extname, join, relative, sep } from 'node:path';

export const EXCLUDED_DIRECTORIES = new Set([
  '.git',
  '.turbo',
  '.next',
  '.cache',
  'build',
  'coverage',
  'dist',
  'node_modules',
  'out',
  'target',
  'vendor',
]);

const BINARY_EXTENSIONS = new Set([
  '.avif',
  '.dll',
  '.eot',
  '.exe',
  '.gif',
  '.gz',
  '.ico',
  '.jpeg',
  '.jpg',
  '.mov',
  '.mp3',
  '.mp4',
  '.pdf',
  '.png',
  '.so',
  '.tar',
  '.ttf',
  '.wasm',
  '.webp',
  '.woff',
  '.woff2',
  '.zip',
  '.7z',
]);

export interface ListProjectFilesOptions {
  maxFiles?: number;
  /** Called once when the walk stops at maxFiles: truncation is never silent. */
  onTruncated?: (maxFiles: number) => void;
}

// Matches the native fingerprint walk's bound. Analyzers scan the root
// themselves, so this only bounds the enumerated ledger; it must still be
// large enough that a normal monorepo is fully listed.
const DEFAULT_MAX_FILES = 50_000;

function toPosixRelative(root: string, fullPath: string): string {
  return relative(root, fullPath).split(sep).join('/');
}

/**
 * Lists the project's scannable files in deterministic order: entries are
 * visited sorted by name, generated/heavy trees (`node_modules`, `dist`,
 * `.git`, …) and binary files are skipped, symlinks are not followed, and
 * the result is capped. Paths are root-relative with forward slashes.
 */
export async function listProjectFiles(
  root: string,
  options: ListProjectFilesOptions = {},
): Promise<string[]> {
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES;
  const files: string[] = [];
  let reportedTruncation = false;

  async function walk(dir: string, isRoot = false): Promise<void> {
    // Once truncation is known, stop walking: nothing else can be added.
    if (reportedTruncation) return;

    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (error) {
      // A subdirectory deleted or made unreadable mid-traversal is
      // skipped; only the root failing means the scan path is invalid.
      if (isRoot) throw error;
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

    for (const entry of entries) {
      if (reportedTruncation) return;
      if (entry.isSymbolicLink()) continue;

      const fullPath = join(dir, entry.name);

      if (entry.isDirectory()) {
        if (EXCLUDED_DIRECTORIES.has(entry.name)) continue;
        await walk(fullPath);
      } else if (entry.isFile()) {
        if (BINARY_EXTENSIONS.has(extname(entry.name).toLowerCase())) continue;
        // Report truncation only when an eligible file would be dropped;
        // excluded entries must never raise it.
        if (files.length >= maxFiles) {
          reportedTruncation = true;
          options.onTruncated?.(maxFiles);
          return;
        }
        files.push(toPosixRelative(root, fullPath));
      }
    }
  }

  await walk(root, true);
  return files;
}
