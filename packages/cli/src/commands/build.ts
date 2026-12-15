import { z } from 'zod';
import { build, type BuildOutcome } from '../build.js';
import { CliError } from '../errors.js';

const MAX_UINT32 = 4_294_967_295;

const buildCommandSchema = z
  .object({
    cwd: z.string().trim().min(1).max(1024).optional(),
    config: z.string().trim().min(1).max(512).optional(),
    mode: z.string().trim().min(1).max(64).optional(),
    outDir: z.string().trim().min(1).max(512).optional(),
    seed: z.string().trim().min(1).max(16).optional(),
    json: z.boolean().optional(),
  })
  .strict();

export interface BuildCommandInput {
  readonly cwd?: string;
  readonly config?: string;
  readonly mode?: string;
  readonly outDir?: string;
  readonly seed?: string;
  readonly json?: boolean;
}

function parseSeed(seed: string): 'random' | number {
  if (seed === 'random') {
    return 'random';
  }

  if (!/^\d+$/.test(seed)) {
    throw new CliError('FLAGS', 'Invalid --seed value.', [
      'Use a non-negative 32-bit integer or "random".',
    ]);
  }

  const value = Number(seed);

  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_UINT32) {
    throw new CliError('FLAGS', 'Invalid --seed value.', [
      'Use a non-negative 32-bit integer or "random".',
    ]);
  }

  return value;
}

export async function runBuildCommand(input: BuildCommandInput = {}): Promise<BuildOutcome> {
  const parsed = buildCommandSchema.safeParse(input);

  if (!parsed.success) {
    throw new CliError(
      'FLAGS',
      'Invalid xrea build options.',
      parsed.error.issues.map((issue) => `${issue.path.join('.') || 'options'}: ${issue.message}`),
    );
  }

  return build({
    ...(parsed.data.cwd === undefined ? {} : { cwd: parsed.data.cwd }),
    ...(parsed.data.config === undefined ? {} : { configFile: parsed.data.config }),
    ...(parsed.data.mode === undefined ? {} : { mode: parsed.data.mode }),
    ...(parsed.data.outDir === undefined ? {} : { outDir: parsed.data.outDir }),
    ...(parsed.data.seed === undefined ? {} : { seed: parseSeed(parsed.data.seed) }),
    silent: parsed.data.json === true,
  });
}

export function formatBuildResult(result: BuildOutcome, json: boolean): string {
  if (json) {
    return JSON.stringify({ ok: true, ...result }, null, 2);
  }

  const lines = [
    `xREA build ${result.buildId}`,
    `seed: ${result.seed} (${result.seedFingerprint})`,
    `matched: ${result.matchedModules} module(s)`,
    `unmatched: ${result.unmatchedModules} module(s)`,
    `runtime: ${result.runtimeAsset === null ? result.injection : result.runtimeAsset}`,
    '',
    'targets:',
  ];

  for (const target of result.targets) {
    lines.push(`  - ${target.name}: ${target.matchedModules} module(s), ${target.durationMs}ms`);
  }

  if (result.warnings.length > 0) {
    lines.push('', 'warnings:');
    for (const warning of result.warnings) {
      lines.push(`  - ${warning}`);
    }
  }

  lines.push('', `manifest: ${result.manifestPath}`, `report: ${result.reportPath}`);

  return lines.join('\n');
}
