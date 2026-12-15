import { runCommand } from './commandRunner.js';
import type { CommandRunner } from './commandRunner.js';
import { resolveToolCommand } from './toolPath.js';
import type { LocalTool } from './toolPath.js';
import type { AnalysisTool } from './result.js';

export type ToolAvailabilityReason = 'ok' | 'not_found' | 'timeout' | 'error';

export interface ToolAvailability {
  tool: AnalysisTool;
  available: boolean;
  version: string | null;
  reason: ToolAvailabilityReason;
}

// Local-binary tools only; the OSV dependency check is an API call, not a binary.
export const TOOL_COMMANDS: Record<LocalTool, string> = {
  gitleaks: 'gitleaks',
  semgrep: 'semgrep',
};

const VERSION_PATTERN = /\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?/;
const VERSION_TIMEOUT_MS = 10_000;

export async function checkTool(
  runner: CommandRunner,
  tool: LocalTool,
): Promise<ToolAvailability> {
  const result = await runner({
    command: resolveToolCommand(tool),
    args: ['--version'],
    timeoutMs: VERSION_TIMEOUT_MS,
  });

  if (result.timedOut) {
    return { tool, available: false, version: null, reason: 'timeout' };
  }
  if (result.spawnError === 'ENOENT') {
    return { tool, available: false, version: null, reason: 'not_found' };
  }
  if (result.spawnError !== null) {
    return { tool, available: false, version: null, reason: 'error' };
  }

  const version = `${result.stdout}\n${result.stderr}`.match(VERSION_PATTERN)?.[0] ?? null;
  if (version === null) {
    return { tool, available: false, version: null, reason: 'error' };
  }

  return { tool, available: true, version, reason: 'ok' };
}

export async function checkAllTools(
  runner: CommandRunner = runCommand,
): Promise<ToolAvailability[]> {
  return Promise.all([
    checkTool(runner, 'gitleaks'),
    checkTool(runner, 'semgrep'),
  ]);
}
