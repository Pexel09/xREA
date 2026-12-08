import { describe, expect, it } from 'vitest';
import { parseShieldConfig, ShieldConfigError } from '@xrea/config-schema';
import { CliError, formatCliError, toCliError } from './errors.js';

describe('CliError', () => {
  it('carries a code, details, and exit code', () => {
    const error = new CliError('BUILD', 'Build failed.', ['target licensing'], 2);

    expect(error.name).toBe('CliError');
    expect(error.code).toBe('BUILD');
    expect(error.details).toEqual(['target licensing']);
    expect(error.exitCode).toBe(2);
  });
});

describe('formatCliError', () => {
  it('formats a CliError and its details', () => {
    const error = new CliError('MATCH', 'No modules matched.', ['licensing']);

    expect(formatCliError(error)).toBe('No modules matched.\n  - licensing');
  });

  it('formats config issues without echoing config values', () => {
    const secret = 'super-secret-token';
    const redirectUrl = new URL('https://example.com');
    redirectUrl.username = 'user';
    redirectUrl.password = secret;
    let captured: unknown;

    try {
      parseShieldConfig({
        schemaVersion: 1,
        targets: [{ name: 'licensing', files: ['src/features/licensing/**/*.ts'] }],
        runtime: {
          enabled: true,
          response: {
            mode: 'deferred',
            delay: { minMs: 3000, maxMs: 45_000 },
            actions: [{ type: 'redirect', atScore: 50, url: redirectUrl.toString() }],
          },
        },
      });
    } catch (error) {
      captured = error;
    }

    expect(captured).toBeInstanceOf(ShieldConfigError);
    const formatted = formatCliError(captured);

    expect(formatted).toContain('Invalid xREA configuration.');
    expect(formatted).toContain('runtime.response.actions[0].url');
    expect(formatted).not.toContain(secret);
    expect(formatted).not.toContain('stack');
  });

  it('does not leak the message of an unknown error', () => {
    const formatted = formatCliError(new Error('token=super-secret'));

    expect(formatted).not.toContain('super-secret');
    expect(formatted).toBe('Unexpected xREA error.');
  });
});

describe('toCliError', () => {
  it('returns an existing CliError unchanged', () => {
    const error = new CliError('CONFIG', 'Invalid configuration.');

    expect(toCliError(error, 'BUILD', 'Fallback')).toBe(error);
  });

  it('converts a ShieldConfigError into a redacted CLI error', () => {
    let captured: unknown;

    try {
      parseShieldConfig({ schemaVersion: 2 });
    } catch (error) {
      captured = error;
    }

    const converted = toCliError(captured, 'CONFIG', 'Invalid configuration.');

    expect(converted).toBeInstanceOf(CliError);
    expect(converted.code).toBe('CONFIG');
    expect(converted.details.length).toBeGreaterThan(0);
  });

  it('wraps unknown errors with the supplied safe message', () => {
    const converted = toCliError(new Error('secret=value'), 'BUILD', 'Build failed.');

    expect(converted.message).toBe('Build failed.');
    expect(formatCliError(converted)).not.toContain('secret=value');
  });
});
