#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineCommand, runCommand, showUsage, type CommandDef } from 'citty';
import { ShieldConfigError } from '@xrea/config-schema';
import { CliError, formatCliError, toCliError, type CliErrorCode } from './errors.js';
import { TOOL_VERSION } from './version.js';

const cwdArg = {
  type: 'string',
  description: 'Project root (defaults to the current directory).',
  valueHint: 'dir',
} as const;

const configArg = {
  type: 'string',
  description: 'Path to shield.config.ts relative to the project root.',
  valueHint: 'file',
} as const;

const jsonArg = {
  type: 'boolean',
  description: 'Emit machine-readable JSON.',
} as const;

const initCommand = defineCommand({
  meta: {
    name: 'init',
    description: 'Create a commented shield.config.ts template.',
  },
  args: { cwd: cwdArg },
  async run({ args }) {
    const { formatInitResult, runInit } = await import('./commands/init.js');
    const result = await runInit(args.cwd === undefined ? {} : { cwd: args.cwd });

    process.stdout.write(`${formatInitResult(result)}\n`);
  },
});

const doctorCommand = defineCommand({
  meta: {
    name: 'doctor',
    description: 'Validate configuration and inspect the allowlist without building.',
  },
  args: {
    cwd: cwdArg,
    config: configArg,
    json: jsonArg,
  },
  async run({ args }) {
    const { formatDoctorResult, runDoctor } = await import('./commands/doctor.js');
    const result = await runDoctor({
      ...(args.cwd === undefined ? {} : { cwd: args.cwd }),
      ...(args.config === undefined ? {} : { configFile: args.config }),
    });

    process.stdout.write(`${formatDoctorResult(result, args.json === true)}\n`);

    if (!result.ok) {
      process.exitCode = 1;
    }
  },
});

const buildCommand = defineCommand({
  meta: {
    name: 'build',
    description: 'Run a protected Vite production build.',
  },
  args: {
    cwd: cwdArg,
    config: configArg,
    mode: {
      type: 'string',
      description: 'Vite mode (defaults to production).',
      valueHint: 'mode',
    },
    outDir: {
      type: 'string',
      description: 'Override the Vite output directory.',
      valueHint: 'dir',
    },
    seed: {
      type: 'string',
      description: 'Numeric 32-bit seed or "random".',
      valueHint: 'seed',
    },
    json: jsonArg,
  },
  async run({ args }) {
    const { formatBuildResult, runBuildCommand } = await import('./commands/build.js');
    const result = await runBuildCommand({
      ...(args.cwd === undefined ? {} : { cwd: args.cwd }),
      ...(args.config === undefined ? {} : { config: args.config }),
      ...(args.mode === undefined ? {} : { mode: args.mode }),
      ...(args.outDir === undefined ? {} : { outDir: args.outDir }),
      ...(args.seed === undefined ? {} : { seed: args.seed }),
      json: args.json === true,
    });

    process.stdout.write(`${formatBuildResult(result, args.json === true)}\n`);
  },
});

const SUBCOMMANDS = {
  init: initCommand,
  doctor: doctorCommand,
  build: buildCommand,
} as const;

const main = defineCommand({
  meta: {
    name: 'xrea',
    version: TOOL_VERSION,
    description: 'Selective build-time obfuscation and runtime shielding.',
  },
  subCommands: SUBCOMMANDS,
});

function requestedSubcommand(argv: readonly string[]): keyof typeof SUBCOMMANDS | null {
  const name = argv.find((argument) => !argument.startsWith('-'));

  return name !== undefined && name in SUBCOMMANDS ? (name as keyof typeof SUBCOMMANDS) : null;
}

function fallbackCode(argv: readonly string[]): CliErrorCode {
  const name = requestedSubcommand(argv);

  if (name === 'build') {
    return 'BUILD';
  }

  if (name === 'doctor') {
    return 'DOCTOR';
  }

  if (name === 'init') {
    return 'INIT';
  }

  return 'FLAGS';
}

function normalizeCliError(error: unknown, argv: readonly string[]): CliError {
  if (error instanceof CliError) {
    return error;
  }

  if (error instanceof ShieldConfigError) {
    return toCliError(error, 'CONFIG', 'Invalid xREA configuration.');
  }

  if (error instanceof Error && error.name === 'CLIError') {
    return new CliError('FLAGS', error.message);
  }

  return toCliError(error, fallbackCode(argv), 'Unexpected xREA error.');
}

/**
 * Testable CLI entry. Returns the process exit code instead of terminating so
 * command-level failures cannot print a stack trace or bypass redaction.
 */
export async function runCli(argv: readonly string[]): Promise<number> {
  process.exitCode = 0;

  if (argv.length === 0) {
    await showUsage(main);

    return 0;
  }

  if (argv.includes('--help') || argv.includes('-h')) {
    const name = requestedSubcommand(argv);

    if (name === null) {
      await showUsage(main);
    } else {
      await showUsage(SUBCOMMANDS[name] as CommandDef, main as CommandDef);
    }

    return 0;
  }

  if (argv.length === 1 && argv[0] === '--version') {
    process.stdout.write(`${TOOL_VERSION}\n`);

    return 0;
  }

  try {
    await runCommand(main, { rawArgs: [...argv] });

    return process.exitCode === 1 ? 1 : 0;
  } catch (error) {
    const cliError = normalizeCliError(error, argv);
    const output =
      argv.includes('--json')
        ? JSON.stringify(
            {
              ok: false,
              error: {
                code: cliError.code,
                message: cliError.message,
                details: cliError.details,
              },
            },
            null,
            2,
          )
        : formatCliError(cliError);

    process.stderr.write(`${output}\n`);

    return cliError.exitCode;
  }
}

const entry = process.argv[1];

function isExecutableEntry(entryPath: string, modulePath: string): boolean {
  try {
    return realpathSync(entryPath) === realpathSync(modulePath);
  } catch {
    return path.resolve(entryPath) === path.resolve(modulePath);
  }
}

if (entry !== undefined && isExecutableEntry(entry, fileURLToPath(import.meta.url))) {
  process.exitCode = await runCli(process.argv.slice(2));
}
