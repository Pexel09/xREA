import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { toPosixPath } from './paths.js';
import { isSupportedSource } from './source.js';

const SKIPPED_DIRECTORIES = new Set([
  'node_modules',
  '.git',
  '.xrea',
  'dist',
  'build',
  'out',
  '.turbo',
  'coverage',
  '.tmp',
  '.cache',
]);

async function walk(root: string, relativeDirectory: string, files: string[]): Promise<void> {
  const directory = path.join(root, relativeDirectory);
  let entries;

  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    const relative = path.join(relativeDirectory, entry.name);

    if (entry.isSymbolicLink()) {
      continue;
    }

    if (entry.isDirectory()) {
      if (!SKIPPED_DIRECTORIES.has(entry.name)) {
        await walk(root, relative, files);
      }
      continue;
    }

    if (entry.isFile() && isSupportedSource(entry.name)) {
      files.push(toPosixPath(relative));
    }
  }
}

/**
 * Lists candidate source files for diagnostics. This is intentionally a pure
 * filesystem walk with hard exclusions; it never follows symlinks or reads
 * outside the project root.
 */
export async function listProjectFiles(root: string): Promise<string[]> {
  const files: string[] = [];

  await walk(path.resolve(root), '', files);

  return files.sort((left, right) => left.localeCompare(right));
}
