import { spawn } from 'node:child_process';

export interface CommandRunRequest {
  command: string;
  args: string[];
  cwd?: string;
  timeoutMs?: number;
  maxOutputChars?: number;
}

export interface CommandRunResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** Error code (e.g. `ENOENT`), or null when the process spawned. */
  spawnError: string | null;
  truncated: boolean;
  durationMs: number;
}

export type CommandRunner = (request: CommandRunRequest) => Promise<CommandRunResult>;

const DEFAULT_TIMEOUT_MS = 120_000;
const DEFAULT_MAX_OUTPUT_CHARS = 16_000_000;

/**
 * Runs an external tool without a shell (arguments can never be interpreted
 * as commands), with a hard timeout and capped captured output.
 */
export const runCommand: CommandRunner = (request) =>
  new Promise<CommandRunResult>((resolve) => {
    const startedAt = Date.now();
    const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const maxOutputChars = request.maxOutputChars ?? DEFAULT_MAX_OUTPUT_CHARS;

    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let truncated = false;
    let settled = false;

    const finish = (partial: Partial<CommandRunResult>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        exitCode: null,
        stdout,
        stderr,
        timedOut,
        spawnError: null,
        truncated,
        durationMs: Date.now() - startedAt,
        ...partial,
      });
    };

    const child = spawn(request.command, request.args, {
      cwd: request.cwd,
      shell: false,
      windowsHide: true,
      // POSIX: give the child its own process group so a timeout can kill
      // the whole tree, not just the direct child (whose grandchildren
      // could otherwise keep stdio open and the promise pending).
      detached: process.platform !== 'win32',
    });

    const killTree = () => {
      const pid = child.pid;
      if (pid === undefined) {
        child.kill('SIGKILL');
        return;
      }
      if (process.platform === 'win32') {
        const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
          windowsHide: true,
          stdio: 'ignore',
        });
        killer.on('error', () => {
          child.kill('SIGKILL');
        });
      } else {
        try {
          process.kill(-pid, 'SIGKILL');
        } catch {
          child.kill('SIGKILL');
        }
      }
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killTree();
      // Settle immediately: a grandchild keeping stdio open must not be
      // able to keep this promise pending past the timeout.
      finish({ exitCode: null, timedOut: true });
    }, timeoutMs);
    timer.unref();

    // setEncoding makes Node decode through a StringDecoder, so a
    // multibyte character split across chunks is preserved instead of
    // becoming replacement characters in each chunk.
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      if (stdout.length < maxOutputChars) {
        stdout += chunk;
      } else {
        truncated = true;
      }
    });
    child.stderr?.on('data', (chunk: string) => {
      if (stderr.length < maxOutputChars) {
        stderr += chunk;
      } else {
        truncated = true;
      }
    });

    child.on('error', (error: NodeJS.ErrnoException) => {
      finish({ spawnError: error.code ?? 'spawn_error' });
    });

    child.on('close', (code) => {
      finish({ exitCode: code });
    });
  });
