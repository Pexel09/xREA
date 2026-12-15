import { z } from 'zod';

/**
 * Pure scan-report model (Zod schemas + types + ordering/summary helpers).
 *
 * This module has no Node imports so the React frontend can reuse the exact
 * same shapes for its (Phase 3) mock data and, from Phase 4, for real scan
 * results returned over the Tauri bridge. Node-only helpers (ID hashing,
 * path normalization) live in `result.ts`, which re-exports this module.
 */

export const analysisKindSchema = z.enum(['secret', 'vulnerability', 'dependency']);
export type AnalysisKind = z.infer<typeof analysisKindSchema>;

export const severitySchema = z.enum(['critical', 'high', 'medium', 'low', 'info']);
export type Severity = z.infer<typeof severitySchema>;

export const analysisToolSchema = z.enum(['gitleaks', 'semgrep', 'osv']);
export type AnalysisTool = z.infer<typeof analysisToolSchema>;

export const toolRunStatusSchema = z.enum(['ok', 'unavailable', 'error', 'timeout']);
export type ToolRunStatus = z.infer<typeof toolRunStatusSchema>;

/**
 * One analyzer observation. Deliberately contains NO matched source text and
 * NO secret values — only where it was found and a one-line explanation.
 */
export const analysisItemSchema = z.object({
  id: z.string().min(1),
  kind: analysisKindSchema,
  severity: severitySchema,
  tool: analysisToolSchema,
  rule: z.string().min(1),
  title: z.string().min(1),
  /** Longer explanation when the analyzer provides one (gitleaks/semgrep items fall back to the title). */
  explanation: z.string().optional(),
  /** Advisory URL for dependency findings (OSV); absent for source analyzers. */
  advisoryUrl: z.string().optional(),
  file: z.string().min(1),
  line: z.number().int().positive(),
  column: z.number().int().positive().nullable(),
});
export type AnalysisItem = z.infer<typeof analysisItemSchema>;

export const toolStatusSchema = z.object({
  tool: analysisToolSchema,
  status: toolRunStatusSchema,
  version: z.string().nullable(),
  itemCount: z.number().int().nonnegative(),
  durationMs: z.number().int().nonnegative(),
  message: z.string().nullable(),
});
export type ToolStatus = z.infer<typeof toolStatusSchema>;

export const scanSummarySchema = z.object({
  totalItems: z.number().int().nonnegative(),
  byKind: z.object({
    secret: z.number().int().nonnegative(),
    vulnerability: z.number().int().nonnegative(),
    // Defaulted so reports serialized before dependency findings existed still parse.
    dependency: z.number().int().nonnegative().default(0),
  }),
  bySeverity: z.object({
    critical: z.number().int().nonnegative(),
    high: z.number().int().nonnegative(),
    medium: z.number().int().nonnegative(),
    low: z.number().int().nonnegative(),
    info: z.number().int().nonnegative(),
  }),
  filesScanned: z.number().int().nonnegative().nullable(),
});
export type ScanSummary = z.infer<typeof scanSummarySchema>;

/** A finding suppressed by `.xreaignore`, kept in the report for auditability. */
export const ignoredItemSchema = z.object({
  id: z.string().min(1),
  file: z.string().min(1),
  line: z.number().int().positive(),
  reason: z.string().min(1),
});
export type IgnoredItem = z.infer<typeof ignoredItemSchema>;

export const scanReportSchema = z.object({
  schemaVersion: z.literal(1),
  root: z.string().min(1),
  startedAt: z.string().min(1),
  durationMs: z.number().int().nonnegative(),
  filesEnumerated: z.number().int().nonnegative(),
  items: z.array(analysisItemSchema),
  /** Scanner-level caveats (for example a truncated file enumeration). */
  warnings: z.array(z.string()).default([]),
  /** Findings `.xreaignore` suppressed, with the reason that suppressed them. */
  ignoredItems: z.array(ignoredItemSchema).default([]),
  /** Entries refused or unreadable: suppression was never silent. */
  ignoreWarnings: z.array(z.string()).default([]),
  tools: z.array(toolStatusSchema),
  summary: scanSummarySchema,
});
export type ScanReport = z.infer<typeof scanReportSchema>;

/** Deterministic ordering: file, line, column, kind, rule. */
export function compareItems(a: AnalysisItem, b: AnalysisItem): number {
  if (a.file !== b.file) return a.file < b.file ? -1 : 1;
  if (a.line !== b.line) return a.line - b.line;
  const columnDelta = (a.column ?? 0) - (b.column ?? 0);
  if (columnDelta !== 0) return columnDelta;
  if (a.kind !== b.kind) return a.kind < b.kind ? -1 : 1;
  if (a.rule !== b.rule) return a.rule < b.rule ? -1 : 1;
  return 0;
}

export function sortItems(items: AnalysisItem[]): AnalysisItem[] {
  return [...items].sort(compareItems);
}

export function summarizeItems(
  items: AnalysisItem[],
  filesScanned: number | null,
): ScanSummary {
  const bySeverity: Record<Severity, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    info: 0,
  };
  const byKind: Record<AnalysisKind, number> = {
    secret: 0,
    vulnerability: 0,
    dependency: 0,
  };

  for (const item of items) {
    byKind[item.kind] += 1;
    bySeverity[item.severity] += 1;
  }

  return {
    totalItems: items.length,
    byKind,
    bySeverity,
    filesScanned,
  };
}
