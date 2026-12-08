import { pathToFileURL } from 'node:url';
import { ScanInputError, scanProject } from './scan.js';
import type { ScanReport } from './result.js';

/**
 * Headless scan entrypoint (Phase 4 will wrap the same `scanProject` behind
 * Tauri commands; this CLI exists so Phase 2 can be exercised end to end).
 *
 * Usage: bun run scan:headless -- <project-directory>
 * Exit codes: 0 = scan ran, all tools ok · 2 = scan ran partially
 * (a tool was unavailable/errored/timed out) · 1 = invalid input.
 */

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

  const root = args[0] ?? '.';

  try {
    const report = await scan(root);
    writeStdout(`${JSON.stringify(report, null, 2)}\n`);
    return report.tools.every((tool) => tool.status === 'ok') ? 0 : 2;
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
