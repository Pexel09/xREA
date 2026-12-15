import path from 'node:path';
import { z } from 'zod';
import type { ShieldConfig, ShieldTarget } from '@xrea/config-schema';
import { renderRuntime } from '@xrea/runtime-shield';
import { loadShieldConfig } from './config/load.js';
import { buildIdFrom, hashConfig } from './config/hash.js';
import { CliError, type CliErrorCode } from './errors.js';
import {
  buildExternalScriptTag,
  buildInlineScriptTag,
  injectIntoHtml,
  resolveRuntimeAssetUrl,
  resolveRuntimeAssetUrlForHtml,
} from './inject.js';
import { createTargetMatchers, matchModule, type TargetMatcher } from './matcher.js';
import {
  sha256Hex,
  writeBuildArtifacts,
  type BuildManifest,
  type BuildReport,
  type ManifestAsset,
} from './manifest.js';
import { normalizeModuleId } from './paths.js';
import { obfuscateModule } from './obfuscator.js';
import { compileRuntimePolicy } from './runtime-policy.js';
import { isSupportedSource } from './source.js';
import { deriveModuleSeed, resolveMasterSeed, seedFingerprint } from './seed.js';
import { TOOL_VERSION } from './version.js';
import type { Plugin, ResolvedConfig } from 'vite';

const MAX_UINT32 = 4_294_967_295;
const MAX_MATCHED_WARNING = 100;

const pluginOptionsSchema = z
  .object({
    configFile: z.string().min(1).max(512).optional(),
    seed: z
      .union([z.literal('random'), z.number().int().min(0).max(MAX_UINT32)])
      .optional(),
  })
  .strict();

export interface XreaPluginOptions {
  readonly configFile?: string;
  readonly seed?: 'random' | number;
}

export interface XreaTargetResult {
  readonly name: string;
  readonly matchedModules: number;
  readonly durationMs: number;
  readonly overlaps: number;
  /** Project-relative module IDs this target actually transformed. */
  readonly modules: readonly string[];
}

export interface XreaBuildResult {
  readonly buildId: string;
  /** Resolved Vite root; module IDs are relative to it, not to --cwd. */
  readonly root: string;
  readonly configPath: string;
  readonly configHash: string;
  readonly seed: number;
  readonly seedFingerprint: string;
  readonly injection: 'external' | 'inline';
  readonly runtimeAsset: string | null;
  readonly targets: readonly XreaTargetResult[];
  readonly matchedModules: number;
  readonly unmatchedModules: number;
  readonly overlapWarnings: number;
  readonly warnings: readonly string[];
  readonly manifestPath: string;
  readonly reportPath: string;
  readonly outDir: string;
}

export interface XreaVitePlugin extends Plugin {
  readonly xrea: {
    getResult(): XreaBuildResult | null;
    getError(): CliError | null;
  };
}

interface TargetRun {
  readonly target: ShieldTarget;
  readonly index: number;
  readonly moduleIds: Set<string>;
  readonly overlapModules: Set<string>;
  durationMs: number;
}

interface RuntimeState {
  resolved: ResolvedConfig;
  config: ShieldConfig;
  configPath: string;
  configHash: string;
  seed: number;
  seedFingerprint: string;
  buildId: string;
  matchers: readonly TargetMatcher[];
  runs: TargetRun[];
  seenModules: Set<string>;
  warnings: string[];
  seenWarningKeys: Set<string>;
  totalTransformMs: number;
  runtimeAsset: string | null;
  protectedAssets: ManifestAsset[];
  integrity: { u: string; h: string }[];
  result: XreaBuildResult | null;
  fatalError: CliError | null;
}

function parsePluginOptions(options: XreaPluginOptions): XreaPluginOptions {
  const parsed = pluginOptionsSchema.safeParse(options);

  if (!parsed.success) {
    throw new CliError(
      'CONFIG',
      'Invalid xREA plugin options.',
      parsed.error.issues.map((issue) => `${issue.path.join('.') || 'options'}: ${issue.message}`),
    );
  }

  return parsed.data;
}

function toText(source: string | Uint8Array): string {
  return typeof source === 'string' ? source : new TextDecoder().decode(source);
}

function supportedSource(moduleId: string): boolean {
  return isSupportedSource(moduleId);
}

function addWarning(state: RuntimeState, key: string, message: string): void {
  if (state.seenWarningKeys.has(key)) {
    return;
  }

  state.seenWarningKeys.add(key);
  state.warnings.push(message);
}

/**
 * Records the CLI-safe error before throwing because Rollup wraps hook errors in
 * a generic PLUGIN_ERROR after they leave the plugin.
 */
function fail(
  state: RuntimeState,
  code: CliErrorCode,
  message: string,
  details: readonly string[] = [],
): never {
  // Keep a pristine copy: Rollup mutates the thrown error's code to
  // PLUGIN_ERROR, but the CLI still needs the specific failure category.
  state.fatalError = new CliError(code, message, details);
  throw new CliError(code, message, details);
}

function guardCall<T>(state: RuntimeState, run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (error instanceof CliError) {
      fail(state, error.code, error.message, error.details);
    }

    throw error;
  }
}

async function guardCallAsync<T>(state: RuntimeState, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof CliError) {
      fail(state, error.code, error.message, error.details);
    }

    throw error;
  }
}

function assertBuildEnvironment(resolved: ResolvedConfig): void {
  if (resolved.isWorker || resolved.build.ssr) {
    throw new CliError(
      'BUILD',
      'xREA does not support SSR or worker builds in v0.',
      ['Run the client build without build.ssr and without a worker config.'],
    );
  }

  const outputOptions = Array.isArray(resolved.build.rollupOptions.output)
    ? resolved.build.rollupOptions.output
    : [resolved.build.rollupOptions.output];

  const outputSourcemap = outputOptions.some(
    (output) => output !== undefined && Boolean(output.sourcemap),
  );

  if (resolved.build.sourcemap || outputSourcemap) {
    throw new CliError(
      'BUILD',
      'Source maps cannot be enabled when xREA protects modules.',
      ['Set build.sourcemap to false for the protected build.'],
    );
  }
}

/**
 * Vite plugin that applies allowlist-only obfuscation during a build and injects
 * the runtime shield into generated HTML entries.
 */
export function xreaPlugin(options: XreaPluginOptions = {}): XreaVitePlugin {
  const parsedOptions = parsePluginOptions(options);
  let state: RuntimeState | null = null;

  return {
    name: 'xrea',
    apply: 'build',
    enforce: 'post',
    async configResolved(resolved) {
      assertBuildEnvironment(resolved);

      const loaded = await loadShieldConfig({
        cwd: resolved.root,
        ...(parsedOptions.configFile === undefined
          ? {}
          : { configFile: parsedOptions.configFile }),
        mode: resolved.mode,
      });

      const configHash = hashConfig(loaded.config);
      const seed = resolveMasterSeed(parsedOptions.seed ?? loaded.config.build?.seed ?? 'random');

      state = {
        resolved,
        config: loaded.config,
        configPath: loaded.configPath,
        configHash,
        seed,
        seedFingerprint: seedFingerprint(seed),
        buildId: buildIdFrom(configHash, seed, TOOL_VERSION),
        matchers: createTargetMatchers(loaded.config),
        runs: loaded.config.targets.map((target, index) => ({
          target,
          index,
          moduleIds: new Set<string>(),
          overlapModules: new Set<string>(),
          durationMs: 0,
        })),
        seenModules: new Set<string>(),
        warnings: [],
        seenWarningKeys: new Set<string>(),
        totalTransformMs: 0,
        runtimeAsset: null,
        protectedAssets: [],
        integrity: [],
        result: null,
        fatalError: null,
      };
    },
    transform(code, id) {
      if (state === null) {
        throw new CliError('BUILD', 'xREA plugin was used before Vite resolved the config.');
      }

      const moduleId = normalizeModuleId(id, state.resolved.root);

      if (moduleId === null) {
        return null;
      }

      state.seenModules.add(moduleId);

      const outcome = matchModule(moduleId, state.matchers);

      if (outcome.match === null) {
        return null;
      }

      if (!supportedSource(moduleId)) {
        fail(
          state,
          'OBFUSCATE',
          `Unsupported module type for xREA target "${outcome.match.target.name}": ${moduleId}`,
          ['Only JavaScript and TypeScript modules are supported in v0.'],
        );
      }

      const run = state.runs[outcome.match.targetIndex];

      if (run === undefined) {
        fail(state, 'BUILD', 'xREA target state is inconsistent.');
      }

      run.moduleIds.add(moduleId);

      for (const overlap of outcome.overlaps) {
        run.overlapModules.add(overlap);
        addWarning(
          state,
          `overlap:${moduleId}`,
          `Module ${moduleId} matches multiple targets; target "${outcome.match.target.name}" wins.`,
        );
      }

      const started = performance.now();
      const seed = deriveModuleSeed(state.seed, outcome.match.target.name, moduleId);

      try {
        const output = obfuscateModule({
          code,
          moduleId,
          target: outcome.match.target,
          seed,
        });

        return { code: output, map: null };
      } finally {
        const elapsed = Math.max(0, performance.now() - started);
        run.durationMs += elapsed;
        state.totalTransformMs += elapsed;
      }
    },
    generateBundle: {
      order: 'post',
      handler(_outputOptions, bundle) {
      if (state === null) {
        throw new CliError('BUILD', 'xREA plugin was used before Vite resolved the config.');
      }

      // Cached modules may not pass through transform again on rebuilds, so
      // drop recorded IDs that are absent from the current module graph.
      const currentModuleIds = new Set<string>();

      for (const item of Object.values(bundle)) {
        if (item.type !== 'chunk') {
          continue;
        }

        for (const id of Object.keys(item.modules)) {
          const normalized = normalizeModuleId(id, state.resolved.root);

          if (normalized !== null) {
            currentModuleIds.add(normalized);
          }
        }
      }

      for (const run of state.runs) {
        for (const moduleId of [...run.moduleIds]) {
          if (!currentModuleIds.has(moduleId)) {
            run.moduleIds.delete(moduleId);
          }
        }
      }

      const matchedIds = new Set<string>();

      for (const run of state.runs) {
        for (const moduleId of run.moduleIds) {
          matchedIds.add(moduleId);
        }
      }

      const zeroMatch = state.runs.filter((run) => run.moduleIds.size === 0);

      if (zeroMatch.length > 0) {
        const names = zeroMatch.map((run) => run.target.name);

        if (state.config.build?.failOnUnmatchedTarget ?? true) {
          fail(
            state,
            'MATCH',
            'One or more xREA targets matched no project modules.',
            names.map((name) => `target "${name}" matched zero modules`),
          );
        }

        for (const name of names) {
          addWarning(
            state,
            `zero:${name}`,
            `Target "${name}" matched zero modules; continuing because failOnUnmatchedTarget is false.`,
          );
        }
      }

      if (matchedIds.size > MAX_MATCHED_WARNING) {
        addWarning(
          state,
          'broad',
          `xREA matched ${matchedIds.size} modules; obfuscation may make this build slow.`,
        );
      }

      const root = state.resolved.root;
      const protectedAssets: ManifestAsset[] = [];
      const integrity: { u: string; h: string }[] = [];

      state.protectedAssets = protectedAssets;
      state.integrity = integrity;

      for (const item of Object.values(bundle)) {
        if (item.type !== 'chunk') {
          continue;
        }

        const isProtected = Object.keys(item.modules).some((id) => {
          const normalized = normalizeModuleId(id, root);

          return normalized !== null && matchedIds.has(normalized);
        });

        if (!isProtected) {
          continue;
        }

        protectedAssets.push({
          fileName: item.fileName,
          sha256: sha256Hex(item.code),
        });

        if (state.config.runtime.enabled) {
          integrity.push({
            u: resolveRuntimeAssetUrl(state.resolved.base, item.fileName),
            h: sha256Hex(item.code),
          });
        }
      }

      if (!state.config.runtime.enabled) {
        return;
      }

      const htmlAssets = Object.values(bundle).filter(
        (item) => item.type === 'asset' && item.fileName.toLowerCase().endsWith('.html'),
      );

      if (htmlAssets.length === 0) {
        fail(
          state,
          'INJECT',
          'xREA runtime is enabled but the build produced no HTML entry.',
          ['Disable runtime.enabled for library builds or add an HTML entry.'],
        );
      }

      const policy = compileRuntimePolicy({
        config: state.config,
        buildId: state.buildId,
        integrity,
      });
      const runtimeSource = renderRuntime({ policy });

      let snippet: string;
      let runtimeFileName: string | null = null;

      if (state.config.runtime.injection === 'inline') {
        snippet = guardCall(state, () => buildInlineScriptTag(runtimeSource));
        state.runtimeAsset = null;
      } else {
        const fileName = `xr-${sha256Hex(runtimeSource).slice(0, 16)}.js`;

        this.emitFile({ type: 'asset', fileName, source: runtimeSource });
        state.runtimeAsset = fileName;
        runtimeFileName = fileName;
        protectedAssets.push({ fileName, sha256: sha256Hex(runtimeSource) });
        snippet = buildExternalScriptTag(
          resolveRuntimeAssetUrl(state.resolved.base, fileName),
        );
      }

      for (const asset of htmlAssets) {
        if (asset.type !== 'asset') {
          continue;
        }

        const htmlSnippet =
          runtimeFileName === null
            ? snippet
            : buildExternalScriptTag(
                resolveRuntimeAssetUrlForHtml(
                  state.resolved.base,
                  runtimeFileName,
                  asset.fileName,
                ),
              );

        asset.source = guardCall(state, () =>
          injectIntoHtml(toText(asset.source), htmlSnippet),
        );
      }
      },
    },
    async writeBundle() {
      if (state === null) {
        throw new CliError('BUILD', 'xREA plugin was used before Vite resolved the config.');
      }

      const matchedIds = new Set<string>();

      for (const run of state.runs) {
        for (const moduleId of run.moduleIds) {
          matchedIds.add(moduleId);
        }
      }

      const unmatchedModules = [...state.seenModules].filter((id) => !matchedIds.has(id)).length;
      const overlapWarnings = state.runs.reduce(
        (total, run) => total + run.overlapModules.size,
        0,
      );
      const targets = state.runs.map((run) => ({
        name: run.target.name,
        matchedModules: run.moduleIds.size,
        durationMs: Math.round(run.durationMs),
        overlaps: run.overlapModules.size,
        // Exact per-file coverage: callers (the desktop Protect flow) must
        // not infer that every file under a target was transformed.
        modules: [...run.moduleIds].sort(),
      }));

      const manifest: BuildManifest = {
        schemaVersion: 1,
        buildId: state.buildId,
        toolVersion: TOOL_VERSION,
        configHash: state.configHash,
        seed: state.seed,
        seedFingerprint: state.seedFingerprint,
        injection: state.config.runtime.injection,
        runtimeAsset: state.runtimeAsset,
        targets: state.runs.map((run) => ({
          name: run.target.name,
          preset: run.target.preset,
          matchedModules: run.moduleIds.size,
        })),
        assets: state.protectedAssets,
        integrity: state.integrity,
        createdAt: new Date().toISOString(),
      };

      const report: BuildReport = {
        schemaVersion: 1,
        buildId: state.buildId,
        status: 'success',
        totals: {
          matchedModules: matchedIds.size,
          unmatchedModules,
          overlapWarnings,
          durationMs: Math.round(state.totalTransformMs),
        },
        targets,
        warnings: state.warnings,
      };

      const currentState = state;
      const written = await guardCallAsync(currentState, () =>
        writeBuildArtifacts({
          root: currentState.resolved.root,
          buildId: currentState.buildId,
          manifest,
          report,
        }),
      );

      state.result = {
        buildId: state.buildId,
        root: state.resolved.root,
        configPath: state.configPath,
        configHash: state.configHash,
        seed: state.seed,
        seedFingerprint: state.seedFingerprint,
        injection: state.config.runtime.injection,
        runtimeAsset: state.runtimeAsset,
        targets,
        matchedModules: matchedIds.size,
        unmatchedModules,
        overlapWarnings,
        warnings: [...state.warnings],
        manifestPath: written.manifestPath,
        reportPath: written.reportPath,
        outDir: path.resolve(state.resolved.root, state.resolved.build.outDir),
      };

      for (const warning of state.warnings) {
        this.warn(warning);
      }
    },
    buildEnd(error) {
      if (state !== null && error instanceof CliError) {
        state.fatalError = error;
      }
    },
    xrea: {
      getResult: () => state?.result ?? null,
      getError: () => state?.fatalError ?? null,
    },
  };
}
