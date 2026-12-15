import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseShieldConfig, ShieldConfigError, type ShieldConfig } from '@xrea/config-schema';
import { CliError } from '../errors.js';
import { isWithinRoot, toPosixPath } from '../paths.js';

export const DEFAULT_CONFIG_FILE = 'shield.config.ts';

export interface LoadShieldConfigInput {
  readonly cwd: string;
  readonly configFile?: string;
  readonly mode?: string;
}

export interface LoadedShieldConfig {
  readonly config: ShieldConfig;
  readonly configPath: string;
}

type ViteModule = typeof import('vite');

async function importVite(): Promise<ViteModule> {
  try {
    return await import('vite');
  } catch {
    throw new CliError(
      'VITE',
      'Vite is required to load shield.config.ts.',
      ['Install Vite in the project that uses xREA.'],
    );
  }
}

function displayPath(root: string, filePath: string): string {
  return isWithinRoot(root, filePath)
    ? toPosixPath(path.relative(root, filePath))
    : path.basename(filePath);
}

export async function loadShieldConfig(input: LoadShieldConfigInput): Promise<LoadedShieldConfig> {
  const root = path.resolve(input.cwd);
  const configPath = path.resolve(root, input.configFile ?? DEFAULT_CONFIG_FILE);

  if (!existsSync(configPath) || !statSync(configPath).isFile()) {
    throw new CliError(
      'CONFIG',
      `xREA configuration not found: ${displayPath(root, configPath)}`,
      ['Create shield.config.ts or pass --config <file>.'],
    );
  }

  const vite = await importVite();

  let loaded: Awaited<ReturnType<ViteModule['loadConfigFromFile']>>;

  try {
    loaded = await vite.loadConfigFromFile(
      {
        command: 'build',
        mode: input.mode ?? 'production',
        isSsrBuild: false,
        isPreview: false,
      },
      configPath,
      root,
      'silent',
      undefined,
      'bundle',
    );
  } catch (error) {
    if (error instanceof ShieldConfigError || error instanceof CliError) {
      throw error;
    }

    throw new CliError(
      'CONFIG',
      `Failed to load xREA configuration: ${displayPath(root, configPath)}`,
      ['Fix the syntax error or unresolved import in the configuration file.'],
    );
  }

  if (loaded === null) {
    throw new CliError(
      'CONFIG',
      `xREA configuration not found: ${displayPath(root, configPath)}`,
      ['Create shield.config.ts or pass --config <file>.'],
    );
  }

  return {
    config: parseShieldConfig(loaded.config),
    configPath: path.resolve(loaded.path),
  };
}
