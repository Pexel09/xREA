import { z } from 'zod';

export interface ServerConfig {
  readonly issuer: string;
  readonly audience: string;
  readonly activeKid: string;
  readonly signingKey: string;
  readonly publicKeys: Readonly<Record<string, string>>;
  readonly adminToken: string;
  readonly corsOrigins: readonly string[];
  readonly tokenTtlSeconds: number;
  readonly clockSkewSeconds: number;
  readonly reportRequireToken: boolean;
  readonly reportRetentionDays: number;
  readonly trustProxy: boolean;
  readonly rateLimit: {
    readonly windowMs: number;
    readonly maxRequests: number;
  };
}

export class ServerConfigError extends Error {
  override name = 'ServerConfigError';
}

function isLoopback(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

function parseOrigin(value: string): string | null {
  try {
    const url = new URL(value);

    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      return null;
    }

    if (url.username || url.password || url.search || url.hash) {
      return null;
    }

    if (url.pathname !== '/' || !url.hostname || url.hostname.includes('*')) {
      return null;
    }

    if (url.protocol === 'http:' && !isLoopback(url.hostname)) {
      return null;
    }

    return url.origin;
  } catch {
    return null;
  }
}

const issuerSchema = z
  .string()
  .min(1)
  .max(2048)
  .superRefine((value, ctx) => {
    if (parseOrigin(value) === null) {
      ctx.addIssue({ code: 'custom', message: 'must be an HTTPS origin (HTTP is allowed only for loopback)' });
    }
  });

const audienceSchema = z.string().min(1).max(128);
const kidSchema = z.string().min(1).max(64);
const adminTokenSchema = z.string().min(16).max(512);

const envSchema = z.object({
  XREA_ISSUER: issuerSchema,
  XREA_AUDIENCE: audienceSchema,
  XREA_ACTIVE_KID: kidSchema,
  XREA_LICENSE_PRIVATE_KEY: z.string().min(1).max(16_384),
  XREA_PUBLIC_KEYS: z.string().max(65_536).optional(),
  XREA_ADMIN_TOKEN: adminTokenSchema,
  XREA_CORS_ORIGINS: z.string().max(8192).optional(),
  XREA_TOKEN_TTL_SECONDS: z.coerce
    .number()
    .int()
    .min(60)
    .max(31_536_000)
    .default(604_800),
  XREA_CLOCK_SKEW_SECONDS: z.coerce.number().int().min(0).max(300).default(5),
  XREA_REPORT_REQUIRE_TOKEN: z.enum(['true', 'false']).default('false'),
  XREA_TRUST_PROXY: z.enum(['true', 'false']).default('false'),
  XREA_REPORT_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  XREA_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).max(3_600_000).default(60_000),
  XREA_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(1_000_000).default(120),
});

const publicKeysSchema = z
  .record(kidSchema, z.string().min(1).max(16_384))
  .refine((keys) => Object.keys(keys).length <= 32, {
    message: 'must contain at most 32 keys',
  });

function invalid(field: string): ServerConfigError {
  return new ServerConfigError(`invalid server configuration: ${field}`);
}

function parseCorsOrigins(value: string | undefined): string[] {
  if (value === undefined || value.trim() === '') {
    return [];
  }

  const parts = value
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  if (parts.length > 64) {
    throw invalid('XREA_CORS_ORIGINS');
  }

  const origins: string[] = [];

  for (const part of parts) {
    const origin = parseOrigin(part);

    if (origin === null) {
      throw invalid('XREA_CORS_ORIGINS');
    }

    origins.push(origin);
  }

  return [...new Set(origins)];
}

function parsePublicKeys(value: string | undefined): Record<string, string> {
  if (value === undefined || value.trim() === '') {
    return {};
  }

  let decoded: unknown;

  try {
    decoded = JSON.parse(value);
  } catch {
    throw invalid('XREA_PUBLIC_KEYS');
  }

  const parsed = publicKeysSchema.safeParse(decoded);

  if (!parsed.success) {
    throw invalid('XREA_PUBLIC_KEYS');
  }

  return parsed.data;
}

/**
 * Loads the verification server configuration from environment variables.
 * Values are parsed at this boundary; callers never receive raw env strings
 * except for the key material passed to the keyring.
 */
export function loadServerConfig(env: NodeJS.ProcessEnv): ServerConfig {
  const parsed = envSchema.safeParse(env);

  if (!parsed.success) {
    const fields = parsed.error.issues
      .map((issue) => issue.path.join('.'))
      .filter((field) => field.length > 0);

    throw new ServerConfigError(
      fields.length === 0
        ? 'invalid server configuration'
        : `invalid server configuration: ${[...new Set(fields)].join(', ')}`,
    );
  }

  const data = parsed.data;
  const issuer = parseOrigin(data.XREA_ISSUER);

  if (issuer === null) {
    throw invalid('XREA_ISSUER');
  }

  return {
    issuer,
    audience: data.XREA_AUDIENCE,
    activeKid: data.XREA_ACTIVE_KID,
    signingKey: data.XREA_LICENSE_PRIVATE_KEY,
    publicKeys: parsePublicKeys(data.XREA_PUBLIC_KEYS),
    adminToken: data.XREA_ADMIN_TOKEN,
    corsOrigins: parseCorsOrigins(data.XREA_CORS_ORIGINS),
    tokenTtlSeconds: data.XREA_TOKEN_TTL_SECONDS,
    clockSkewSeconds: data.XREA_CLOCK_SKEW_SECONDS,
    reportRequireToken: data.XREA_REPORT_REQUIRE_TOKEN === 'true',
    reportRetentionDays: data.XREA_REPORT_RETENTION_DAYS,
    trustProxy: data.XREA_TRUST_PROXY === 'true',
    rateLimit: {
      windowMs: data.XREA_RATE_LIMIT_WINDOW_MS,
      maxRequests: data.XREA_RATE_LIMIT_MAX,
    },
  };
}
