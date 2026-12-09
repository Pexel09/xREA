import { pathToFileURL } from 'node:url';
import { ScanInputError, scanProject } from './scan.js';
import type { ScanReport } from './result.js';

/**
 * Headless scan entrypoint shared by the desktop bridge's CLI and the Agent
 * Skill scripts.
 *
 * Usage: xrea-scan [project-directory] [--fail-on critical|high|medium|low]
 *                  [--format json|text]
 *
 * Exit codes: 0 = complete scan, all tools ok, no gated finding · 1 = invalid
 * input, or a gated finding in a complete scan · 2 = partial scan (a tool was
 * unavailable/errored/timed out).
 */

export type FailOnSeverity = 'critical' | 'high' | 'medium' | 'low';
export type HeadlessFormat = 'json' | 'text';

const SEVERITY_RANK = {
  info: 0,
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
} as const;

const FAIL_ON_RANK: Record<FailOnSeverity, number> = {
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

export interface HeadlessOptions {
  root: string;
  failOn: FailOnSeverity | null;
  format: HeadlessFormat;
}

export interface HeadlessParseResult {
  options: HeadlessOptions;
  errors: string[];
  help: boolean;
}

export const HEADLESS_USAGE = [
  'Usage: xrea-scan [project-directory] [options]',
  '',
  'Options:',
  '  --fail-on <critical|high|medium|low>  Exit 1 when an unresolved finding at or above this severity remains.',
  '  --format <json|text>                 Output format (default: json).',
  '  -h, --help                           Show this help.',
].join('\n');

function failOnValue(value: string | undefined): FailOnSeverity | null {
  return value === 'critical' ||
    value === 'high' ||
    value === 'medium' ||
    value === 'low'
    ? value
    : null;
}

function formatValue(value: string | undefined): HeadlessFormat | null {
  return value === 'json' || value === 'text' ? value : null;
}

export function parseHeadlessArgs(args: readonly string[]): HeadlessParseResult {
  let root = '.';
  let failOn: FailOnSeverity | null = null;
  let format: HeadlessFormat = 'json';
  let help = false;
  const errors: string[] = [];
  const positionals: string[] = [];

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? '';
    if (arg === '--fail-on' || arg.startsWith('--fail-on=')) {
      const value =
        arg === '--fail-on' ? args[(index += 1)] : arg.slice('--fail-on='.length);
      const parsed = failOnValue(value);
      if (parsed === null) {
        errors.push('--fail-on expects one of critical, high, medium, low.');
      } else {
        failOn = parsed;
      }
    } else if (arg === '--format' || arg.startsWith('--format=')) {
      const value =
        arg === '--format' ? args[(index += 1)] : arg.slice('--format='.length);
      const parsed = formatValue(value);
      if (parsed === null) {
        errors.push('--format expects json or text.');
      } else {
        format = parsed;
      }
    } else if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg.startsWith('-')) {
      errors.push(`Unknown option: ${arg}`);
    } else {
      positionals.push(arg);
    }
  }

  if (positionals.length > 1) {
    errors.push('Only one project directory can be scanned at a time.');
  }
  const first = positionals[0];
  if (first !== undefined) root = first;

  return { options: { root, failOn, format }, errors, help };
}

/** True when any reported finding is at or above the gate severity. */
export function meetsFailOn(
  report: Pick<ScanReport, 'items'>,
  failOn: FailOnSeverity | null,
): boolean {
  if (failOn === null) return false;
  const threshold = FAIL_ON_RANK[failOn];
  return report.items.some((item) => SEVERITY_RANK[item.severity] >= threshold);
}

function toolLine(tool: ScanReport['tools'][number]): string {
  const version = tool.version === null ? '' : ` ${tool.version}`;
  const message = tool.message === null ? '' : `: ${tool.message}`;
  return `${tool.tool} ${tool.status}${version}${message}`;
}

/** Human-readable report. Never includes matched source text or secrets. */
export function formatTextReport(report: ScanReport): string {
  const counts = report.summary.bySeverity;
  const lines = [
    'xREA scan',
    `root: ${report.root}`,
    `files: ${report.filesEnumerated} enumerated${
      report.summary.filesScanned === null
        ? ''
        : `, ${report.summary.filesScanned} scanned`
    }`,
    `findings: ${report.summary.totalItems} (critical ${counts.critical}, high ${counts.high}, medium ${counts.medium}, low ${counts.low}, info ${counts.info})`,
    `ignored: ${report.ignoredItems.length}`,
    '',
    'tools:',
    ...report.tools.map((tool) => `  - ${toolLine(tool)}`),
  ];

  if (report.warnings.length > 0) {
    // Coverage limitations (for example a truncated enumeration) are a
    // different category from refused ignore entries; keep both visible.
    lines.push('', 'warnings:');
    for (const warning of report.warnings) lines.push(`  - ${warning}`);
  }
  if (report.ignoreWarnings.length > 0) {
    lines.push('', 'ignore warnings:');
    for (const warning of report.ignoreWarnings) lines.push(`  - ${warning}`);
  }
  if (report.ignoredItems.length > 0) {
    lines.push('', 'ignored findings (with reasons):');
    for (const item of report.ignoredItems) {
      lines.push(`  - ${item.file}:${item.line} — ${item.reason}`);
    }
  }
  if (report.items.length > 0) {
    lines.push('', 'findings:');
    for (const item of report.items) {
      lines.push(
        `  - [${item.severity}] ${item.file}:${item.line} ${item.tool}/${item.rule}: ${item.title}`,
      );
    }
  }

  return `${lines.join('\n')}\n`;
}

export type ScanProjectFn = (root: string) => Promise<ScanReport>;

export interface HeadlessIo {
  scan: ScanProjectFn;
  writeStdout: (text: string) => void;
  writeStderr: (text: string) => void;
}

export async function runHeadless(
  args: string[],
  io: Partial<HeadlessIo> = {},
): Promise<number> {
  const scan = io.scan ?? ((root: string) => scanProject(root));
  const writeStdout = io.writeStdout ?? ((text: string) => process.stdout.write(text));
  const writeStderr = io.writeStderr ?? ((text: string) => process.stderr.write(text));
  const parsed = parseHeadlessArgs(args);

  if (parsed.help) {
    writeStdout(`${HEADLESS_USAGE}\n`);
    return 0;
  }
  if (parsed.errors.length > 0) {
    writeStderr(`${JSON.stringify({ error: 'bad_flags', messages: parsed.errors }, null, 2)}\n`);
    return 1;
  }

  const { root, failOn, format } = parsed.options;

  try {
    const report = await scan(root);
    writeStdout(
      format === 'json'
        ? `${JSON.stringify(report, null, 2)}\n`
        : formatTextReport(report),
    );
    // A partial scan cannot prove the project clean, so it exits 2 even when
    // a gated finding is already visible (both codes fail CI). Coverage
    // warnings (e.g. a truncated enumeration) count as partial too.
    const complete =
      report.tools.every((tool) => tool.status === 'ok') &&
      report.warnings.length === 0;
    if (!complete) return 2;
    if (meetsFailOn(report, failOn)) return 1;
    return 0;
  } catch (error) {
    if (error instanceof ScanInputError) {
      writeStderr(
        `${JSON.stringify({ error: error.code, message: error.message }, null, 2)}\n`,
      );
      return 1;
    }
    writeStderr(`${JSON.stringify({ error: 'scan_failed', message: 'The scan failed unexpectedly.' }, null, 2)}\n`);
    return 1;
  }
}

const entryPoint = process.argv[1];
if (entryPoint && import.meta.url === pathToFileURL(entryPoint).href) {
  process.exitCode = await runHeadless(process.argv.slice(2));
}
