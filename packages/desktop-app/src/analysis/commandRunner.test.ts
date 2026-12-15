import { describe, expect, it } from 'vitest';
import { runCommand } from './commandRunner.js';

const node = process.execPath;

describe('runCommand', () => {
  it('captures stdout and exit code from a real process', async () => {
    const result = await runCommand({
      command: node,
      args: ['-e', 'process.stdout.write("hello"); process.exit(3)'],
    });

    expect(result.exitCode).toBe(3);
    expect(result.stdout).toBe('hello');
    expect(result.timedOut).toBe(false);
    expect(result.spawnError).toBeNull();
  });

  it('reports a missing binary as a spawn error instead of throwing', async () => {
    const result = await runCommand({
      command: 'xrea-definitely-not-a-real-binary-xyz',
      args: ['--version'],
    });

    expect(result.spawnError).toBe('ENOENT');
    expect(result.exitCode).toBeNull();
  });

  it('preserves a multibyte character split across chunks', async () => {
    const result = await runCommand({
      command: node,
      args: [
        '-e',
        "process.stdout.write(Buffer.from([0xe2])); setTimeout(() => process.stdout.write(Buffer.from([0x82, 0xac])), 50);",
      ],
    });

    expect(result.stdout).toBe('€');
    expect(result.spawnError).toBeNull();
  });

  it('settles at the timeout even when a grandchild keeps stdio open', async () => {
    const script = [
      "const { spawn } = require('node:child_process');",
      `spawn(process.execPath, ['-e', 'setTimeout(() => {}, 1500)'], { stdio: 'inherit' });`,
      'setTimeout(() => {}, 1500);',
    ].join(' ');

    const result = await runCommand({
      command: node,
      args: ['--input-type=commonjs', '-e', script],
      timeoutMs: 200,
    });

    expect(result.timedOut).toBe(true);
  }, 10_000);

  it('kills a process that exceeds its timeout', async () => {
    const result = await runCommand({
      command: node,
      args: ['-e', 'setTimeout(() => {}, 10000)'],
      timeoutMs: 150,
    });

    expect(result.timedOut).toBe(true);
  });
});
