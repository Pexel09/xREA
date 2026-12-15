import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { CliError } from '../errors.js';

const initInputSchema = z
  .object({
    cwd: z.string().trim().min(1).max(1024).optional(),
  })
  .strict();

export interface InitInput {
  readonly cwd?: string;
}

export interface InitResult {
  readonly path: string;
  readonly relativePath: string;
}

const TEMPLATE = `import { defineConfig } from '@xrea/config-schema';

/**
 * xREA configuration. Only the files listed under targets are protected.
 * Replace the placeholder subtree with modules you own.
 */
export default defineConfig({
  schemaVersion: 1,
  targets: [
    {
      name: 'protected',
      files: ['src/features/protected/**/*.ts'],
      preset: 'balanced',
    },
  ],
  runtime: {
    enabled: true,
    injection: 'external',
    response: {
      mode: 'deferred',
      delay: { minMs: 3000, maxMs: 45_000 },
      actions: [{ type: 'noop', atScore: 0 }],
    },
  },
});
`;

export async function runInit(input: InitInput = {}): Promise<InitResult> {
  const parsed = initInputSchema.safeParse(input);

  if (!parsed.success) {
    throw new CliError(
      'FLAGS',
      'Invalid xrea init options.',
      parsed.error.issues.map((issue) => `${issue.path.join('.') || 'options'}: ${issue.message}`),
    );
  }

  const root = path.resolve(parsed.data.cwd ?? process.cwd());
  const filePath = path.join(root, 'shield.config.ts');

  try {
    await writeFile(filePath, TEMPLATE, { encoding: 'utf8', flag: 'wx' });
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'EEXIST'
    ) {
      throw new CliError(
        'INIT',
        'shield.config.ts already exists; refusing to overwrite it.',
        ['Edit the existing configuration or remove it before running xrea init again.'],
      );
    }

    throw new CliError(
      'INIT',
      'Failed to write shield.config.ts.',
      ['Check that the project directory is writable.'],
    );
  }

  return {
    path: filePath,
    relativePath: 'shield.config.ts',
  };
}

export function formatInitResult(result: InitResult): string {
  return [
    `Created ${result.relativePath}.`,
    '',
    'Next steps:',
    '  1. Replace the placeholder target with files you own.',
    '  2. Run xrea doctor to check the allowlist.',
    '  3. Run xrea build to produce a protected build.',
  ].join('\n');
}
