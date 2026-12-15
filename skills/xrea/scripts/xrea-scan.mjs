#!/usr/bin/env bun
/**
 * Thin launcher for the xREA scanner used by the xrea skill.
 *
 * This script adds no analysis of its own. It forwards every argument to the
 * same scanner the desktop GUI and bridge use, resolving it in this order:
 *
 *   1. XREA_SCAN_BIN (a .ts/.js scanner, or a native executable)
 *   2. this checkout: packages/desktop-app/src/analysis/headless.ts
 *
 * There is deliberately no `xrea scan` fallback: @xrea/cli has no scan
 * command, so pretending one exists would diverge from the headless
 * scanner's flags and exit codes.
 *
 * Exit codes are the scanner's: 0 clean, 1 invalid input or a finding at or
 * above --fail-on, 2 partial scan (a tool was unavailable).
 */
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');
const passthrough = process.argv.slice(2);

function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.error) {
    console.error(`xrea-scan: could not run ${command}: ${result.error.message}`);
    process.exit(1);
  }
  process.exit(result.status ?? 1);
}

function isScript(path) {
  return path.endsWith('.ts') || path.endsWith('.js') || path.endsWith('.mjs');
}

const explicit = process.env.XREA_SCAN_BIN;
if (explicit !== undefined && explicit.length > 0) {
  // Resolve against the working directory for both the check and the run:
  // `./scanner` must mean the same file in both places.
  const explicitPath = resolve(explicit);
  if (!existsSync(explicitPath)) {
    console.error(`xrea-scan: XREA_SCAN_BIN does not exist: ${explicitPath}`);
    process.exit(1);
  }
  run(
    isScript(explicitPath) ? process.execPath : explicitPath,
    isScript(explicitPath) ? [explicitPath, ...passthrough] : passthrough,
  );
}

const headless = join(repoRoot, 'packages', 'desktop-app', 'src', 'analysis', 'headless.ts');
if (existsSync(headless)) {
  run(process.execPath, [headless, ...passthrough]);
}

console.error(
  'xrea-scan: no xREA scanner found.\n' +
    '- Run from an xREA checkout that has run `bun install && bun run build`, or\n' +
    '- point XREA_SCAN_BIN at a scanner script or executable.',
);
process.exit(1);
