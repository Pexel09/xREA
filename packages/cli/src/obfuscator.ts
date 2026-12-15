import JavaScriptObfuscator from 'javascript-obfuscator';
import type { ObfuscatorOptions } from 'javascript-obfuscator';
import type { ShieldTarget } from '@xrea/config-schema';
import { CliError } from './errors.js';

const PRESETS = {
  light: {
    stringArray: true,
    stringArrayThreshold: 0.35,
    stringArrayEncoding: ['none'],
    stringArrayRotate: true,
    stringArrayShuffle: true,
    controlFlowFlattening: false,
    controlFlowFlatteningThreshold: 0,
    deadCodeInjection: false,
    deadCodeInjectionThreshold: 0,
    splitStrings: false,
    splitStringsChunkLength: 10,
    numbersToExpressions: false,
    identifierNamesGenerator: 'hexadecimal',
    simplify: true,
  },
  balanced: {
    stringArray: true,
    stringArrayThreshold: 0.75,
    stringArrayEncoding: ['base64'],
    stringArrayRotate: true,
    stringArrayShuffle: true,
    controlFlowFlattening: true,
    controlFlowFlatteningThreshold: 0.25,
    deadCodeInjection: true,
    deadCodeInjectionThreshold: 0.1,
    splitStrings: true,
    splitStringsChunkLength: 8,
    numbersToExpressions: true,
    identifierNamesGenerator: 'hexadecimal',
    simplify: true,
  },
  aggressive: {
    stringArray: true,
    stringArrayThreshold: 0.9,
    stringArrayEncoding: ['base64', 'rc4'],
    stringArrayRotate: true,
    stringArrayShuffle: true,
    controlFlowFlattening: true,
    controlFlowFlatteningThreshold: 0.75,
    deadCodeInjection: true,
    deadCodeInjectionThreshold: 0.4,
    splitStrings: true,
    splitStringsChunkLength: 6,
    numbersToExpressions: true,
    identifierNamesGenerator: 'hexadecimal',
    simplify: true,
  },
} satisfies Record<ShieldTarget['preset'], ObfuscatorOptions>;

const FORCED_OPTIONS: ObfuscatorOptions = {
  target: 'browser',
  compact: true,
  sourceMap: false,
  renameGlobals: false,
  debugProtection: false,
  disableConsoleOutput: false,
};

export function buildObfuscatorOptions(
  target: ShieldTarget,
  seed: number,
): ObfuscatorOptions {
  return {
    ...PRESETS[target.preset],
    ...target.overrides,
    seed,
    ...FORCED_OPTIONS,
  };
}

export interface ObfuscateModuleInput {
  readonly code: string;
  readonly moduleId: string;
  readonly target: ShieldTarget;
  readonly seed: number;
}

export function obfuscateModule(input: ObfuscateModuleInput): string {
  try {
    return JavaScriptObfuscator.obfuscate(
      input.code,
      buildObfuscatorOptions(input.target, input.seed),
    ).getObfuscatedCode();
  } catch {
    throw new CliError(
      'OBFUSCATE',
      `Failed to obfuscate ${input.moduleId} for target "${input.target.name}".`,
      ['The module must be valid JavaScript after the bundler transform.'],
    );
  }
}
