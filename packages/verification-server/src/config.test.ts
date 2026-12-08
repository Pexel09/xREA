import { describe, expect, it } from 'vitest';
import { loadServerConfig, ServerConfigError } from './config.js';

function validEnv(): NodeJS.ProcessEnv {
  return {
    XREA_ISSUER: 'https://verify.example.com',
    XREA_AUDIENCE: 'product-id',
    XREA_ACTIVE_KID: 'kid-1',
    XREA_LICENSE_PRIVATE_KEY: 'private-key-material',
    XREA_ADMIN_TOKEN: '0123456789abcdef',
  };
}

describe('loadServerConfig', () => {
  it('parses required values and applies safe defaults', () => {
    const config = loadServerConfig(validEnv());

    expect(config).toMatchObject({
      issuer: 'https://verify.example.com',
      audience: 'product-id',
      activeKid: 'kid-1',
      adminToken: '0123456789abcdef',
      corsOrigins: [],
      tokenTtlSeconds: 604_800,
      clockSkewSeconds: 5,
      reportRequireToken: false,
      trustProxy: false,
      reportRetentionDays: 30,
      rateLimit: { windowMs: 60_000, maxRequests: 120 },
    });
    expect(config.publicKeys).toEqual({});
  });

  it('normalises origins and parses rotation keys and CORS lists', () => {
    const config = loadServerConfig({
      ...validEnv(),
      XREA_ISSUER: 'https://verify.example.com/',
      XREA_PUBLIC_KEYS: JSON.stringify({ 'kid-2': 'public-key-material' }),
      XREA_CORS_ORIGINS:
        'https://app.example.com, https://admin.example.com, https://app.example.com',
    });

    expect(config.issuer).toBe('https://verify.example.com');
    expect(config.publicKeys).toEqual({ 'kid-2': 'public-key-material' });
    expect(config.corsOrigins).toEqual([
      'https://app.example.com',
      'https://admin.example.com',
    ]);
  });

  it('allows HTTP only for loopback origins', () => {
    expect(loadServerConfig({ ...validEnv(), XREA_ISSUER: 'http://localhost:8787' }).issuer).toBe(
      'http://localhost:8787',
    );
    expect(() => loadServerConfig({ ...validEnv(), XREA_ISSUER: 'http://verify.example.com' })).toThrow(
      ServerConfigError,
    );
  });

  it('rejects missing or invalid values without echoing secrets', () => {
    const invalid = loadServerConfigSafe({
      ...validEnv(),
      XREA_LICENSE_PRIVATE_KEY: '',
      XREA_ADMIN_TOKEN: 'short',
    });

    expect(invalid).toBeInstanceOf(ServerConfigError);
    expect(String(invalid)).toContain('XREA_LICENSE_PRIVATE_KEY');
    expect(String(invalid)).toContain('XREA_ADMIN_TOKEN');
    expect(String(invalid)).not.toContain('private-key-material');
  });

  it('rejects malformed rotation keys and wildcard CORS origins', () => {
    expect(() =>
      loadServerConfig({ ...validEnv(), XREA_PUBLIC_KEYS: '{not json' }),
    ).toThrow(ServerConfigError);
    expect(() =>
      loadServerConfig({ ...validEnv(), XREA_CORS_ORIGINS: 'https://*.example.com' }),
    ).toThrow(ServerConfigError);
  });

  it('parses the report-token switch strictly', () => {
    expect(
      loadServerConfig({ ...validEnv(), XREA_REPORT_REQUIRE_TOKEN: 'true' })
        .reportRequireToken,
    ).toBe(true);
    expect(() =>
      loadServerConfig({ ...validEnv(), XREA_REPORT_REQUIRE_TOKEN: 'yes' }),
    ).toThrow(ServerConfigError);
    expect(loadServerConfig(validEnv()).trustProxy).toBe(false);
    expect(
      loadServerConfig({ ...validEnv(), XREA_TRUST_PROXY: 'true' }).trustProxy,
    ).toBe(true);
    expect(() =>
      loadServerConfig({ ...validEnv(), XREA_TRUST_PROXY: 'yes' }),
    ).toThrow(ServerConfigError);
  });
});

function loadServerConfigSafe(env: NodeJS.ProcessEnv): unknown {
  try {
    return loadServerConfig(env);
  } catch (error) {
    return error;
  }
}
