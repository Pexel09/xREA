import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveToolCommand } from './toolPath.js';

// The resolver uses the host's node:path implementation, so fixtures are
// built with that same implementation instead of hard-coded Windows paths
// (which would not match dirname/join on a POSIX host, and vice versa).
const execPath = join('app', 'xrea-bridge.exe');
const cwd = join('repo', 'packages', 'desktop-app');
const exeDir = dirname(execPath);
const fileName = 'gitleaks.exe';

const deps = {
  platform: 'win32',
  execPath,
  cwd,
  env: {} as Record<string, string | undefined>,
};

describe('resolveToolCommand', () => {
  it('prefers an explicit env override', () => {
    const override = resolve(cwd, 'tools', 'gitleaks.exe');
    const resolved = resolveToolCommand('gitleaks', {
      ...deps,
      env: { XREA_GITLEAKS_PATH: override },
      fileExists: () => true,
    });

    expect(resolved).toBe(override);
  });

  it('resolves a relative env override against the working directory', () => {
    const relative = join('tools', 'gitleaks.exe');
    const expected = resolve(cwd, relative);
    const resolved = resolveToolCommand('gitleaks', {
      ...deps,
      env: { XREA_GITLEAKS_PATH: relative },
      fileExists: (path) => path === expected,
    });

    expect(resolved).toBe(expected);
  });

  it('finds a bundled tool next to the sidecar', () => {
    const bundled = join(exeDir, 'tools', fileName);
    const resolved = resolveToolCommand('gitleaks', {
      ...deps,
      fileExists: (path) => path === bundled,
    });

    expect(resolved).toBe(bundled);
  });

  it('finds bundled tools under the bundle resources directory', () => {
    const bundled = join(exeDir, 'resources', 'tools', fileName);
    const resolved = resolveToolCommand('gitleaks', {
      ...deps,
      fileExists: (path) => path === bundled,
    });

    expect(resolved).toBe(bundled);
  });

  it('finds tools under the src-tauri development layout', () => {
    const bundled = join(cwd, 'src-tauri', 'binaries', 'tools', fileName);
    const resolved = resolveToolCommand('gitleaks', {
      ...deps,
      fileExists: (path) => path === bundled,
    });

    expect(resolved).toBe(bundled);
  });

  it('finds tools when the working directory is already src-tauri', () => {
    const srcTauri = join(cwd, 'src-tauri');
    const bundled = join(srcTauri, 'binaries', 'tools', fileName);
    const resolved = resolveToolCommand('gitleaks', {
      ...deps,
      cwd: srcTauri,
      fileExists: (path) => path === bundled,
    });

    expect(resolved).toBe(bundled);
  });

  it('falls back to PATH lookup by bare name', () => {
    const resolved = resolveToolCommand('semgrep', {
      ...deps,
      fileExists: () => false,
    });

    expect(resolved).toBe('semgrep');
  });
});
