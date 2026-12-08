import { describe, expect, it } from 'vitest';
import type { ShieldTarget } from '@xrea/config-schema';
import { CliError } from './errors.js';
import { buildObfuscatorOptions, obfuscateModule } from './obfuscator.js';

function target(
  preset: ShieldTarget['preset'],
  overrides?: ShieldTarget['overrides'],
): ShieldTarget {
  return {
    name: 'licensing',
    files: ['src/features/licensing/**/*.ts'],
    preset,
    ...(overrides === undefined ? {} : { overrides }),
  };
}

const SOURCE = [
  "import { add } from './dep.js';",
  "const licenseKey = 'ABC-123';",
  'export function value(input) {',
  "  const message = 'license ' + licenseKey;",
  '  return add(input, 1) + message.length;',
  '}',
].join('\n');

describe('buildObfuscatorOptions', () => {
  it('applies the light preset and forced options', () => {
    const options = buildObfuscatorOptions(target('light'), 7);

    expect(options.target).toBe('browser');
    expect(options.compact).toBe(true);
    expect(options.sourceMap).toBe(false);
    expect(options.renameGlobals).toBe(false);
    expect(options.debugProtection).toBe(false);
    expect(options.disableConsoleOutput).toBe(false);
    expect(options.seed).toBe(7);
    expect(options.controlFlowFlattening).toBe(false);
    expect(options.deadCodeInjection).toBe(false);
    expect(options.splitStrings).toBe(false);
    expect(options.numbersToExpressions).toBe(false);
  });

  it('applies the balanced and aggressive presets', () => {
    const balanced = buildObfuscatorOptions(target('balanced'), 7);
    const aggressive = buildObfuscatorOptions(target('aggressive'), 7);

    expect(balanced.controlFlowFlattening).toBe(true);
    expect(balanced.controlFlowFlatteningThreshold).toBe(0.25);
    expect(balanced.deadCodeInjectionThreshold).toBe(0.1);
    expect(balanced.splitStrings).toBe(true);

    expect(aggressive.controlFlowFlatteningThreshold).toBe(0.75);
    expect(aggressive.deadCodeInjectionThreshold).toBe(0.4);
    expect(aggressive.stringArrayEncoding).toEqual(['base64', 'rc4']);
  });

  it('applies validated overrides over preset values', () => {
    const options = buildObfuscatorOptions(
      target('balanced', {
        stringArrayThreshold: 0.5,
        controlFlowFlattening: false,
        stringArrayEncoding: ['base64'],
        identifierNamesGenerator: 'mangled',
      }),
      99,
    );

    expect(options.stringArrayThreshold).toBe(0.5);
    expect(options.controlFlowFlattening).toBe(false);
    expect(options.stringArrayEncoding).toEqual(['base64']);
    expect(options.identifierNamesGenerator).toBe('mangled');
    expect(options.seed).toBe(99);
  });
});

describe('obfuscateModule', () => {
  it('transforms matched source while preserving ESM edges', () => {
    const output = obfuscateModule({
      code: SOURCE,
      moduleId: 'src/features/licensing/a.ts',
      target: target('balanced'),
      seed: 123,
    });

    expect(output).not.toBe(SOURCE);
    expect(output).toContain('import');
    expect(output).toContain('export');
    expect(output).toContain('./dep.js');
    expect(output).not.toContain('ABC-123');
    expect(output).not.toContain('function value(input)');
    expect(output).not.toContain('sourceMappingURL');
  });

  it('is deterministic for the same seed and module', () => {
    const first = obfuscateModule({
      code: SOURCE,
      moduleId: 'src/features/licensing/a.ts',
      target: target('balanced'),
      seed: 123,
    });
    const second = obfuscateModule({
      code: SOURCE,
      moduleId: 'src/features/licensing/a.ts',
      target: target('balanced'),
      seed: 123,
    });

    expect(first).toBe(second);
  });

  it('changes output when the seed changes', () => {
    const first = obfuscateModule({
      code: SOURCE,
      moduleId: 'src/features/licensing/a.ts',
      target: target('balanced'),
      seed: 123,
    });
    const second = obfuscateModule({
      code: SOURCE,
      moduleId: 'src/features/licensing/a.ts',
      target: target('balanced'),
      seed: 124,
    });

    expect(first).not.toBe(second);
  });

  it('wraps failures with the module and target but no source text', () => {
    const secretSource = 'const broken = ; // token=super-secret';

    try {
      obfuscateModule({
        code: secretSource,
        moduleId: 'src/features/licensing/broken.ts',
        target: target('light'),
        seed: 1,
      });
      throw new Error('Expected obfuscation to fail');
    } catch (error) {
      expect(error).toBeInstanceOf(CliError);
      const cliError = error as CliError;

      expect(cliError.code).toBe('OBFUSCATE');
      expect(cliError.message).toContain('src/features/licensing/broken.ts');
      expect(cliError.message).toContain('licensing');
      expect(cliError.message).not.toContain('super-secret');
      expect(cliError.message).not.toContain('const broken');
    }
  });
});
