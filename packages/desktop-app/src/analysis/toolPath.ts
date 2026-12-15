import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
/** Local-binary analyzer tools. The OSV dependency check is an API call, not a binary. */
export type LocalTool = 'gitleaks' | 'semgrep';

/**
 * Locates an external analyzer binary. Resolution order:
 *   1. XREA_GITLEAKS_PATH / XREA_SEMGREP_PATH (direct file override)
 *   2. XREA_TOOLS_DIR/<tool> (explicit tools directory)
 *   3. <binary>/tools/<tool> and <binary>/resources/tools/<tool>
 *      (bundled with the desktop app)
 *   4. <cwd>/src-tauri/binaries/tools/<tool>, or <cwd>/binaries/tools/<tool>
 *      when the sidecar's working directory is already src-tauri
 *   5. Bare name — normal PATH lookup.
 * Semgrep is not bundled (its native core is ~250 MB); gitleaks is.
 */

export interface ToolPathDeps {
  env: Record<string, string | undefined>;
  execPath: string;
  cwd: string;
  platform: string;
  fileExists: (path: string) => boolean;
}

function defaultDeps(): ToolPathDeps {
  return {
    env: process.env,
    execPath: process.execPath,
    cwd: process.cwd(),
    platform: process.platform,
    fileExists: (path) => existsSync(path),
  };
}

export function resolveToolCommand(
  tool: LocalTool,
  overrides: Partial<ToolPathDeps> = {},
): string {
  const deps: ToolPathDeps = { ...defaultDeps(), ...overrides };
  const fileName = deps.platform === 'win32' ? `${tool}.exe` : tool;

  const directEnv = tool === 'gitleaks' ? 'XREA_GITLEAKS_PATH' : 'XREA_SEMGREP_PATH';
  const direct = deps.env[directEnv];
  if (direct !== undefined && direct.length > 0) {
    // Scans spawn tools with the project as cwd while availability checks
    // use this process's cwd, so a relative override must become absolute
    // here or the two would resolve to different files.
    const directPath = resolve(deps.cwd, direct);
    if (deps.fileExists(directPath)) {
      return directPath;
    }
  }

  const candidates: string[] = [];
  const toolsDir = deps.env.XREA_TOOLS_DIR;
  if (toolsDir !== undefined && toolsDir.length > 0) {
    candidates.push(join(toolsDir, fileName));
  }

  const exeDir = dirname(deps.execPath);
  candidates.push(join(exeDir, 'tools', fileName));
  candidates.push(join(exeDir, 'resources', 'tools', fileName));
  // NSIS bundle layout: resources keep their src-tauri relative path.
  candidates.push(join(exeDir, 'binaries', 'tools', fileName));
  candidates.push(
    join(deps.cwd, 'src-tauri', 'binaries', 'tools', fileName),
  );
  candidates.push(join(deps.cwd, 'binaries', 'tools', fileName));

  for (const candidate of candidates) {
    if (deps.fileExists(candidate)) {
      return candidate;
    }
  }
  return tool;
}
