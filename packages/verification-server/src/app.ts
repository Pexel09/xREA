import { randomBytes, randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import { z } from 'zod';
import { bearerToken, isAdminAuthorized } from './auth.js';
import {
  DEFAULT_ANOMALY_THRESHOLDS,
  scoreReport,
  type AnomalyThresholds,
} from './anomaly.js';
import { readJsonBody } from './body.js';
import { loadServerConfig, type ServerConfig } from './config.js';
import { matchesDomain, normalizeDomainPattern, requestHostname } from './domain.js';
import {
  issueToken,
  TOKEN_MAX_LENGTH,
  verifyToken,
  type TokenClaims,
  type TokenFailure,
} from './jwt.js';
import { createKeyring, type Keyring } from './keyring.js';
import { createLogger, silentLogger, type Logger } from './logger.js';
import { createRateLimiter, hashedClientKey, type RateLimiter } from './rate-limit.js';
import {
  MemoryVerificationStore,
  type VerificationStore,
} from './store.js';

const licenseIdSchema = z.string().regex(/^lic_[A-Za-z0-9_-]{1,120}$/);

// The build schema allows 1000 hashes with 512-character keys; JSON escaping
// can expand a character to a six-byte \uXXXX sequence, so a schema-legal
// manifest can exceed 3 MB. The bound stays finite while covering that worst
// case (including 800 twenty-byte asset paths with 64-character hashes).
const BUILD_MANIFEST_MAX_BYTES = 4 * 1024 * 1024;

const verifyRequestSchema = z
  .object({
    token: z.string().min(1).max(TOKEN_MAX_LENGTH),
    buildId: z.string().min(1).max(128).optional(),
  })
  .strict();

const signalSchema = z
  .object({
    id: z.string().min(1).max(64),
    score: z.number().min(0).max(100),
  })
  .strict();

const reportRequestSchema = z
  .object({
    buildId: z.string().min(1).max(128),
    signals: z.array(signalSchema).max(100),
    score: z.number().int().min(0).max(100),
    ts: z.number().int().nonnegative(),
  })
  .strict();

const createLicenseSchema = z
  .object({
    licenseId: licenseIdSchema.optional(),
    domains: z.array(z.string().min(1).max(253)).min(1).max(100),
    capabilities: z.array(z.string().min(1).max(64)).max(100).default([]),
    expiresInSeconds: z.number().int().min(60).max(31_536_000).optional(),
    buildId: z.string().min(1).max(128).optional(),
  })
  .strict();

const revokeSchema = z
  .object({
    jti: z.string().min(1).max(128).optional(),
    licenseId: licenseIdSchema.optional(),
    reason: z.string().min(1).max(200),
    expiresAt: z.number().int().positive().optional(),
  })
  .strict()
  .refine((input) => input.jti !== undefined || input.licenseId !== undefined, {
    message: 'jti or licenseId is required',
    path: ['jti'],
  });

const buildSchema = z
  .object({
    buildId: z.string().min(1).max(128),
    hashes: z
      .record(z.string().min(1).max(512), z.string().regex(/^[a-fA-F0-9]{64}$/))
      .refine((hashes) => Object.keys(hashes).length <= 1000, {
        message: 'at most 1000 hashes',
      }),
    signature: z.string().min(1).max(4096).optional(),
  })
  .strict();

type LicenseFailure = TokenFailure | 'domain_mismatch' | 'revoked' | 'unavailable';

function invalidLicense(reason: LicenseFailure): Record<string, unknown> {
  return {
    valid: false,
    licenseId: null,
    expiresAt: null,
    capabilities: [],
    reason,
  };
}

export interface CreateAppOptions {
  readonly config: ServerConfig;
  readonly keyring: Keyring;
  readonly store: VerificationStore;
  readonly logger?: Logger;
  readonly now?: () => number;
  readonly rateLimiter?: RateLimiter;
  readonly rateLimitSalt?: string;
  readonly anomalyThresholds?: AnomalyThresholds;
}

export interface CreateAppFromEnvOptions {
  readonly store?: VerificationStore;
  readonly logger?: Logger;
  readonly now?: () => number;
  readonly rateLimiter?: RateLimiter;
  readonly rateLimitSalt?: string;
  readonly anomalyThresholds?: AnomalyThresholds;
}

/**
 * Creates the optional verification Hono application. No route returns client
 * policy or executable actions; the server only issues tokens and verdicts.
 */
export function createApp(options: CreateAppOptions): Hono {
  const { config, keyring, store } = options;
  const logger = options.logger ?? silentLogger;
  const now = options.now ?? (() => Date.now());
  const limiter =
    options.rateLimiter ??
    createRateLimiter({
      windowMs: config.rateLimit.windowMs,
      maxRequests: config.rateLimit.maxRequests,
      now,
    });
  const rateLimitSalt = options.rateLimitSalt ?? randomBytes(16).toString('hex');
  const anomalyThresholds = options.anomalyThresholds ?? DEFAULT_ANOMALY_THRESHOLDS;

  const app = new Hono();

  app.use('*', secureHeaders());
  app.use(
    '*',
    cors({
      origin: (origin) => (config.corsOrigins.includes(origin) ? origin : undefined),
      allowMethods: ['GET', 'POST', 'OPTIONS'],
      allowHeaders: ['Authorization', 'Content-Type'],
      exposeHeaders: ['Retry-After'],
      maxAge: 600,
    }),
  );

  app.use('*', async (c, next) => {
    const startedAt = Date.now();

    try {
      await next();
    } finally {
      logger.info({
        event: 'request',
        method: c.req.method,
        route: c.req.routePath,
        status: c.res.status,
        durationMs: Date.now() - startedAt,
      });
    }
  });

  app.use('/v1/*', async (c, next) => {
    const decision = limiter.check(
      hashedClientKey(c.req.raw.headers, rateLimitSalt, {
        trustProxy: config.trustProxy,
      }),
    );

    if (!decision.allowed) {
      c.header('Retry-After', String(decision.retryAfterSeconds));

      return c.json({ error: 'rate_limited' }, 429);
    }

    await next();
  });

  app.use('/v1/admin/*', async (c, next) => {
    if (!isAdminAuthorized(c.req.header('authorization'), config.adminToken)) {
      return c.json({ error: 'unauthorized' }, 401);
    }

    await next();
  });

  app.get('/healthz', (c) => c.json({ status: 'ok' }));

  app.get('/readyz', async (c) => {
    try {
      await store.health();

      return c.json({ ready: true });
    } catch {
      return c.json({ ready: false }, 503);
    }
  });

  app.get('/.well-known/jwks.json', (c) => {
    c.header('Cache-Control', 'public, max-age=300');

    return c.json({ keys: keyring.jwks() });
  });

  app.post('/v1/license/verify', async (c) => {
    const body = await readJsonBody(c.req.raw, 16 * 1024);

    if (!body.ok) {
      return c.json({ error: body.error }, body.status);
    }

    const parsed = verifyRequestSchema.safeParse(body.value);

    if (!parsed.success) {
      return c.json({ error: 'invalid_request' }, 400);
    }

    const result = verifyToken(keyring, parsed.data.token, {
      issuer: config.issuer,
      audience: config.audience,
      nowSeconds: Math.floor(now() / 1000),
      skewSeconds: config.clockSkewSeconds,
    });

    if (!result.ok) {
      return c.json(invalidLicense(result.reason), 200);
    }

    const hostname = requestHostname(c.req.header('origin'), c.req.header('host'));

    if (hostname === null || !matchesDomain(hostname, result.claims.dom)) {
      return c.json(invalidLicense('domain_mismatch'), 200);
    }

    if (
      result.claims.bid !== undefined &&
      parsed.data.buildId !== undefined &&
      result.claims.bid !== parsed.data.buildId
    ) {
      return c.json(invalidLicense('invalid'), 200);
    }

    try {
      if (await store.isRevoked({ jti: result.claims.jti, licenseId: result.claims.sub })) {
        return c.json(invalidLicense('revoked'), 200);
      }
    } catch {
      return c.json(invalidLicense('unavailable'), 503);
    }

    c.header('Cache-Control', 'no-store');

    return c.json({
      valid: true,
      licenseId: result.claims.sub,
      expiresAt: result.claims.exp,
      capabilities: [...result.claims.cap],
      reason: null,
    });
  });

  app.post('/v1/report', async (c) => {
    const body = await readJsonBody(c.req.raw, 32 * 1024);

    if (!body.ok) {
      return c.json({ error: body.error }, body.status);
    }

    const parsed = reportRequestSchema.safeParse(body.value);

    if (!parsed.success) {
      return c.json({ error: 'invalid_request' }, 400);
    }

    if (config.reportRequireToken) {
      const token = bearerToken(c.req.header('authorization'));

      if (token === null) {
        return c.json({ error: 'unauthorized' }, 401);
      }

      const verified = verifyToken(keyring, token, {
        issuer: config.issuer,
        audience: config.audience,
        nowSeconds: Math.floor(now() / 1000),
        skewSeconds: config.clockSkewSeconds,
      });

      if (!verified.ok) {
        return c.json({ error: 'unauthorized' }, 401);
      }

      try {
        if (await store.isRevoked({ jti: verified.claims.jti, licenseId: verified.claims.sub })) {
          return c.json({ error: 'unauthorized' }, 401);
        }
      } catch {
        return c.json({ error: 'unavailable' }, 503);
      }
    }

    const receivedAt = now();
    const retainUntil = receivedAt + config.reportRetentionDays * 86_400_000;
    const summary = {
      buildId: parsed.data.buildId,
      score: parsed.data.score,
      signalCount: parsed.data.signals.length,
      receivedAt,
      retainUntil,
    };
    let admission;

    try {
      admission = await store.admitReport({
        summary,
        since: receivedAt - anomalyThresholds.windowMs,
        limit: anomalyThresholds.volumeRateLimit,
      });
    } catch {
      return c.json({ error: 'unavailable' }, 503);
    }

    const decision = scoreReport(
      {
        windowReportCount: admission.windowReportCount,
        reportScore: parsed.data.score,
        signalCount: parsed.data.signals.length,
      },
      anomalyThresholds,
    );

    try {
      await store.recordAnomaly({
        buildId: parsed.data.buildId,
        score: decision.score,
        action: decision.action,
        reasons: decision.reasons,
        createdAt: receivedAt,
        retainUntil,
      });
    } catch {
      return c.json({ error: 'unavailable' }, 503);
    }

    if (!admission.accepted || decision.action === 'rate_limit') {
      c.header('Retry-After', String(Math.ceil(anomalyThresholds.windowMs / 1000)));

      return c.json({ error: 'rate_limited' }, 429);
    }

    return c.json({ accepted: true });
  });

  app.post('/v1/admin/licenses', async (c) => {
    const body = await readJsonBody(c.req.raw, 16 * 1024);

    if (!body.ok) {
      return c.json({ error: body.error }, body.status);
    }

    const parsed = createLicenseSchema.safeParse(body.value);

    if (!parsed.success) {
      return c.json({ error: 'invalid_request' }, 400);
    }

    const domains: string[] = [];

    for (const rawDomain of parsed.data.domains) {
      const domain = normalizeDomainPattern(rawDomain);

      if (domain === null) {
        return c.json({ error: 'invalid_request' }, 400);
      }

      domains.push(domain);
    }

    const licenseId = parsed.data.licenseId ?? `lic_${randomUUID()}`;

    try {
      if (await store.getLicense(licenseId) !== null) {
        return c.json({ error: 'conflict' }, 409);
      }
    } catch {
      return c.json({ error: 'unavailable' }, 503);
    }

    const nowMs = now();
    const expiresAtMs =
      nowMs + (parsed.data.expiresInSeconds ?? config.tokenTtlSeconds) * 1000;
    const claims: TokenClaims = {
      iss: config.issuer,
      sub: licenseId,
      aud: config.audience,
      iat: Math.floor(nowMs / 1000),
      exp: Math.floor(expiresAtMs / 1000),
      jti: randomUUID(),
      dom: domains,
      cap: [...parsed.data.capabilities],
      ...(parsed.data.buildId === undefined ? {} : { bid: parsed.data.buildId }),
    };

    let token: string;

    try {
      token = issueToken(keyring, claims);
    } catch {
      return c.json({ error: 'invalid_request' }, 400);
    }

    try {
      await store.saveLicense({
        id: licenseId,
        audience: config.audience,
        domains,
        capabilities: claims.cap,
        createdAt: nowMs,
        expiresAt: expiresAtMs,
      });
    } catch {
      return c.json({ error: 'unavailable' }, 503);
    }

    return c.json(
      {
        licenseId,
        token,
        jti: claims.jti,
        expiresAt: claims.exp,
      },
      201,
    );
  });

  app.post('/v1/admin/revoke', async (c) => {
    const body = await readJsonBody(c.req.raw, 8 * 1024);

    if (!body.ok) {
      return c.json({ error: body.error }, body.status);
    }

    const parsed = revokeSchema.safeParse(body.value);

    if (!parsed.success) {
      return c.json({ error: 'invalid_request' }, 400);
    }

    try {
      await store.revoke({
        ...(parsed.data.jti === undefined ? {} : { jti: parsed.data.jti }),
        ...(parsed.data.licenseId === undefined ? {} : { licenseId: parsed.data.licenseId }),
        reason: parsed.data.reason,
        revokedAt: now(),
        ...(parsed.data.expiresAt === undefined
          ? {}
          : { expiresAt: parsed.data.expiresAt * 1000 }),
      });
    } catch {
      return c.json({ error: 'unavailable' }, 503);
    }

    return c.json({ revoked: true });
  });

  app.post('/v1/admin/builds', async (c) => {
    const body = await readJsonBody(c.req.raw, BUILD_MANIFEST_MAX_BYTES);

    if (!body.ok) {
      return c.json({ error: body.error }, body.status);
    }

    const parsed = buildSchema.safeParse(body.value);

    if (!parsed.success) {
      return c.json({ error: 'invalid_request' }, 400);
    }

    try {
      await store.saveBuild({
        buildId: parsed.data.buildId,
        hashes: parsed.data.hashes,
        createdAt: now(),
        ...(parsed.data.signature === undefined ? {} : { signature: parsed.data.signature }),
      });
    } catch {
      return c.json({ error: 'unavailable' }, 503);
    }

    return c.json({ registered: true });
  });

  app.notFound((c) => c.json({ error: 'not_found' }, 404));

  app.onError((error, c) => {
    logger.error({
      event: 'error',
      route: c.req.routePath,
      name: error instanceof Error ? error.name : 'unknown',
    });

    return c.json({ error: 'internal' }, 500);
  });

  return app;
}

/**
 * Convenience constructor for deployments: parse env, build the keyring, and use
 * an in-memory store unless the caller injects one.
 */
export function createAppFromEnv(
  env: NodeJS.ProcessEnv,
  overrides: CreateAppFromEnvOptions = {},
): Hono {
  const config = loadServerConfig(env);
  const keyring = createKeyring({
    privateKey: config.signingKey,
    activeKid: config.activeKid,
    publicKeys: config.publicKeys,
  });
  const store =
    overrides.store ??
    new MemoryVerificationStore({
      ...(overrides.now === undefined ? {} : { now: overrides.now }),
    });
  const { store: _ignoredStore, ...rest } = overrides;
  void _ignoredStore;

  return createApp({
    config,
    keyring,
    store,
    logger: rest.logger ?? createLogger(),
    ...(rest.now === undefined ? {} : { now: rest.now }),
    ...(rest.rateLimiter === undefined ? {} : { rateLimiter: rest.rateLimiter }),
    ...(rest.rateLimitSalt === undefined ? {} : { rateLimitSalt: rest.rateLimitSalt }),
    ...(rest.anomalyThresholds === undefined
      ? {}
      : { anomalyThresholds: rest.anomalyThresholds }),
  });
}
