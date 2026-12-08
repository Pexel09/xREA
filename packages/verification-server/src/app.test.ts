import { generateKeyPairSync } from 'node:crypto';
import type { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import type { AnomalyThresholds } from './anomaly.js';
import type { ServerConfig } from './config.js';
import { issueToken, type TokenClaims } from './jwt.js';
import { createKeyring } from './keyring.js';
import { createLogger, silentLogger, type Logger } from './logger.js';
import { MemoryVerificationStore, type VerificationStore } from './store.js';

const ISSUER = 'https://verify.example.com';
const AUDIENCE = 'product-id';
const ADMIN_TOKEN = '0123456789abcdef';
const NOW_SECONDS = 1_700_000_000;
const NOW_MS = NOW_SECONDS * 1000;

const { privateKey } = generateKeyPairSync('ed25519');
const PRIVATE_PEM = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
const keyring = createKeyring({ privateKey: PRIVATE_PEM, activeKid: 'kid-1' });

type App = Hono;

function config(overrides: Partial<ServerConfig> = {}): ServerConfig {
  return {
    issuer: ISSUER,
    audience: AUDIENCE,
    activeKid: 'kid-1',
    signingKey: PRIVATE_PEM,
    publicKeys: {},
    adminToken: ADMIN_TOKEN,
    corsOrigins: [],
    tokenTtlSeconds: 3600,
    clockSkewSeconds: 5,
    reportRequireToken: false,
    reportRetentionDays: 30,
    trustProxy: false,
    rateLimit: { windowMs: 60_000, maxRequests: 1000 },
    ...overrides,
  };
}

function claims(overrides: Partial<TokenClaims> = {}): TokenClaims {
  return {
    iss: ISSUER,
    sub: 'lic_test',
    aud: AUDIENCE,
    iat: NOW_SECONDS,
    exp: NOW_SECONDS + 3600,
    jti: 'jti-test',
    dom: ['app.example.com'],
    cap: ['pro'],
    ...overrides,
  };
}

function token(overrides: Partial<TokenClaims> = {}): string {
  return issueToken(keyring, claims(overrides));
}

function harness(options: {
  config?: Partial<ServerConfig>;
  store?: VerificationStore;
  anomalyThresholds?: AnomalyThresholds;
  logger?: Logger;
} = {}): { app: App; store: VerificationStore; setNow(value: number): void } {
  let nowMs = NOW_MS;
  const store = options.store ?? new MemoryVerificationStore({ now: () => nowMs });
  const app = createApp({
    config: config(options.config),
    keyring,
    store,
    logger: options.logger ?? silentLogger,
    now: () => nowMs,
    rateLimitSalt: 'test-salt',
    ...(options.anomalyThresholds === undefined
      ? {}
      : { anomalyThresholds: options.anomalyThresholds }),
  });

  return {
    app,
    store,
    setNow(value: number): void {
      nowMs = value;
    },
  };
}

function post(
  app: App,
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return Promise.resolve(
    app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    }),
  );
}

function adminHeaders(): Record<string, string> {
  return { authorization: `Bearer ${ADMIN_TOKEN}` };
}

function failingStore(base: VerificationStore, method: keyof VerificationStore): VerificationStore {
  const overrides: Partial<VerificationStore> = {
    [method]: async () => {
      throw new Error('store down');
    },
  };

  return {
    getLicense: (id) => base.getLicense(id),
    saveLicense: (record) => base.saveLicense(record),
    isRevoked: (input) => base.isRevoked(input),
    revoke: (record) => base.revoke(record),
    saveBuild: (manifest) => base.saveBuild(manifest),
    getBuild: (id) => base.getBuild(id),
    recordReport: (summary) => base.recordReport(summary),
    countReportsSince: (buildId, since) => base.countReportsSince(buildId, since),
    admitReport: (input) => base.admitReport(input),
    recordAnomaly: (record) => base.recordAnomaly(record),
    health: () => base.health(),
    ...overrides,
  };
}

describe('verification app', () => {
  it('serves health, readiness, and public JWKS without private material', async () => {
    const { app } = harness();

    expect((await app.request('/healthz')).status).toBe(200);
    expect((await app.request('/readyz')).status).toBe(200);

    const response = await app.request('/.well-known/jwks.json');
    const body = (await response.json()) as { keys: Array<Record<string, unknown>> };

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('max-age=300');
    expect(body.keys).toHaveLength(1);
    expect(body.keys[0]).toMatchObject({
      kty: 'OKP',
      crv: 'Ed25519',
      kid: 'kid-1',
      use: 'sig',
      alg: 'EdDSA',
    });
    expect(JSON.stringify(body)).not.toContain('"d"');
  });

  it('requires admin authentication for every admin route', async () => {
    const { app } = harness();
    const body = { licenseId: 'lic_app', domains: ['app.example.com'] };

    expect((await post(app, '/v1/admin/licenses', body)).status).toBe(401);
    expect(
      (await post(app, '/v1/admin/licenses', body, { authorization: 'Bearer wrong' })).status,
    ).toBe(401);
    expect((await post(app, '/v1/admin/builds', { buildId: 'b', hashes: {} })).status).toBe(401);
    expect(
      (
        await post(app, '/v1/admin/revoke', {
          jti: 'jti-unauthenticated',
          reason: 'no credentials supplied',
        })
      ).status,
    ).toBe(401);
  });

  it('issues a licence token and verifies it for an allowed domain', async () => {
    const { app } = harness();
    const created = await post(
      app,
      '/v1/admin/licenses',
      {
        licenseId: 'lic_app',
        domains: ['app.example.com'],
        capabilities: ['pro', 'offline'],
      },
      adminHeaders(),
    );
    const issued = (await created.json()) as {
      licenseId: string;
      token: string;
      jti: string;
      expiresAt: number;
    };

    expect(created.status).toBe(201);
    expect(issued.licenseId).toBe('lic_app');
    expect(issued.token.split('.')).toHaveLength(3);
    expect(issued.expiresAt).toBe(NOW_SECONDS + 3600);

    const verified = await post(
      app,
      '/v1/license/verify',
      { token: issued.token },
      { origin: 'https://app.example.com' },
    );
    const body = (await verified.json()) as Record<string, unknown>;

    expect(verified.status).toBe(200);
    expect(body).toMatchObject({
      valid: true,
      licenseId: 'lic_app',
      expiresAt: NOW_SECONDS + 3600,
      capabilities: ['pro', 'offline'],
      reason: null,
    });
    expect(JSON.stringify(body)).not.toMatch(/"(actions|probes|policy|script)"/);
  });

  it('rejects duplicate licence ids', async () => {
    const { app } = harness();
    const body = { licenseId: 'lic_dup', domains: ['app.example.com'] };

    expect((await post(app, '/v1/admin/licenses', body, adminHeaders())).status).toBe(201);
    expect((await post(app, '/v1/admin/licenses', body, adminHeaders())).status).toBe(409);
  });

  it('enforces exact and wildcard domain locks, case, ports, and Origin precedence', async () => {
    const { app } = harness();
    const wildcard = token({ dom: ['*.example.com'] });

    for (const [origin, expected] of [
      ['https://app.example.com', true],
      ['https://APP.EXAMPLE.COM:8443', true],
      ['https://a.b.example.com', false],
      ['https://example.com', false],
      ['https://evil-example.com', false],
      ['https://example.com.evil.test', false],
    ] as const) {
      const response = await post(
        app,
        '/v1/license/verify',
        { token: wildcard },
        { origin },
      );
      const body = (await response.json()) as { valid: boolean };

      expect(body.valid).toBe(expected);
    }

    const mismatch = await post(
      app,
      '/v1/license/verify',
      { token: wildcard },
      { origin: 'https://evil.test', host: 'app.example.com' },
    );

    expect(await mismatch.json()).toMatchObject({
      valid: false,
      reason: 'domain_mismatch',
    });

    const hostFallback = await post(
      app,
      '/v1/license/verify',
      { token: token() },
      { host: 'app.example.com' },
    );

    expect(await hostFallback.json()).toMatchObject({ valid: true });
  });

  it('returns policy outcomes for expired, unknown-key, and tampered tokens', async () => {
    const { app } = harness();
    const expired = token({ iat: NOW_SECONDS - 7200, exp: NOW_SECONDS - 10 });
    const response = await post(app, '/v1/license/verify', { token: expired });

    expect(await response.json()).toMatchObject({ valid: false, reason: 'expired' });

    const other = generateKeyPairSync('ed25519');
    const otherRing = createKeyring({
      privateKey: other.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
      activeKid: 'kid-other',
    });
    const unknown = issueToken(otherRing, claims());

    expect(
      await (await post(app, '/v1/license/verify', { token: unknown })).json(),
    ).toMatchObject({ valid: false, reason: 'unknown_key' });

    const [header, payload, signature] = token().split('.');

    if (header === undefined || payload === undefined || signature === undefined) {
      throw new Error('malformed token');
    }

    const tamperedPayload = Buffer.from(
      JSON.stringify({ ...claims(), cap: ['admin'] }),
      'utf8',
    ).toString('base64url');

    expect(
      await (
        await post(app, '/v1/license/verify', {
          token: `${header}.${tamperedPayload}.${signature}`,
        })
      ).json(),
    ).toMatchObject({ valid: false, reason: 'invalid' });
  });

  it('enforces build binding when both sides provide a build id', async () => {
    const { app } = harness();
    const bound = token({ bid: 'build-1' });

    const headers = { origin: 'https://app.example.com' };

    expect(
      await (
        await post(app, '/v1/license/verify', { token: bound, buildId: 'build-1' }, headers)
      ).json(),
    ).toMatchObject({ valid: true });
    expect(
      await (
        await post(app, '/v1/license/verify', { token: bound, buildId: 'build-2' }, headers)
      ).json(),
    ).toMatchObject({ valid: false, reason: 'invalid' });
    expect(
      await (await post(app, '/v1/license/verify', { token: bound }, headers)).json(),
    ).toMatchObject({ valid: true });
  });

  it('applies revocation by jti and licence id immediately', async () => {
    const { app } = harness();
    const headers = { origin: 'https://app.example.com' };
    const byJti = token({ jti: 'jti-revoke' });

    expect(
      (
        await post(
          app,
          '/v1/admin/revoke',
          { jti: 'jti-revoke', reason: 'abuse' },
          adminHeaders(),
        )
      ).status,
    ).toBe(200);
    expect(
      await (await post(app, '/v1/license/verify', { token: byJti }, headers)).json(),
    ).toMatchObject({ valid: false, reason: 'revoked' });

    const byLicense = token({ sub: 'lic_revoked', jti: 'jti-other' });

    expect(
      (
        await post(
          app,
          '/v1/admin/revoke',
          { licenseId: 'lic_revoked', reason: 'refund' },
          adminHeaders(),
        )
      ).status,
    ).toBe(200);
    expect(
      await (await post(app, '/v1/license/verify', { token: byLicense }, headers)).json(),
    ).toMatchObject({ valid: false, reason: 'revoked' });
  });

  it('returns unavailable rather than validating when the store is down', async () => {
    const base = new MemoryVerificationStore({ now: () => NOW_MS });
    const { app } = harness({ store: failingStore(base, 'isRevoked') });
    const response = await post(
      app,
      '/v1/license/verify',
      { token: token() },
      { origin: 'https://app.example.com' },
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ valid: false, reason: 'unavailable' });

    const readiness = harness({ store: failingStore(base, 'health') });
    expect((await readiness.app.request('/readyz')).status).toBe(503);
  });

  it('ingests bounded, privacy-preserving reports', async () => {
    const store = new MemoryVerificationStore({ now: () => NOW_MS });
    const { app } = harness({ store });
    const response = await post(app, '/v1/report', {
      buildId: 'build-1',
      signals: [
        { id: '0x1f', score: 12 },
        { id: '0x20', score: 40 },
      ],
      score: 68,
      ts: NOW_SECONDS,
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ accepted: true });
    expect(store.reports).toHaveLength(1);
    expect(store.reports[0]).toMatchObject({
      buildId: 'build-1',
      score: 68,
      signalCount: 2,
      receivedAt: NOW_MS,
      retainUntil: NOW_MS + 30 * 86_400_000,
    });
    expect(JSON.stringify(store.reports)).not.toContain('0x1f');
    expect(JSON.stringify(store.reports)).not.toContain('Bearer');
  });

  it('flags report abuse and rate-limits sustained volume without storing payloads', async () => {
    const store = new MemoryVerificationStore({ now: () => NOW_MS });
    const { app } = harness({
      store,
      anomalyThresholds: {
        windowMs: 60_000,
        volumeFlag: 2,
        volumeRateLimit: 3,
        scoreFlag: 50,
        signalBurst: 3,
        flagScore: 20,
      },
    });
    const body = {
      buildId: 'build-hot',
      signals: [
        { id: 's1', score: 50 },
        { id: 's2', score: 50 },
        { id: 's3', score: 50 },
      ],
      score: 95,
      ts: NOW_SECONDS,
    };

    for (let attempt = 0; attempt < 3; attempt += 1) {
      expect((await post(app, '/v1/report', body)).status).toBe(200);
    }

    const limited = await post(app, '/v1/report', body);

    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe('60');
    expect(await limited.json()).toEqual({ error: 'rate_limited' });
    expect(store.reports).toHaveLength(3);
    expect(store.anomalies).toHaveLength(4);
    expect(store.anomalies[0]).toMatchObject({
      buildId: 'build-hot',
      action: 'flag',
      reasons: ['reported_score', 'signal_burst'],
      createdAt: NOW_MS,
      retainUntil: NOW_MS + 30 * 86_400_000,
    });
    expect(store.anomalies[3]?.action).toBe('rate_limit');
    expect(JSON.stringify(store.anomalies)).not.toContain('s1');
  });

  it('can require a valid, unrevoked token for reports', async () => {
    const { app } = harness({ config: { reportRequireToken: true } });
    const body = { buildId: 'build-1', signals: [], score: 0, ts: NOW_SECONDS };

    expect((await post(app, '/v1/report', body)).status).toBe(401);
    expect(
      (await post(app, '/v1/report', body, { authorization: `Bearer ${token()}` })).status,
    ).toBe(200);

    const revoked = token({ jti: 'jti-report' });
    expect(
      (
        await post(
          app,
          '/v1/admin/revoke',
          { jti: 'jti-report', reason: 'abuse' },
          adminHeaders(),
        )
      ).status,
    ).toBe(200);
    expect(
      (await post(app, '/v1/report', body, { authorization: `Bearer ${revoked}` })).status,
    ).toBe(401);
  });

  it('rejects malformed, oversized, and unsupported report bodies', async () => {
    const { app } = harness();
    const base = { buildId: 'build-1', signals: [], score: 10, ts: NOW_SECONDS };

    expect(
      (
        await post(app, '/v1/report', {
          ...base,
          signals: Array.from({ length: 101 }, (_, index) => ({
            id: `s${index}`,
            score: 1,
          })),
        })
      ).status,
    ).toBe(400);
    expect((await post(app, '/v1/report', { ...base, score: 101 })).status).toBe(400);
    expect((await post(app, '/v1/report', { ...base, extra: true })).status).toBe(400);
    expect(
      (
        await app.request('/v1/report', {
          method: 'POST',
          headers: { 'content-type': 'text/plain' },
          body: JSON.stringify(base),
        })
      ).status,
    ).toBe(415);
    expect(
      (
        await app.request('/v1/report', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await app.request('/v1/report', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: `${JSON.stringify(base)}${' '.repeat(33_000)}`,
        })
      ).status,
    ).toBe(413);
  });

  it('rate limits API calls with Retry-After', async () => {
    const { app } = harness({ config: { rateLimit: { windowMs: 60_000, maxRequests: 1 } } });
    const body = { token: token() };

    expect(
      (
        await post(app, '/v1/license/verify', body, {
          origin: 'https://app.example.com',
          'x-xrea-remote-address': '198.51.100.1',
        })
      ).status,
    ).toBe(200);

    const limited = await post(app, '/v1/license/verify', body, {
      origin: 'https://app.example.com',
      'x-xrea-remote-address': '198.51.100.1',
    });

    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe('60');
  });

  it('keys rate limits by trusted client address, not by unverified credentials', async () => {
    const { app } = harness({
      config: { rateLimit: { windowMs: 60_000, maxRequests: 1 }, trustProxy: true },
    });
    const body = { token: token() };
    const firstClient = {
      origin: 'https://app.example.com',
      'x-forwarded-for': '203.0.113.1, 198.51.100.1',
      'x-xrea-remote-address': '192.0.2.1',
    };

    expect(
      (
        await post(app, '/v1/license/verify', body, {
          ...firstClient,
          authorization: 'Bearer invalid-one',
        })
      ).status,
    ).toBe(200);

    // Rotating invalid credentials (or scheme casing) must not reset the bucket,
    // and only the rightmost trusted hop matters.
    expect(
      (
        await post(app, '/v1/license/verify', body, {
          ...firstClient,
          'x-forwarded-for': '198.51.100.99, 198.51.100.1',
          authorization: 'bearer invalid-two',
        })
      ).status,
    ).toBe(429);

    // A different rightmost hop behind the same proxy gets its own allowance.
    expect(
      (
        await post(app, '/v1/license/verify', body, {
          origin: 'https://app.example.com',
          'x-forwarded-for': '198.51.100.2',
          'x-xrea-remote-address': '192.0.2.1',
        })
      ).status,
    ).toBe(200);
  });

  it('applies the configured CORS allowlist', async () => {
    const { app } = harness({ config: { corsOrigins: ['https://app.example.com'] } });
    const allowed = await app.request('/v1/license/verify', {
      method: 'OPTIONS',
      headers: {
        origin: 'https://app.example.com',
        'access-control-request-method': 'POST',
      },
    });

    expect(allowed.headers.get('access-control-allow-origin')).toBe(
      'https://app.example.com',
    );
    expect(allowed.headers.get('access-control-expose-headers')).toContain('Retry-After');

    const denied = await app.request('/v1/license/verify', {
      method: 'OPTIONS',
      headers: {
        origin: 'https://evil.example.com',
        'access-control-request-method': 'POST',
      },
    });

    expect(denied.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('registers build manifests and validates their hashes', async () => {
    const store = new MemoryVerificationStore({ now: () => NOW_MS });
    const { app } = harness({ store });
    const hash = 'a'.repeat(64);
    const registered = await post(
      app,
      '/v1/admin/builds',
      { buildId: 'build-1', hashes: { 'assets/app.js': hash } },
      adminHeaders(),
    );

    expect(registered.status).toBe(200);
    expect((await store.getBuild('build-1'))?.hashes['assets/app.js']).toBe(hash);

    expect(
      (
        await post(
          app,
          '/v1/admin/builds',
          { buildId: 'build-2', hashes: { 'assets/app.js': 'bad' } },
          adminHeaders(),
        )
      ).status,
    ).toBe(400);

    const hashes = Object.fromEntries(
      Array.from({ length: 800 }, (_, index) => [
        `assets/${String(index).padStart(10, '0')}.js`,
        'b'.repeat(64),
      ]),
    );
    const large = await post(
      app,
      '/v1/admin/builds',
      { buildId: 'build-large', hashes },
      adminHeaders(),
    );

    expect(large.status).toBe(200);
    expect(Object.keys((await store.getBuild('build-large'))?.hashes ?? {})).toHaveLength(800);
  });

  it('validates admin licence domains and revocation handles', async () => {
    const { app } = harness();

    expect(
      (
        await post(
          app,
          '/v1/admin/licenses',
          { domains: ['*.com'] },
          adminHeaders(),
        )
      ).status,
    ).toBe(400);
    expect(
      (await post(app, '/v1/admin/revoke', { reason: 'missing handle' }, adminHeaders()))
        .status,
    ).toBe(400);
    expect(
      (await post(app, '/v1/admin/revoke', { jti: 'jti-1', reason: 'ok' }, adminHeaders()))
        .status,
    ).toBe(200);
  });

  it('logs request metadata only, never bearer tokens or key material', async () => {
    const lines: string[] = [];
    const logger = createLogger({
      info: (line) => lines.push(line),
      error: (line) => lines.push(line),
    });
    const { app } = harness({ logger });

    await post(
      app,
      '/v1/admin/licenses',
      { licenseId: 'lic_logged', domains: ['app.example.com'] },
      adminHeaders(),
    );
    await post(
      app,
      '/v1/license/verify',
      { token: token() },
      { origin: 'https://app.example.com' },
    );

    const output = lines.join('\n');

    expect(output).toContain('"event":"request"');
    expect(output).not.toContain(ADMIN_TOKEN);
    expect(output).not.toContain('Bearer');
    expect(output).not.toContain('BEGIN PRIVATE KEY');
    expect(output).not.toContain(PRIVATE_PEM.trim());
  });

  it('returns safe errors without stack traces', async () => {
    const { app } = harness();
    const missing = await app.request('/no-such-route');

    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: 'not_found' });

    const invalid = await app.request('/v1/license/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });

    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({ error: 'invalid_request' });
  });
});
