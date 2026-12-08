import path from 'node:path';
import { z } from 'zod';
import { CliError, toCliError } from './errors.js';
import { xreaPlugin, type XreaBuildResult } from './plugin.js';

const MAX_UINT32 = 4_294_967_295;

const buildInputSchema = z
  .object({
    cwd: z.string().trim().min(1).max(1024).optional(),
    configFile: z.string().trim().min(1).max(512).optional(),
    mode: z.string().trim().min(1).max(64).optional(),
    outDir: z.string().trim().min(1).max(512).optional(),
    seed: z
      .union([z.literal('random'), z.number().int().min(0).max(MAX_UINT32)])
      .optional(),
    silent: z.boolean().optional(),
  })
  .strict();

export interface BuildInput {
  readonly cwd?: string;
  readonly configFile?: string;
  readonly mode?: string;
  readonly outDir?: string;
  readonly seed?: 'random' | number;
  readonly silent?: boolean;
}

export type BuildOutcome = XreaBuildResult;

type ViteModule = typeof import('vite');

async function importVite(): Promise<ViteModule> {
  try {
    return await import('vite');
  } catch {
    throw new CliError(
      'VITE',
      'Vite is required to run xrea build.',
      ['Install Vite in the project that uses xREA.'],
    );
  }
}

/**
 * Runs a production Vite build with the xREA plugin attached. Input is parsed
 * here because this is a public trust boundary shared by the CLI and API users.
 */
export async function build(input: BuildInput = {}): Promise<BuildOutcome> {
  const parsed = buildInputSchema.safeParse(input);

  if (!parsed.success) {
    throw new CliError(
      'FLAGS',
      'Invalid xrea build options.',
      parsed.error.issues.map((issue) => `${issue.path.join('.') || 'options'}: ${issue.message}`),
    );
  }

  const root = path.resolve(parsed.data.cwd ?? process.cwd());
  const plugin = xreaPlugin({
    ...(parsed.data.configFile === undefined ? {} : { configFile: parsed.data.configFile }),
    ...(parsed.data.seed === undefined ? {} : { seed: parsed.data.seed }),
  });
  const vite = await importVite();

  try {
    await vite.build({
      root,
      mode: parsed.data.mode ?? 'production',
      logLevel: parsed.data.silent === true ? 'silent' : 'warn',
      clearScreen: false,
      plugins: [plugin],
      build: {
        watch: null,
        ...(parsed.data.outDir === undefined ? {} : { outDir: parsed.data.outDir }),
      },
    });
  } catch (error) {
    const pluginError = plugin.xrea.getError();

    if (pluginError !== null) {
      throw pluginError;
    }

    if (error instanceof CliError) {
      throw error;
    }

    throw toCliError(error, 'BUILD', 'Vite build failed.');
  }

  const result = plugin.xrea.getResult();

  if (result === null) {
    throw new CliError('BUILD', 'Vite build finished without xREA metadata.');
  }

  return result;
}
