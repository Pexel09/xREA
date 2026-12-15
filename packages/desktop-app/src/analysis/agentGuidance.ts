import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import type { Stats } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

/**
 * Post-Protect guidance for future AI-assisted sessions.
 *
 * Writes a marked, idempotent section into the project's CLAUDE.md (or
 * AGENTS.md when that is the file the project already uses; CLAUDE.md is
 * created when neither exists). The rules restate what this protection pass
 * actually covered and what it did not, so a later agent does not
 * reintroduce a fixed finding.
 */

export const GUIDANCE_START = '<!-- xrea:start -->';
export const GUIDANCE_END = '<!-- xrea:end -->';

const ZERO_WIDTH = '\u200B';

export interface AgentGuidanceInput {
  protectedFiles: readonly string[];
  configFile: string;
  buildId: string;
}

export interface AgentGuidanceResult {
  file: string;
  created: boolean;
  warning: string | null;
}

/**
 * Metadata is untrusted project data: a filename containing a marker token
 * would otherwise create a phantom section boundary. The zero-width space
 * keeps the text readable while making the token non-matching.
 */
export function escapeGuidanceMarkers(value: string): string {
  return value
    .split(GUIDANCE_START)
    .join(`<${ZERO_WIDTH}!-- xrea:start --${ZERO_WIDTH}>`)
    .split(GUIDANCE_END)
    .join(`<${ZERO_WIDTH}!-- xrea:end --${ZERO_WIDTH}>`);
}

function bulletList(files: readonly string[]): string {
  const unique = [...new Set(files)].sort();
  if (unique.length === 0) return '- (no files were recorded for this pass)';
  return unique
    .map((file) => `- \`${escapeGuidanceMarkers(file)}\``)
    .join('\n');
}

export function buildGuidanceSection(input: AgentGuidanceInput): string {
  const buildId = escapeGuidanceMarkers(input.buildId);
  const configFile = escapeGuidanceMarkers(input.configFile);
  return [
    GUIDANCE_START,
    '## xREA protection rules',
    '',
    `This project was protected by xREA (build \`${buildId}\`, config \`${configFile}\`). Keep future changes consistent with that protection:`,
    '',
    "- Never hardcode secrets, API keys, or tokens in source, config, or tests. Use the project's secret handling instead.",
    '- Route sensitive logic through the protected modules listed below; do not copy it into unprotected files.',
    '- Do not hand-edit generated output (`.xrea/`, the build `dist/`). Change the source and rebuild.',
    '- Re-run xREA (`xrea scan` or the xREA desktop app) before shipping, and after changing any file below.',
    '- Obfuscation raises the cost of reverse engineering; it does not make code unreadable or secret. Keep decisions that must stay secret on a server you control.',
    '',
    'Protected modules:',
    bulletList(input.protectedFiles),
    '',
    'Files outside this list are not covered by this pass. Re-scan to see what is still unprotected before shipping.',
    GUIDANCE_END,
  ].join('\n');
}

export interface GuidanceMergeResult {
  text: string;
  /** Set when malformed markers forced an append instead of a replace. */
  warning: string | null;
}

interface MarkerPair {
  start: number;
  end: number;
}

/**
 * Pairs markers in order. A start that opens while another is open, an end
 * without a start, or an unclosed start all make the file malformed: an
 * unmatched start must never pair with the end of a later section.
 */
function markerPairs(text: string): { pairs: MarkerPair[]; malformed: boolean } {
  const markers: Array<{ kind: 'start' | 'end'; index: number }> = [];
  let cursor = 0;
  for (;;) {
    const start = text.indexOf(GUIDANCE_START, cursor);
    const end = text.indexOf(GUIDANCE_END, cursor);
    if (start === -1 && end === -1) break;
    if (start !== -1 && (end === -1 || start < end)) {
      markers.push({ kind: 'start', index: start });
      cursor = start + GUIDANCE_START.length;
    } else {
      markers.push({ kind: 'end', index: end });
      cursor = end + GUIDANCE_END.length;
    }
  }

  const pairs: MarkerPair[] = [];
  let open: number | null = null;
  let malformed = false;
  for (const marker of markers) {
    if (marker.kind === 'start') {
      if (open !== null) malformed = true;
      open = marker.index;
    } else if (open === null) {
      malformed = true;
    } else {
      pairs.push({ start: open, end: marker.index });
      open = null;
    }
  }
  if (open !== null) malformed = true;
  return { pairs, malformed };
}

/**
 * Replaces one unambiguous complete marked section; otherwise appends the
 * new section and leaves the malformed region untouched, with a warning.
 */
export function mergeGuidance(
  existing: string,
  section: string,
): GuidanceMergeResult {
  const { pairs, malformed } = markerPairs(existing);
  if (!malformed && pairs.length === 1) {
    const pair = pairs[0]!;
    return {
      text: `${existing.slice(0, pair.start)}${section}${existing.slice(pair.end + GUIDANCE_END.length)}`,
      warning: null,
    };
  }
  const separator =
    existing.length === 0 ? '' : existing.endsWith('\n') ? '\n' : '\n\n';
  return {
    text: `${existing}${separator}${section}\n`,
    warning:
      malformed || pairs.length > 1
        ? 'The existing xREA section markers are ambiguous; the new rules were appended instead of replacing them.'
        : null,
  };
}

function refusal(file: string): AgentGuidanceResult {
  return {
    file,
    created: false,
    warning: `${file} is a symbolic link, so the xREA rules were not written into it.`,
  };
}

function unreadable(file: string): AgentGuidanceResult {
  return {
    file,
    created: false,
    warning: `The xREA rules could not be read from ${file}; it was left untouched.`,
  };
}

/**
 * Reads a regular file without following a symlink at the path. On POSIX
 * O_NOFOLLOW makes the open fail for a link; Windows has no such flag, so
 * the path is checked after opening but before any content is read. The
 * descriptor is what gets read, so a later path swap cannot change the data.
 */
function readRegularFileNoFollow(path: string): string | null {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  } catch {
    return null;
  }
  try {
    if (!fstatSync(fd).isFile()) return null;
    if (lstatSync(path).isSymbolicLink()) return null;
    return readFileSync(fd, 'utf8');
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

function sameFile(a: Stats, b: Stats): boolean {
  if (a.ino !== 0 && b.ino !== 0) return a.ino === b.ino && a.dev === b.dev;
  return a.size === b.size && a.birthtimeMs === b.birthtimeMs;
}

function writeAll(fd: number, text: string): void {
  const buffer = Buffer.from(text, 'utf8');
  let offset = 0;
  while (offset < buffer.length) {
    offset += writeSync(fd, buffer, offset, buffer.length - offset);
  }
}

/**
 * Chooses CLAUDE.md when present, else AGENTS.md, else creates CLAUDE.md.
 *
 * Existing files are read and replaced without ever following a symlink: the
 * read goes through a no-follow descriptor, the new content is written to an
 * exclusively created temp file whose mode is applied through that same
 * descriptor, and the temp name is verified to still be that file before the
 * atomic rename. If the destination changed since it was read, it wins and
 * the update is reported as a warning. A refusal is a warning, never a
 * failed protection.
 */
export function updateAgentGuidance(
  root: string,
  input: AgentGuidanceInput,
): AgentGuidanceResult {
  const candidates = ['CLAUDE.md', 'AGENTS.md'] as const;
  let file: string = candidates[0];
  let exists = false;

  for (const candidate of candidates) {
    // lstat, not existsSync: a dangling symlink must count as present so the
    // write below can refuse it instead of creating its target outside root.
    try {
      lstatSync(join(root, candidate));
    } catch {
      continue;
    }
    file = candidate;
    exists = true;
    break;
  }

  const path = join(root, file);
  const section = buildGuidanceSection(input);
  try {
    let existing: string | null = null;
    if (exists) {
      if (lstatSync(path).isSymbolicLink()) return refusal(file);
      existing = readRegularFileNoFollow(path);
      if (existing === null) return unreadable(file);
    }

    let merged = mergeGuidance(existing ?? '', section);
    if (existing !== null && merged.text === existing) {
      return { file, created: false, warning: merged.warning };
    }

    if (existing === null) {
      try {
        writeFileSync(path, merged.text, { flag: 'wx' });
        return { file, created: true, warning: merged.warning };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        // Something appeared after the lstat: inspect it, then replace it
        // safely below instead of writing through it.
        if (lstatSync(path).isSymbolicLink()) return refusal(file);
        const current = readRegularFileNoFollow(path);
        if (current === null) return unreadable(file);
        existing = current;
        merged = mergeGuidance(existing, section);
      }
    }

    const temp = join(root, `.${file}.xrea-${randomUUID()}.tmp`);
    // 0600 from the first byte: private content is never world-readable,
    // even before the destination's own mode is applied.
    const fd = openSync(temp, 'wx', 0o600);
    const owned = fstatSync(fd);
    let renamed = false;
    try {
      writeAll(fd, merged.text);

      // Carry the destination mode over through the descriptor we own,
      // never through a path that could be substituted.
      try {
        const current = lstatSync(path);
        if (!current.isSymbolicLink() && current.isFile()) {
          fchmodSync(fd, current.mode);
        }
      } catch {
        // Mode preservation is best-effort; content replacement is not.
      }

      // The temp directory entry must still be our open file.
      let named: Stats | null = null;
      try {
        named = lstatSync(temp);
      } catch {
        named = null;
      }
      if (named === null || !sameFile(owned, named)) {
        return {
          file,
          created: false,
          warning: `The temporary file for ${file} was replaced; ${file} was left untouched.`,
        };
      }

      // A concurrent edit after the snapshot must win over this write.
      const current = readRegularFileNoFollow(path);
      if (current === null || current !== existing) {
        return {
          file,
          created: false,
          warning: `${file} changed while the xREA rules were being written; it was left untouched.`,
        };
      }

      renameSync(temp, path);
      renamed = true;
    } finally {
      closeSync(fd);
      if (!renamed) {
        try {
          const leftover = lstatSync(temp);
          if (sameFile(owned, leftover)) rmSync(temp, { force: true });
        } catch {
          // Already renamed or removed.
        }
      }
    }
    return { file, created: false, warning: merged.warning };
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'unknown error';
    return {
      file,
      created: false,
      warning: `The xREA rules could not be written to ${file}: ${detail}`,
    };
  }
}
