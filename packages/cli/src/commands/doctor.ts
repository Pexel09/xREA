import path from 'node:path';
import { z } from 'zod';
import { loadShieldConfig } from '../config/load.js';
import { CliError } from '../errors.js';
import { listProjectFiles } from '../files.js';
import { createTargetMatchers, type TargetMatcher } from '../matcher.js';
import { isWithinRoot, toPosixPath } from '../paths.js';

const doctorInputSchema = z
  .object({
    cwd: z.string().trim().min(1).max(1024).optional(),
    configFile: z.string().trim().min(1).max(512).optional(),
  })
  .strict();

export interface DoctorInput {
  readonly cwd?: string;
  readonly configFile?: string;
}

export interface DoctorTarget {
  readonly name: string;
  readonly preset: string;
  readonly matchedFiles: readonly string[];
}

export interface DoctorOverlap {
  readonly moduleId: string;
  readonly targets: readonly string[];
}

export interface DoctorResult {
  readonly ok: boolean;
  readonly root: string;
  readonly configPath: string;
  readonly filesScanned: number;
  readonly targets: readonly DoctorTarget[];
  readonly unmatchedFiles: readonly string[];
  readonly overlaps: readonly DoctorOverlap[];
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
}

function displayPath(root: string, filePath: string): string {
  return isWithinRoot(root, filePath)
    ? toPosixPath(path.relative(root, filePath))
    : path.basename(filePath);
}

function collectMatches(
  files: readonly string[],
  matchers: readonly TargetMatcher[],
): { matches: Map<number, string[]>; overlaps: DoctorOverlap[] } {
  const matches = new Map<number, string[]>();
  const overlaps: DoctorOverlap[] = [];

  for (const matcher of matchers) {
    matches.set(matcher.index, []);
  }

  for (const file of files) {
    const matching = matchers.filter((matcher) => matcher.matches(file));

    for (const matcher of matching) {
      matches.get(matcher.index)?.push(file);
    }

    if (matching.length > 1) {
      overlaps.push({
        moduleId: file,
        targets: matching.map((matcher) => matcher.target.name),
      });
    }
  }

  return { matches, overlaps };
}

async function inspectViteConfig(root: string): Promise<{ error?: string; warning?: string }> {
  try {
    const vite = await import('vite');
    const resolved = await vite.resolveConfig({ root, logLevel: 'silent' }, 'build');

    if (resolved.build.sourcemap) {
      return {
        error: 'Vite build.sourcemap is enabled; protected builds must disable source maps.',
      };
    }

    return {};
  } catch {
    return {
      warning: 'Unable to inspect the Vite config; source-map conflicts could not be checked.',
    };
  }
}

/**
 * Read-only configuration and allowlist diagnostics. No obfuscation, network
 * access, or writes happen here.
 */
export async function runDoctor(input: DoctorInput = {}): Promise<DoctorResult> {
  const parsed = doctorInputSchema.safeParse(input);

  if (!parsed.success) {
    throw new CliError(
      'FLAGS',
      'Invalid xrea doctor options.',
      parsed.error.issues.map((issue) => `${issue.path.join('.') || 'options'}: ${issue.message}`),
    );
  }

  const root = path.resolve(parsed.data.cwd ?? process.cwd());
  const loaded = await loadShieldConfig({
    cwd: root,
    ...(parsed.data.configFile === undefined ? {} : { configFile: parsed.data.configFile }),
    mode: 'production',
  });
  const files = await listProjectFiles(root);
  const matchers = createTargetMatchers(loaded.config);
  const { matches, overlaps } = collectMatches(files, matchers);
  const errors: string[] = [];
  const warnings: string[] = [];
  const targets: DoctorTarget[] = [];
  const matchedFiles = new Set<string>();

  for (const matcher of matchers) {
    const targetFiles = matches.get(matcher.index) ?? [];

    for (const file of targetFiles) {
      matchedFiles.add(file);
    }

    targets.push({
      name: matcher.target.name,
      preset: matcher.target.preset,
      matchedFiles: targetFiles,
    });

    if (targetFiles.length === 0) {
      const message = `Target "${matcher.target.name}" matched zero project modules.`;

      if (loaded.config.build?.failOnUnmatchedTarget ?? true) {
        errors.push(message);
      } else {
        warnings.push(`${message} Continuing because failOnUnmatchedTarget is false.`);
      }
    } else if (targetFiles.length > 100) {
      warnings.push(
        `Target "${matcher.target.name}" matches ${targetFiles.length} modules; obfuscation may be slow.`,
      );
    }
  }

  for (const overlap of overlaps) {
    warnings.push(
      `Module ${overlap.moduleId} matches multiple targets (${overlap.targets.join(
        ', ',
      )}); the first target wins.`,
    );
  }

  const viteCheck = await inspectViteConfig(root);

  if (viteCheck.error !== undefined) {
    errors.push(viteCheck.error);
  }

  if (viteCheck.warning !== undefined) {
    warnings.push(viteCheck.warning);
  }

  const unmatchedFiles = files.filter((file) => !matchedFiles.has(file));

  return {
    ok: errors.length === 0,
    root,
    configPath: displayPath(root, loaded.configPath),
    filesScanned: files.length,
    targets,
    unmatchedFiles,
    overlaps,
    errors,
    warnings,
  };
}

export function formatDoctorResult(result: DoctorResult, json: boolean): string {
  if (json) {
    return JSON.stringify(result, null, 2);
  }

  const lines = [
    'xREA doctor',
    `config: ${result.configPath}`,
    `scanned: ${result.filesScanned} source file(s)`,
  ];

  if (result.errors.length > 0) {
    lines.push('', 'errors:');
    for (const error of result.errors) {
      lines.push(`  - ${error}`);
    }
  }

  if (result.warnings.length > 0) {
    lines.push('', 'warnings:');
    for (const warning of result.warnings) {
      lines.push(`  - ${warning}`);
    }
  }

  lines.push('', 'targets:');
  for (const target of result.targets) {
    lines.push(`  - ${target.name} (${target.preset}): ${target.matchedFiles.length} matched`);
    for (const file of target.matchedFiles) {
      lines.push(`      ${file}`);
    }
  }

  if (result.unmatchedFiles.length > 0) {
    lines.push('', 'unmatched files:');
    for (const file of result.unmatchedFiles) {
      lines.push(`  - ${file}`);
    }
  }

  lines.push('', result.ok ? 'Result: ok' : 'Result: failed');

  return lines.join('\n');
}
