import { describe, expect, it } from 'vitest';
import type { CommandRunner, CommandRunResult } from './commandRunner.js';
import { checkTool } from './toolAvailability.js';

function result(partial: Partial<CommandRunResult>): CommandRunResult {
  return {
    exitCode: 0,
    stdout: '',
    stderr: '',
    timedOut: false,
    spawnError: null,
    truncated: false,
    durationMs: 1,
    ...partial,
  };
}

describe('checkTool', () => {
  it('parses the version of an available tool', async () => {
    const runner: CommandRunner = async () =>
      result({ stdout: 'gitleaks version 8.28.0\n' });

    const availability = await checkTool(runner, 'gitleaks');

    expect(availability).toEqual({
      tool: 'gitleaks',
      available: true,
      version: '8.28.0',
      reason: 'ok',
    });
  });

  it('reports ENOENT as not available', async () => {
    const runner: CommandRunner = async () =>
      result({ exitCode: null, spawnError: 'ENOENT' });

    const availability = await checkTool(runner, 'semgrep');

    expect(availability.available).toBe(false);
    expect(availability.reason).toBe('not_found');
    expect(availability.version).toBeNull();
  });

  it('reports timeouts distinctly from missing tools', async () => {
    const runner: CommandRunner = async () =>
      result({ exitCode: null, timedOut: true });

    const availability = await checkTool(runner, 'gitleaks');

    expect(availability.available).toBe(false);
    expect(availability.reason).toBe('timeout');
  });
});
