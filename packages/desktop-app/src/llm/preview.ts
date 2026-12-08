import { z } from 'zod';
import type { FindingCategory } from '../results/findingView';

/**
 * Exact-diff preview of what would be sent to a model: only the lines
 * around flagged (non-secret) findings, with secret-finding lines replaced
 * by a redaction marker. The user reviews this text before anything is
 * sent — building the preview itself sends nothing anywhere.
 */

export interface PreviewFindingInput {
  file: string;
  line: number;
  column: number | null;
  title: string;
  category: FindingCategory;
}

export interface PreviewLine {
  lineNumber: number;
  text: string;
  redacted: boolean;
}

export interface PreviewExcerpt {
  findingLines: number[];
  lines: PreviewLine[];
}

export interface PreviewFile {
  file: string;
  excerpts: PreviewExcerpt[];
}

export interface PreviewPayload {
  files: PreviewFile[];
  findingsCount: number;
  totalChars: number;
  estimatedTokens: number;
}

export const previewLineSchema = z.object({
  lineNumber: z.number().int().positive(),
  text: z.string(),
  redacted: z.boolean(),
});

export const previewPayloadSchema = z.object({
  files: z.array(
    z.object({
      file: z.string().min(1),
      excerpts: z.array(
        z.object({
          findingLines: z.array(z.number().int().positive()),
          lines: z.array(previewLineSchema),
        }),
      ),
    }),
  ),
  findingsCount: z.number().int().nonnegative(),
  totalChars: z.number().int().nonnegative(),
  estimatedTokens: z.number().int().nonnegative(),
});
export type PreviewPayloadSchema = z.infer<typeof previewPayloadSchema>;

export interface BuildPreviewOptions {
  /** Returns the file's lines (1-based by index+1), or null if unreadable. */
  getLines: (file: string) => string[] | null;
  contextLines?: number;
  maxExcerptsPerFile?: number;
  maxLineChars?: number;
}

const REDACTED_TEXT = '… redacted (secret line) …';

interface ExcerptRange {
  start: number;
  end: number;
  findingLines: number[];
}

export function buildPreview(
  findings: readonly PreviewFindingInput[],
  options: BuildPreviewOptions,
): PreviewPayload {
  const contextLines = options.contextLines ?? 2;
  const maxExcerptsPerFile = options.maxExcerptsPerFile ?? 20;
  const maxLineChars = options.maxLineChars ?? 300;

  const secretLinesByFile = new Map<string, Set<number>>();
  for (const finding of findings) {
    if (finding.category !== 'secret') continue;
    const set = secretLinesByFile.get(finding.file) ?? new Set<number>();
    set.add(finding.line);
    secretLinesByFile.set(finding.file, set);
  }

  const subjects = findings.filter((finding) => finding.category !== 'secret');
  const byFile = new Map<string, PreviewFindingInput[]>();
  for (const finding of subjects) {
    const group = byFile.get(finding.file) ?? [];
    group.push(finding);
    byFile.set(finding.file, group);
  }

  const files: PreviewFile[] = [];
  let findingsCount = 0;
  let totalChars = 0;

  for (const file of [...byFile.keys()].sort()) {
    const lines = options.getLines(file);
    if (lines === null) continue;

    const group = [...(byFile.get(file) ?? [])].sort((a, b) => a.line - b.line);
    const ranges: ExcerptRange[] = [];
    for (const finding of group) {
      const start = Math.max(1, finding.line - contextLines);
      const end = Math.min(lines.length, finding.line + contextLines);
      if (start > end) continue;
      const last = ranges[ranges.length - 1];
      if (last !== undefined && last.findingLines.includes(finding.line)) continue;
      if (last !== undefined && start <= last.end + 1) {
        last.end = Math.max(last.end, end);
        last.findingLines.push(finding.line);
      } else {
        ranges.push({ start, end, findingLines: [finding.line] });
      }
    }

    const merged = ranges.slice(0, maxExcerptsPerFile);
    if (merged.length === 0) continue;

    const secretLines = secretLinesByFile.get(file) ?? new Set<number>();
    const excerpts: PreviewExcerpt[] = merged.map((range) => {
      const excerptLines: PreviewLine[] = [];
      for (let lineNumber = range.start; lineNumber <= range.end; lineNumber += 1) {
        const raw = lines[lineNumber - 1] ?? '';
        if (secretLines.has(lineNumber)) {
          excerptLines.push({ lineNumber, text: REDACTED_TEXT, redacted: true });
          totalChars += REDACTED_TEXT.length;
        } else {
          const text =
            raw.length > maxLineChars ? `${raw.slice(0, maxLineChars)}…` : raw;
          excerptLines.push({ lineNumber, text, redacted: false });
          totalChars += text.length;
        }
      }
      return { findingLines: range.findingLines, lines: excerptLines };
    });

    findingsCount += merged.reduce((sum, range) => sum + range.findingLines.length, 0);
    files.push({ file, excerpts });
  }

  return {
    files,
    findingsCount,
    totalChars,
    estimatedTokens: Math.ceil(totalChars / 4),
  };
}
