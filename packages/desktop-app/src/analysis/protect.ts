import { createHash } from 'node:crypto';
import { parseShieldConfig } from '@xrea/config-schema';
import type { ShieldConfig, ShieldTarget } from '@xrea/config-schema';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import {
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  mergeProposedTargets,
  proposeTargets,
} from '../protect/configTargets.js';
import type { ProtectionPreset } from '../protect/configTargets.js';
import { coveredProjectFiles } from '../protect/coverage.js';

/**
 * Headless protection pipeline used by the bridge `protect` mode:
 * turn selected findings into `shield.config.ts` targets (reviewed via a
 * preview first), write the config (with a `.bak` of any previous file),
 * then run the shared `@xrea/cli` production build. The CLI owns all
 * obfuscation/shield behaviour; this module only steers its config.
 */

export class ProtectError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'ProtectError';
    this.code = code;
  }
}

export interface ConfigPreview {
  configFile: string;
  configExists: boolean;
  proposedText: string;
  addedTargets: ShieldTarget[];
  modifiedTargets: ShieldTarget[];
  warnings: string[];
  /**
   * Identifies both the reviewed candidate text and the source config it
   * was built from (`<sourceHash>:<candidateHash>`). The write flow must
   * present it back so a config changed since the preview was reviewed
   * is rejected instead of silently rewritten.
   */
  previewToken: string;
}

export interface ProtectBuildSummary {
  buildId: string;
  configHash: string;
  seedFingerprint: string;
  injection: string;
  runtimeAsset: string | null;
  matchedModules: number;
  targets: Array<{
    name: string;
    matchedModules: number;
    durationMs: number;
    overlaps: number;
    /** Exact project-relative files the build transformed, when reported. */
    modules?: string[];
  }>;
  /** Resolved Vite root: module IDs are relative to it, not to --cwd. */
  root?: string;
  warnings: string[];
  manifestPath: string;
  reportPath: string;
  outDir: string;
}

export interface ProtectOutcome {
  configFile: string;
  backupFile: string | null;
  addedTargetNames: string[];
  /**
   * Requested finding files covered by a target that matched at least one
   * module in the build. Files excluded from the config or unmatched by the
   * build are deliberately absent.
   */
  protectedFiles: string[];
  build: ProtectBuildSummary;
}

const CONFIG_CANDIDATES = [
  'shield.config.ts',
  'shield.config.js',
  'shield.config.mjs',
  'shield.config.json',
] as const;

function errorDetail(error: unknown): string {
  if (error instanceof Error) return error.message;
  return 'Unknown error';
}

function sha256Hex(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

/**
 * Resolves a config file name inside the project root and rejects any
 * path whose lexical or symlink-resolved location falls outside it, so
 * loading or writing can never be steered outside the project (e.g. by a
 * symlinked `shield.config.ts`).
 */
function resolveConfigPath(root: string, configFile: string): string {
  const resolvedRoot = resolve(root);
  const candidate = resolve(resolvedRoot, configFile);
  const rel = relative(resolvedRoot, candidate);
  if (rel.startsWith(`..${sep}`) || rel === '..' || isAbsolute(rel)) {
    throw new ProtectError(
      'path_outside_root',
      `Config file is outside the project root: ${configFile}`,
    );
  }
  // lstat (not existsSync) so a dangling symlink is detected instead of
  // being treated as absent — writing through it would create its target.
  try {
    lstatSync(candidate);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return candidate;
    throw error;
  }
  let realCandidate: string;
  try {
    realCandidate = realpathSync(candidate);
  } catch {
    throw new ProtectError(
      'config_dangling_symlink',
      `Config file is a dangling symbolic link: ${configFile}`,
    );
  }
  const realRoot = realpathSync(resolvedRoot);
  const realRel = relative(realRoot, realCandidate);
  if (
    realRel.startsWith(`..${sep}`) ||
    realRel === '..' ||
    isAbsolute(realRel)
  ) {
    throw new ProtectError(
      'path_outside_root',
      `Config file resolves outside the project root: ${configFile}`,
    );
  }
  return candidate;
}

function currentSourceHash(root: string, configFile: string): string {
  const path = resolveConfigPath(root, configFile);
  if (!existsSync(path)) return 'absent';
  return sha256Hex(readFileSync(path));
}

async function loadExistingConfig(
  root: string,
): Promise<{ fileName: string; config: ShieldConfig; sourceHash: string } | null> {
  for (const fileName of CONFIG_CANDIDATES) {
    const path = join(root, fileName);
    try {
      // lstat sees dangling symlinks that existsSync reports as absent;
      // those are rejected by resolveConfigPath below, never skipped.
      lstatSync(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw new ProtectError(
        'config_invalid',
        `Could not load ${fileName}: ${errorDetail(error)}`,
      );
    }
    // Validate before reading or importing anything at this path.
    const configPath = resolveConfigPath(root, fileName);

    try {
      const bytes = readFileSync(configPath);
      const sourceHash = sha256Hex(bytes);
      let raw: unknown;
      if (fileName.endsWith('.json')) {
        raw = JSON.parse(bytes.toString('utf8')) as unknown;
      } else {
        const loaded = (await import(pathToFileURL(configPath).href)) as Record<
          string,
          unknown
        >;
        raw = loaded['default'] ?? loaded;
      }
      return { fileName, config: parseShieldConfig(raw), sourceHash };
    } catch (error) {
      if (error instanceof ProtectError) throw error;
      throw new ProtectError(
        'config_invalid',
        `Could not load ${fileName}: ${errorDetail(error)}`,
      );
    }
  }
  return null;
}

function defaultConfig(targets: ShieldTarget[]) {
  return {
    schemaVersion: 1 as const,
    targets,
    runtime: {
      enabled: true,
      injection: 'external' as const,
      probes: {
        devtools: true,
        timing: true,
        integrity: true,
        automation: false,
        decoys: 4,
      },
      response: {
        mode: 'deferred' as const,
        delay: { minMs: 3000, maxMs: 45_000 },
        actions: [{ type: 'noop' as const, atScore: 0, probability: 1 }],
      },
    },
  };
}

function serializeConfig(config: ShieldConfig, configFile: string): string {
  // Match the target file's format: plain JSON for .json configs, a plain
  // default-exported object (deliberately without an import: the target
  // project may not have @xrea/config-schema installed, and the CLI loader
  // validates the shape either way) for .js/.mjs/.ts targets, which Bun
  // loads. Users can wrap the latter in defineConfig() themselves.
  if (configFile.endsWith('.json')) {
    return `${JSON.stringify(config, null, 2)}\n`;
  }
  return [
    '// Generated by xREA Desktop from selected findings. The previous file,',
    '// if any, is kept as a .bak backup.',
    `export default ${JSON.stringify(config, null, 2)};`,
    '',
  ].join('\n');
}

/**
 * Finding files arrive from the scan as project-relative paths, but the
 * protect request is bridge input: reject `..` traversals and any path
 * whose lexically resolved — or, when the file exists, symlink-resolved —
 * location falls outside the root, so a crafted request cannot steer
 * targets or writes outside the project.
 */
function assertFindingFilesInsideRoot(
  root: string,
  findingFiles: readonly string[],
): void {
  const resolvedRoot = resolve(root);
  let realRoot: string | null = null;
  for (const file of findingFiles) {
    const normalized = file.replace(/\\/g, '/');
    const segments = normalized.split('/');
    if (segments.includes('..')) {
      throw new ProtectError(
        'path_outside_root',
        `Finding file is outside the project root: ${file}`,
      );
    }
    const candidate = resolve(resolvedRoot, file);
    const rel = relative(resolvedRoot, candidate);
    if (rel.startsWith(`..${sep}`) || rel === '..' || isAbsolute(rel)) {
      throw new ProtectError(
        'path_outside_root',
        `Finding file is outside the project root: ${file}`,
      );
    }
    if (existsSync(candidate)) {
      realRoot ??= realpathSync(resolvedRoot);
      const realCandidate = realpathSync(candidate);
      const realRel = relative(realRoot, realCandidate);
      if (realRel.startsWith(`..${sep}`) || realRel === '..' || isAbsolute(realRel)) {
        throw new ProtectError(
          'path_outside_root',
          `Finding file resolves outside the project root: ${file}`,
        );
      }
    }
  }
}

export async function buildConfigPreview(
  root: string,
  findingFiles: readonly string[],
  preset: ProtectionPreset = 'balanced',
): Promise<ConfigPreview> {
  if (findingFiles.length === 0) {
    throw new ProtectError(
      'no_findings',
      'Select at least one finding to protect.',
    );
  }
  assertFindingFilesInsideRoot(root, findingFiles);

  const proposed = proposeTargets(
    findingFiles.map((file) => ({ file })),
    preset,
  );
  const existing = await loadExistingConfig(root);

  let candidate: ReturnType<typeof defaultConfig> | ShieldConfig;
  let addedTargets: ShieldTarget[];
  let modifiedTargets: ShieldTarget[];
  const warnings: string[] = [];

  if (existing === null) {
    candidate = defaultConfig(proposed);
    addedTargets = proposed;
    modifiedTargets = [];
  } else {
    const merged = mergeProposedTargets(existing.config.targets, proposed);
    candidate = { ...existing.config, targets: merged.targets };
    addedTargets = merged.added;
    modifiedTargets = merged.modified;
    warnings.push(
      'Existing config will be rewritten in generated form; the previous file is kept as a .bak backup.',
    );
    if (merged.added.length === 0 && merged.modified.length === 0) {
      warnings.push(
        'Selected files are already covered by existing targets. The build will still run with the current config.',
      );
    }
  }

  let parsed: ShieldConfig;
  try {
    parsed = parseShieldConfig(candidate);
  } catch (error) {
    throw new ProtectError(
      'config_invalid',
      `The resulting config is invalid: ${errorDetail(error)}`,
    );
  }

  const configFile = existing?.fileName ?? 'shield.config.ts';
  const proposedText = serializeConfig(parsed, configFile);
  const sourceHash = existing?.sourceHash ?? currentSourceHash(root, configFile);
  return {
    configFile,
    configExists: existing !== null,
    proposedText,
    addedTargets,
    modifiedTargets,
    warnings,
    previewToken: `${sourceHash}:${sha256Hex(proposedText)}`,
  };
}

const activeProtectRoots = new Set<string>();

function protectRootKey(root: string): string {
  const resolved = resolve(root);
  let physical = resolved;
  try {
    physical = realpathSync(resolved);
  } catch {
    // Root does not exist yet; the lexical resolution is the best key.
  }
  return process.platform === 'win32' ? physical.toLowerCase() : physical;
}

export async function runProtect(
  root: string,
  findingFiles: readonly string[],
  preset: ProtectionPreset = 'balanced',
  expectedPreviewToken?: string,
): Promise<ProtectOutcome> {
  // Per-project single-flight: two overlapping builds for the same root
  // would race on the config write, its backup, and the build output.
  const key = protectRootKey(root);
  if (activeProtectRoots.has(key)) {
    throw new ProtectError(
      'protect_in_progress',
      'A protection build is already running for this project.',
    );
  }
  activeProtectRoots.add(key);
  try {
    return await runProtectInternal(root, findingFiles, preset, expectedPreviewToken);
  } finally {
    activeProtectRoots.delete(key);
  }
}

async function runProtectInternal(
  root: string,
  findingFiles: readonly string[],
  preset: ProtectionPreset,
  expectedPreviewToken?: string,
): Promise<ProtectOutcome> {
  const preview = await buildConfigPreview(root, findingFiles, preset);

  if (expectedPreviewToken !== undefined && expectedPreviewToken !== preview.previewToken) {
    throw new ProtectError(
      'preview_stale',
      'The shield config changed since the preview was built. Build a new preview before protecting.',
    );
  }

  // Resolve the CLI entry before touching the project config: if no entry
  // exists the run fails without modifying the project's config.
  const cliEntry = resolveCliEntry(root);
  if (cliEntry === undefined) {
    throw new ProtectError(
      'cli_not_found',
      'xREA CLI entry not found. Run bun run build:bridge (bundles cli-bundle.js) or install @xrea/cli in the project.',
    );
  }

  const configPath = resolveConfigPath(root, preview.configFile);

  // Re-verify the source config still matches the previewed token right
  // before writing; it may have changed while the preview was built.
  const tokenSourceHash = preview.previewToken.split(':')[0];
  if (currentSourceHash(root, preview.configFile) !== tokenSourceHash) {
    throw new ProtectError(
      'preview_stale',
      'The shield config changed since the preview was built. Build a new preview before protecting.',
    );
  }

  let backupFile: string | null = null;
  if (preview.configExists) {
    // Every backup is created exclusively (COPYFILE_EXCL): an occupied
    // destination — including one created races-side or a dangling
    // symlink — is never written through or truncated.
    try {
      // First backup: keep the pre-rewrite config as `.bak`.
      copyFileSync(configPath, `${configPath}.bak`, constants.COPYFILE_EXCL);
      backupFile = `${preview.configFile}.bak`;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      // `.bak` already holds an earlier pre-rewrite config and must be
      // preserved; save the current file as the next versioned backup
      // and report that path.
      for (let version = 2; ; version += 1) {
        try {
          copyFileSync(
            configPath,
            `${configPath}.bak.${version}`,
            constants.COPYFILE_EXCL,
          );
          backupFile = `${preview.configFile}.bak.${version}`;
          break;
        } catch (copyError) {
          if ((copyError as NodeJS.ErrnoException).code !== 'EEXIST') throw copyError;
        }
      }
    }
  }
  try {
    if (preview.configExists) {
      writeFileSync(configPath, preview.proposedText);
    } else {
      // Exclusive creation: never write through a symlink or a file that
      // appeared after the preview instead of creating the reviewed one.
      writeFileSync(configPath, preview.proposedText, { flag: 'wx' });
    }
  } catch (error) {
    if (
      !preview.configExists &&
      (error as NodeJS.ErrnoException).code === 'EEXIST'
    ) {
      throw new ProtectError(
        'preview_stale',
        'The shield config changed since the preview was built. Build a new preview before protecting.',
      );
    }
    throw error;
  }

  const outcome = await runCliBuild(root, preview.configFile, cliEntry);

  // Exact per-file coverage from the build itself: a requested file counts
  // as protected only when the build transformed that specific module, not
  // because a sibling under the same target matched. An older CLI bundle that
  // does not report module IDs yields no claims rather than a guess.
  const coveredFiles = coveredProjectFiles({
    projectRoot: root,
    ...(outcome.root === undefined ? {} : { buildRoot: outcome.root }),
    modules: outcome.targets.flatMap((target) => target.modules ?? []),
  });
  const caseInsensitive = process.platform === 'win32';
  const protectedFiles = [...new Set(findingFiles)].filter((file) => {
    const normalized = file.replace(/\\/g, '/').replace(/^\.\//, '');
    if (coveredFiles.has(normalized)) return true;
    return (
      caseInsensitive &&
      [...coveredFiles].some(
        (entry) => entry.toLowerCase() === normalized.toLowerCase(),
      )
    );
  });

  return {
    configFile: preview.configFile,
    backupFile,
    addedTargetNames: preview.addedTargets.map((target) => target.name),
    protectedFiles,
    build: outcome,
  };
}

const CLI_BUILD_TIMEOUT_MS = 600_000;

function cliEntryCandidates(root: string): string[] {
  const candidates: string[] = [];

  for (const envName of ['XREA_CLI_BUNDLE', 'XREA_CLI_PATH'] as const) {
    const value = process.env[envName];
    if (value !== undefined && value.length > 0) {
      candidates.push(value);
    }
  }

  // A CLI installed in the target project wins: its own module resolution
  // finds the project's Vite. The shipped bundle is the fallback.
  candidates.push(join(root, 'node_modules', '@xrea', 'cli', 'dist', 'cli.js'));

  const exeDir = dirname(process.execPath);
  candidates.push(join(exeDir, 'cli-bundle.js'));
  candidates.push(join(exeDir, 'cli.js'));
  candidates.push(join(process.cwd(), 'src-tauri', 'binaries', 'cli-bundle.js'));
  candidates.push(join(process.cwd(), '..', '..', 'packages', 'cli', 'dist', 'cli.js'));
  return candidates;
}

interface CliBuildJson {
  ok?: boolean;
  error?: { code?: string; message?: string };
  buildId?: string;
  root?: string;
  configHash?: string;
  seedFingerprint?: string;
  injection?: string;
  runtimeAsset?: string | null;
  matchedModules?: number;
  targets?: ProtectBuildSummary['targets'];
  warnings?: string[];
  manifestPath?: string;
  reportPath?: string;
  outDir?: string;
}

/**
 * Runs the shared CLI build as a child process: `xrea build --json`.
 * The child is this same binary re-invoked as Bun (`BUN_BE_BUN=1`), which
 * works both under `bun run` (already Bun) and inside the compiled
 * sidecar, and lets Vite resolve from the target project. The CLI is
 * located via XREA_CLI_BUNDLE / XREA_CLI_PATH, next to the sidecar
 * (`cli-bundle.js`, built by `bun run build:bridge`), the project's own
 * `@xrea/cli` install, or the repo layout in development.
 */
function resolveCliEntry(root: string): string | undefined {
  return cliEntryCandidates(root).find((candidate) => existsSync(candidate));
}

/**
 * Kills a build child and every process it spawned, resolving when the
 * tree-kill command has finished. Killing only the direct child would
 * leave CLI/Vite workers writing outputs after the timeout is reported.
 */
function killProcessTree(child: ChildProcess): Promise<void> {
  const pid = child.pid;
  if (pid === undefined) {
    child.kill('SIGKILL');
    return Promise.resolve();
  }
  if (process.platform === 'win32') {
    return new Promise<void>((resolveKill) => {
      const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      });
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolveKill();
        }
      };
      killer.on('error', () => {
        child.kill('SIGKILL');
        done();
      });
      killer.on('close', done);
    });
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
  return Promise.resolve();
}

async function runCliBuild(
  root: string,
  configFile: string,
  entry: string,
): Promise<ProtectBuildSummary> {

  const { code, stdout, stderr } = await new Promise<{
    code: number | null;
    stdout: string;
    stderr: string;
  }>((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ['run', entry, 'build', '--cwd', root, '--config', configFile, '--json'],
      {
        cwd: root,
        env: {
          ...process.env,
          BUN_BE_BUN: '1',
          NODE_PATH: join(root, 'node_modules'),
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        // Own process group on POSIX so the timeout can kill the tree.
        detached: process.platform !== 'win32',
      },
    );
    let out = '';
    let err = '';
    let timedOut = false;
    let graceTimer: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(() => {
      timedOut = true;
      // Stop every writer in the build tree, then reject from the close
      // handler below; the grace timer is only a last resort so this
      // cannot hang if the tree kill itself stalls.
      void killProcessTree(child);
      graceTimer = setTimeout(() => {
        reject(
          new ProtectError(
            'build_failed',
            'Protection build timed out after 10 minutes.',
          ),
        );
      }, 30_000);
      graceTimer.unref?.();
    }, CLI_BUILD_TIMEOUT_MS);
    child.stdout?.on('data', (chunk: Buffer) => {
      if (out.length < 4_000_000) out += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      if (err.length < 1_000_000) err += chunk.toString('utf8');
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      if (graceTimer !== undefined) clearTimeout(graceTimer);
      reject(
        new ProtectError(
          'build_failed',
          `Could not start the xREA CLI build: ${errorDetail(error)}`,
        ),
      );
    });
    child.on('close', (exitCode) => {
      clearTimeout(timer);
      if (graceTimer !== undefined) clearTimeout(graceTimer);
      if (timedOut) {
        // The whole tree was killed above and has now exited, so no
        // build writer can still be running when callers release locks.
        reject(
          new ProtectError(
            'build_failed',
            'Protection build timed out after 10 minutes.',
          ),
        );
        return;
      }
      resolve({ code: exitCode, stdout: out, stderr: err });
    });
  });

  let parsed: CliBuildJson | null = null;
  try {
    parsed = JSON.parse(stdout) as CliBuildJson;
  } catch {
    parsed = null;
  }

  if (parsed?.ok === false) {
    throw new ProtectError(
      'build_failed',
      parsed.error?.message ?? 'Protection build failed.',
    );
  }
  if (code !== 0 || parsed?.ok !== true || parsed.buildId === undefined) {
    const detail = stderr.trim().split('\n').at(-1) ?? '';
    throw new ProtectError(
      'build_failed',
      detail.length > 0
        ? `Protection build failed: ${detail.slice(0, 300)}`
        : 'Protection build failed.',
    );
  }

  return {
    buildId: parsed.buildId,
    root: parsed.root ?? '',
    configHash: parsed.configHash ?? '',
    seedFingerprint: parsed.seedFingerprint ?? '',
    injection: parsed.injection ?? 'external',
    runtimeAsset: parsed.runtimeAsset ?? null,
    matchedModules: parsed.matchedModules ?? 0,
    targets: parsed.targets ?? [],
    warnings: parsed.warnings ?? [],
    manifestPath: parsed.manifestPath ?? '',
    reportPath: parsed.reportPath ?? '',
    outDir: parsed.outDir ?? '',
  };
}
