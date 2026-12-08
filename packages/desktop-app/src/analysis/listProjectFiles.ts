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
}

const DEFAULT_MAX_FILES = 5000;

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

  async function walk(dir: string, isRoot = false): Promise<void> {
    if (files.length >= maxFiles) return;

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
      if (files.length >= maxFiles) return;
      if (entry.isSymbolicLink()) continue;

      const fullPath = join(dir, entry.name);

      if (entry.isDirectory()) {
        if (EXCLUDED_DIRECTORIES.has(entry.name)) continue;
        await walk(fullPath);
      } else if (entry.isFile()) {
        if (BINARY_EXTENSIONS.has(extname(entry.name).toLowerCase())) continue;
        files.push(toPosixRelative(root, fullPath));
      }
    }
  }

  await walk(root, true);
  return files;
}
