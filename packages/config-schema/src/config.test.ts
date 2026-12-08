import { describe, expect, it } from 'vitest';
import {
  ShieldConfigError,
  defineConfig,
  parseShieldConfig,
  shieldConfigSchema,
  type ShieldConfigInput,
} from './index.js';

type TestConfig = {
  $schema?: string;
  schemaVersion: number;
  targets: Array<Record<string, unknown>>;
  runtime: Record<string, unknown>;
  verification?: Record<string, unknown>;
  build?: Record<string, unknown>;
};

function baseConfig(): TestConfig {
  return {
    schemaVersion: 1,
    targets: [
      {
        name: 'licensing',
        files: ['src/features/licensing/**/*.ts'],
      },
    ],
    runtime: {
      enabled: true,
      injection: 'external',
      probes: {
        devtools: true,
        timing: true,
        integrity: true,
        automation: false,
        decoys: 3,
      },
      response: {
        mode: 'deferred',
        delay: { minMs: 3000, maxMs: 45000 },
        cooldownMs: 21_600_000,
        actions: [{ type: 'noop', atScore: 0, probability: 1 }],
      },
    },
  };
}

function withTargets(targets: Array<Record<string, unknown>>): TestConfig {
  return { ...baseConfig(), targets };
}

function withRuntime(runtime: Record<string, unknown>): TestConfig {
  return { ...baseConfig(), runtime };
}

function withResponse(response: Record<string, unknown>): TestConfig {
  const config = baseConfig();
  config.runtime = {
    ...config.runtime,
    response,
  };
  return config;
}

function expectError(config: unknown): ShieldConfigError {
  try {
    parseShieldConfig(config);
  } catch (error) {
    expect(error).toBeInstanceOf(ShieldConfigError);
    return error as ShieldConfigError;
  }

  throw new Error('Expected configuration to be rejected');
}

function credentialUrl(username: string, password: string): string {
  const url = new URL('https://example.com');
  url.username = username;
  url.password = password;
  return url.toString();
}

describe('valid configuration', () => {
  it('parses the minimal shape and applies defaults', () => {
    const config = baseConfig();
    config.runtime = {
      enabled: true,
      response: {
        mode: 'deferred',
        delay: { minMs: 3000, maxMs: 45000 },
        actions: [{ type: 'noop', atScore: 0 }],
      },
    };

    const parsed = parseShieldConfig(config);

    expect(parsed.targets[0]).toMatchObject({ preset: 'balanced' });
    expect(parsed.runtime.injection).toBe('external');
    expect(parsed.runtime.probes).toEqual({
      devtools: true,
      timing: true,
      integrity: true,
      automation: false,
      decoys: 3,
    });
    expect(parsed.runtime.response.cooldownMs).toBe(21_600_000);
    expect(parsed.runtime.response.actions[0]).toMatchObject({
      type: 'noop',
      probability: 1,
    });
    expect(parsed.build).toBeUndefined();
  });

  it('accepts an explicit schema hint and a complete build block', () => {
    const config = {
      ...baseConfig(),
      $schema: 'https://xrea.dev/schema/v1.json',
      build: { seed: 'random', failOnUnmatchedTarget: false },
    };

    const parsed = parseShieldConfig(config);

    expect(parsed.$schema).toBe('https://xrea.dev/schema/v1.json');
    expect(parsed.build).toEqual({
      seed: 'random',
      failOnUnmatchedTarget: false,
    });
  });

  it('accepts repository-relative allowlists with at least two literal segments', () => {
    const config = withTargets([
      {
        name: 'licensing',
        files: [
          'src/features/licensing/**/*.ts',
          'src/features/licensing/crypto.ts',
        ],
        preset: 'aggressive',
      },
    ]);

    expect(() => parseShieldConfig(config)).not.toThrow();
  });

  it('accepts verification over localhost HTTP for local development', () => {
    const config = {
      ...baseConfig(),
      verification: {
        enabled: true,
        endpoint: 'http://localhost:8787',
        report: { enabled: true },
      },
    };

    const parsed = parseShieldConfig(config);

    expect(parsed.verification?.endpoint).toBe('http://localhost:8787');
    expect(parsed.verification?.report).toEqual({
      enabled: true,
      minScore: 30,
      sampleRate: 1,
      batchSize: 20,
      intervalMs: 30_000,
    });
  });

  it('accepts an HTTPS verification endpoint and licence token metadata', () => {
    const config = {
      ...baseConfig(),
      verification: {
        enabled: true,
        endpoint: 'https://verify.example.com',
        license: {
          enabled: true,
          tokenSource: 'meta',
          tokenName: 'xrea-license',
          domainLock: true,
        },
      },
    };

    expect(() => parseShieldConfig(config)).not.toThrow();
  });

  it('exposes the raw schema for consumers that need safeParse', () => {
    const result = shieldConfigSchema.safeParse(baseConfig());

    expect(result.success).toBe(true);
  });

  it('defineConfig returns the same parsed contract', () => {
    const parsed = defineConfig({
      schemaVersion: 1,
      targets: [
        {
          name: 'licensing',
          files: ['src/features/licensing/**/*.ts'],
        },
      ],
      runtime: {
        enabled: true,
        response: {
          mode: 'deferred',
          delay: { minMs: 3000, maxMs: 45_000 },
          actions: [{ type: 'noop', atScore: 0 }],
        },
      },
    });

    expect(parsed.targets[0]).toMatchObject({ name: 'licensing' });
    expect(parsed.runtime.response.mode).toBe('deferred');
  });
});

describe('top-level contract', () => {
  it('rejects non-object input', () => {
    expectError(null);
    expectError('config');
    expectError([]);
  });

  it('requires schema version 1', () => {
    expectError({ ...baseConfig(), schemaVersion: undefined });
    expectError({ ...baseConfig(), schemaVersion: 2 });
  });

  it('rejects unknown top-level and nested keys', () => {
    expectError({ ...baseConfig(), secret: 'value' });
    expectError({
      ...baseConfig(),
      targets: [
        { name: 'licensing', files: ['src/features/licensing/**/*.ts'], extra: true },
      ],
    });
    expectError(withResponse({ mode: 'deferred', delay: { minMs: 3000, maxMs: 4000 }, actions: [], typo: true }));
  });

  it('requires at least one target and at least one file per target', () => {
    expectError(withTargets([]));
    expectError(withTargets([{ name: 'licensing', files: [] }]));
  });

  it('rejects invalid and duplicate target names', () => {
    expectError(withTargets([{ name: 'Licensing', files: ['src/features/licensing/**/*.ts'] }]));
    expectError(withTargets([{ name: 'licensing_', files: ['src/features/licensing/**/*.ts'] }]));
    expectError(
      withTargets([
        { name: 'licensing', files: ['src/features/licensing/**/*.ts'] },
        { name: 'licensing', files: ['src/features/billing/**/*.ts'] },
      ]),
    );
  });

  it('rejects duplicate and overlapping exact allowlist entries', () => {
    expectError(
      withTargets([
        { name: 'licensing', files: ['src/features/licensing/**/*.ts'] },
        { name: 'billing', files: ['src/features/licensing/**/*.ts'] },
      ]),
    );
  });
});

describe('allowlist path safety', () => {
  const unsafePatterns = [
    '**/*',
    '**',
    '*',
    'src/**',
    'src/*.ts',
    '/src/features/licensing/**/*.ts',
    'src/features/../licensing/**/*.ts',
    'src\\features\\licensing\\**\\*.ts',
    '!src/features/licensing/**/*.ts',
    'src/features/licensing/../../secrets.ts',
    'src/node_modules/pkg/**/*.ts',
    'src/.git/config',
    'src/.xrea/manifest.json',
    'src/features/licensing/\0bad.ts',
  ];

  it.each(unsafePatterns)('rejects %s', (pattern) => {
    expectError(withTargets([{ name: 'bad-target', files: [pattern] }]));
  });

  it('allows a specific feature subtree', () => {
    expect(() =>
      parseShieldConfig(
        withTargets([{ name: 'licensing', files: ['src/features/licensing/**/*.ts'] }]),
      ),
    ).not.toThrow();
  });
});

describe('obfuscation overrides', () => {
  it('accepts the constrained override set', () => {
    expect(() =>
      parseShieldConfig(
        withTargets([
          {
            name: 'licensing',
            files: ['src/features/licensing/**/*.ts'],
            overrides: {
              stringArray: true,
              stringArrayThreshold: 0.5,
              stringArrayEncoding: ['base64'],
              controlFlowFlattening: true,
              controlFlowFlatteningThreshold: 0.2,
              deadCodeInjection: false,
              identifierNamesGenerator: 'hexadecimal',
              numbersToExpressions: true,
              splitStrings: true,
            },
          },
        ]),
      ),
    ).not.toThrow();
  });

  it('rejects unknown or out-of-range overrides', () => {
    expectError(
      withTargets([
        {
          name: 'licensing',
          files: ['src/features/licensing/**/*.ts'],
          overrides: { debugProtection: true },
        },
      ]),
    );
    expectError(
      withTargets([
        {
          name: 'licensing',
          files: ['src/features/licensing/**/*.ts'],
          overrides: { stringArrayThreshold: 1.5 },
        },
      ]),
    );
    expectError(
      withTargets([
        {
          name: 'licensing',
          files: ['src/features/licensing/**/*.ts'],
          overrides: { stringArrayEncoding: ['base64', 'base64'] },
        },
      ]),
    );
  });
});

describe('response policy', () => {
  it('requires deferred mode and a valid delay window', () => {
    expectError(
      withResponse({
        mode: 'immediate',
        delay: { minMs: 3000, maxMs: 4000 },
        actions: [{ type: 'noop', atScore: 0 }],
      }),
    );
    expectError(
      withResponse({
        mode: 'deferred',
        delay: { minMs: 499, maxMs: 4000 },
        actions: [{ type: 'noop', atScore: 0 }],
      }),
    );
    expectError(
      withResponse({
        mode: 'deferred',
        delay: { minMs: 5000, maxMs: 4000 },
        actions: [{ type: 'noop', atScore: 0 }],
      }),
    );
  });

  it('requires at least one action and validates score/probability bounds', () => {
    expectError(
      withResponse({
        mode: 'deferred',
        delay: { minMs: 3000, maxMs: 4000 },
        actions: [],
      }),
    );
    expectError(
      withResponse({
        mode: 'deferred',
        delay: { minMs: 3000, maxMs: 4000 },
        actions: [{ type: 'noop', atScore: 101 }],
      }),
    );
    expectError(
      withResponse({
        mode: 'deferred',
        delay: { minMs: 3000, maxMs: 4000 },
        actions: [{ type: 'noop', atScore: 0, probability: 1.1 }],
      }),
    );
  });

  it('requires overlay copy and safe redirect URLs', () => {
    expectError(
      withResponse({
        mode: 'deferred',
        delay: { minMs: 3000, maxMs: 4000 },
        actions: [{ type: 'overlay', atScore: 50 }],
      }),
    );
    expectError(
      withResponse({
        mode: 'deferred',
        delay: { minMs: 3000, maxMs: 4000 },
        actions: [{ type: 'redirect', atScore: 50, url: 'http://example.com' }],
      }),
    );
    expectError(
      withResponse({
        mode: 'deferred',
        delay: { minMs: 3000, maxMs: 4000 },
        actions: [{ type: 'redirect', atScore: 50, url: 'javascript:alert(1)' }],
      }),
    );
  });

  it('accepts each supported action primitive', () => {
    const config = withResponse({
      mode: 'deferred',
      delay: { minMs: 3000, maxMs: 45000 },
      cooldownMs: 60_000,
      actions: [
        { type: 'noop', atScore: 0 },
        { type: 'reload', atScore: 60, probability: 0.25, maxPerSession: 1 },
        { type: 'overlay', atScore: 70, title: 'License required', message: 'Contact support.' },
        { type: 'redirect', atScore: 90, url: 'https://example.com/support' },
      ],
    });

    expect(() => parseShieldConfig(config)).not.toThrow();
  });
});

describe('verification policy', () => {
  it('requires runtime and an endpoint when enabled', () => {
    const withoutRuntime = {
      ...baseConfig(),
      runtime: { ...baseConfig().runtime, enabled: false },
      verification: { enabled: true, endpoint: 'https://verify.example.com' },
    };

    expectError(withoutRuntime);
    expectError({ ...baseConfig(), verification: { enabled: true } });
  });

  it('rejects security-sensitive verification combinations', () => {
    expectError({
      ...baseConfig(),
      verification: { enabled: false, endpoint: 'https://verify.example.com' },
    });
    expectError({
      ...baseConfig(),
      verification: { enabled: true, endpoint: 'http://example.com' },
    });
    expectError({
      ...baseConfig(),
      verification: { enabled: true, endpoint: credentialUrl('user', 'secret') },
    });
    expectError({
      ...baseConfig(),
      verification: {
        enabled: true,
        endpoint: 'https://verify.example.com',
        license: { enabled: true, tokenSource: 'meta' },
      },
    });
  });

  it('rejects out-of-range report settings', () => {
    expectError({
      ...baseConfig(),
      verification: {
        enabled: true,
        endpoint: 'https://verify.example.com',
        report: { enabled: true, sampleRate: 2 },
      },
    });
  });

  it('does not leak endpoint credentials in errors', () => {
    const secret = 'super-secret-token';
    const error = expectError({
      ...baseConfig(),
      verification: { enabled: true, endpoint: credentialUrl('user', secret) },
    });

    expect(error.message).not.toContain(secret);
    expect(JSON.stringify(error.issues)).not.toContain(secret);
  });
});

describe('build policy', () => {
  it('validates numeric seeds and defaults', () => {
    expect(() => parseShieldConfig({ ...baseConfig(), build: { seed: 0 } })).not.toThrow();
    expectError({ ...baseConfig(), build: { seed: -1 } });
    expectError({ ...baseConfig(), build: { seed: 1.5 } });
    expectError({ ...baseConfig(), build: { seed: 4_294_967_296 } });
  });

  it('defaults failOnUnmatchedTarget when the build block is present', () => {
    const parsed = parseShieldConfig({ ...baseConfig(), build: {} });

    expect(parsed.build).toEqual({ seed: 'random', failOnUnmatchedTarget: true });
  });
});

describe('error contract', () => {
  it('reports stable issue paths', () => {
    const error = expectError(
      withResponse({
        mode: 'deferred',
        delay: { minMs: 3000, maxMs: 4000 },
        actions: [{ type: 'noop', atScore: 0, probability: 2 }],
      }),
    );

    expect(error.issues.some((issue) => issue.path === 'runtime.response.actions[0].probability')).toBe(true);
  });

  it('defineConfig throws ShieldConfigError for invalid input', () => {
    const invalid = { schemaVersion: 1 } as unknown as ShieldConfigInput;

    expect(() => defineConfig(invalid)).toThrow(ShieldConfigError);
  });
});
